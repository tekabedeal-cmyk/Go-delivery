import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Body,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";

import { AuthedRequest, AuthUser, CurrentUser, Roles } from "../../common/auth";
import { requireIdempotencyKey, runIdempotent } from "../../common/idempotency";
import { PrismaService } from "../../common/prisma.service";
import { MediaStorageService } from "./media-storage.service";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DOCUMENT_TYPES = new Set(["id_card", "drivers_license", "vehicle_registration", "other"]);
type UploadedMedia = { buffer: Buffer; mimetype: string };

@Controller("media")
export class MediaController {
  constructor(
    @Inject(MediaStorageService) private readonly storage: MediaStorageService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Post("proof/:deliveryId")
  @Roles("DRIVER")
  @UseInterceptors(FileInterceptor("photo", { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async uploadProof(
    @Param("deliveryId") deliveryId: string,
    @UploadedFile() file: UploadedMedia | undefined,
    @Req() request: AuthedRequest,
    @Res({ passthrough: true }) response: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    this.requireFile(file, IMAGE_TYPES, "A JPEG, PNG, or WebP proof photo is required");
    const delivery = await this.prisma.delivery.findUnique({
      where: { id: deliveryId },
      include: { assignments: { where: { status: "ACCEPTED" }, orderBy: { offeredAt: "desc" }, take: 1 } },
    });
    if (!delivery) throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery not found" });
    if (delivery.assignments[0]?.driverId !== viewer.sub) {
      throw new ForbiddenException({ code: "FORBIDDEN", message: "Only the assigned driver can upload proof" });
    }
    if (delivery.status !== "ARRIVED_AT_DROPOFF") {
      throw new ConflictException({ code: "INVALID_TRANSITION", message: "Proof photo upload is only allowed at delivery handover" });
    }

    const key = requireIdempotencyKey(request.headers["idempotency-key"]);
    const result = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /media/proof/:deliveryId" },
      async () => ({
        status: 201,
        body: { data: { proofPhotoUrl: await this.storage.saveProofPhoto(deliveryId, file!.buffer) } },
      }),
    );
    response.status(result.status);
    return result.body;
  }

  @Post("documents")
  @Roles("DRIVER")
  @UseInterceptors(FileInterceptor("document", { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async uploadDocument(
    @UploadedFile() file: UploadedMedia | undefined,
    @Body("kind") kind: string | undefined,
    @Req() request: AuthedRequest,
    @Res({ passthrough: true }) response: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    this.requireFile(file, new Set([...IMAGE_TYPES, "application/pdf"]), "Upload a JPEG, PNG, WebP, or PDF document");
    if (!DOCUMENT_TYPES.has(kind ?? "")) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Document kind must be id_card, drivers_license, vehicle_registration, or other" });
    }

    const key = requireIdempotencyKey(request.headers["idempotency-key"]);
    const result = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /media/documents" },
      async () => {
        const document = await this.prisma.document.create({
          data: { userId: viewer.sub, kind: kind!, fileUrl: "pending" },
        });
        let fileUrl = "";
        try {
          fileUrl = await this.storage.saveDriverDocument(viewer.sub, document.id, file!.buffer, file!.mimetype);
          await this.prisma.$transaction(async (tx) => {
            await tx.document.update({ where: { id: document.id }, data: { fileUrl } });
            const kinds = await tx.document.findMany({ where: { userId: viewer.sub }, select: { kind: true } });
            const required = ["id_card", "drivers_license", "vehicle_registration"];
            if (required.every((requiredKind) => kinds.some((row) => row.kind === requiredKind))) {
              await tx.driverProfile.updateMany({ where: { userId: viewer.sub, status: "PENDING" }, data: { docsStatus: "READY" } });
            }
          });
        } catch (error) {
          if (fileUrl) {
            await this.storage.deletePrivateObject(fileUrl).catch(() => undefined);
          }
          await this.prisma.document.delete({ where: { id: document.id } }).catch(() => undefined);
          throw error;
        }
        return { status: 201, body: { data: { id: document.id, kind, status: document.status } } };
      },
    );
    response.status(result.status);
    return result.body;
  }

  @Post("payment-receipts/:orderId")
  @Roles("CUSTOMER")
  @UseInterceptors(FileInterceptor("receipt", { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async uploadPaymentReceipt(
    @Param("orderId") orderId: string,
    @UploadedFile() file: UploadedMedia | undefined,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    this.requireFile(file, IMAGE_TYPES, "Upload a JPEG, PNG, or WebP payment receipt under 5 MB");
    const order = await this.prisma.foodOrder.findFirst({ where: { id: orderId, customerId: viewer.sub } });
    if (!order || !["AWAITING_PROOF", "REJECTED"].includes(order.paymentStatus)) throw new ConflictException({ code: "PAYMENT_PROOF_UNAVAILABLE", message: "Payment proof cannot be changed for this order" });
    return { data: { receiptUrl: await this.storage.savePaymentReceipt(orderId, file!.buffer) } };
  }

  @Get("documents/:documentId")
  async readDocument(
    @Param("documentId") documentId: string,
    @CurrentUser() viewer: AuthUser,
    @Res() response: Response,
  ): Promise<void> {
    const document = await this.prisma.document.findUnique({ where: { id: documentId } });
    if (!document || (viewer.role !== "ADMIN" && document.userId !== viewer.sub)) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Document not found" });
    }
    const stored = await this.storage.getPrivateObject(document.fileUrl);
    response.setHeader("Content-Type", stored.contentType);
    response.setHeader("Content-Length", String(stored.bytes.length));
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.send(stored.bytes);
  }

  @Get("proof/:deliveryId/:objectId")
  async readProof(
    @Param("deliveryId") deliveryId: string,
    @Param("objectId") objectId: string,
    @CurrentUser() viewer: AuthUser,
    @Res() response: Response,
  ): Promise<void> {
    const delivery = await this.prisma.delivery.findUnique({
      where: { id: deliveryId },
      include: { assignments: { where: { status: "ACCEPTED" }, orderBy: { offeredAt: "desc" }, take: 1 } },
    });
    if (!delivery) throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery not found" });
    const participant = viewer.role === "ADMIN" || delivery.customerId === viewer.sub ||
      delivery.assignments.some((assignment) => assignment.driverId === viewer.sub);
    if (!participant) throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery not found" });

    const reference = `/api/v1/media/proof/${encodeURIComponent(deliveryId)}/${objectId}`;
    if (delivery.proofPhotoUrl !== reference) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Proof photo not found" });
    }
    const bytes = await this.storage.getProofPhoto(deliveryId, objectId);
    response.setHeader("Content-Type", "image/jpeg");
    response.setHeader("Content-Length", String(bytes.length));
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.send(bytes);
  }

  @Get("payment-receipts/:orderId/:objectId")
  async readPaymentReceipt(@Param("orderId") orderId: string, @Param("objectId") objectId: string, @CurrentUser() viewer: AuthUser, @Res() response: Response): Promise<void> {
    const order = await this.prisma.foodOrder.findUnique({ where: { id: orderId } });
    if (!order || (viewer.role !== "ADMIN" && order.customerId !== viewer.sub)) throw new NotFoundException({ code: "NOT_FOUND", message: "Payment receipt not found" });
    const reference = `/api/v1/media/payment-receipts/${encodeURIComponent(orderId)}/${objectId}`;
    if (order.paymentReceiptUrl !== reference) throw new NotFoundException({ code: "NOT_FOUND", message: "Payment receipt not found" });
    const bytes = await this.storage.getPaymentReceipt(orderId, objectId);
    response.setHeader("Content-Type", "image/jpeg"); response.setHeader("Content-Length", String(bytes.length)); response.setHeader("Cache-Control", "private, no-store"); response.setHeader("X-Content-Type-Options", "nosniff"); response.send(bytes);
  }

  private requireFile(
    file: UploadedMedia | undefined,
    allowedTypes: ReadonlySet<string>,
    message: string,
  ): asserts file is UploadedMedia {
    if (!file || file.buffer.length === 0) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message });
    }
    if (file.buffer.length > MAX_UPLOAD_BYTES || !allowedTypes.has(file.mimetype)) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message });
    }
  }
}
