import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import type { AuthedRequest, AuthUser } from "../../common/auth";
import type { PrismaService } from "../../common/prisma.service";
import type { MediaStorageService } from "./media-storage.service";
import { MediaController } from "./media.controller";

const user = (role: AuthUser["role"], sub: string): AuthUser => ({ sub, role } as AuthUser);
const file = { buffer: Buffer.from("uploaded bytes"), mimetype: "image/jpeg" };

function dependencies() {
  const prisma = {
    delivery: { findUnique: vi.fn() },
    document: {
      create: vi.fn(),
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    driverProfile: { updateMany: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({
      document: {
        update: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([]),
      },
      driverProfile: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    })),
    idempotencyKey: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: "idem-1" }),
      update: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
    },
  };
  const storage = {
    saveProofPhoto: vi.fn().mockResolvedValue("/api/v1/media/proof/delivery-1/proof-id"),
    saveDriverDocument: vi.fn().mockResolvedValue("documents/driver-1/doc-1.jpg"),
    deletePrivateObject: vi.fn().mockResolvedValue(undefined),
    getPrivateObject: vi.fn(),
    getProofPhoto: vi.fn(),
  };
  return { prisma, storage, controller: new MediaController(storage as unknown as MediaStorageService, prisma as unknown as PrismaService) };
}

function response() {
  return { status: vi.fn(), setHeader: vi.fn(), send: vi.fn() } as any;
}

describe("MediaController", () => {
  it("rejects proof upload from a non-assigned driver", async () => {
    const { controller, prisma } = dependencies();
    prisma.delivery.findUnique.mockResolvedValue({
      id: "delivery-1", status: "ARRIVED_AT_DROPOFF", assignments: [{ driverId: "driver-2" }],
    });
    const req = { headers: { "idempotency-key": "upload-1" } } as unknown as AuthedRequest;
    await expect(controller.uploadProof("delivery-1", file, req, response(), user("DRIVER", "driver-1")))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it("accepts only an uploaded image and the expected idempotency key", async () => {
    const { controller, prisma, storage } = dependencies();
    prisma.delivery.findUnique.mockResolvedValue({
      id: "delivery-1", status: "ARRIVED_AT_DROPOFF", assignments: [{ driverId: "driver-1" }],
    });
    prisma.idempotencyKey.create.mockResolvedValue({ id: "idem-1", key: "upload-1", userId: "driver-1", endpoint: "POST /media/proof/:deliveryId", statusCode: null, responseJson: null });
    const req = { headers: { "idempotency-key": "upload-1" } } as unknown as AuthedRequest;
    const res = response();
    await expect(controller.uploadProof("delivery-1", { buffer: file.buffer, mimetype: "application/pdf" }, req, res, user("DRIVER", "driver-1")))
      .rejects.toBeInstanceOf(BadRequestException);
    const result = await controller.uploadProof("delivery-1", file, req, res, user("DRIVER", "driver-1"));
    expect(result).toEqual({ data: { proofPhotoUrl: "/api/v1/media/proof/delivery-1/proof-id" } });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(storage.saveProofPhoto).toHaveBeenCalledWith("delivery-1", file.buffer);
  });

  it("persists a private driver document and idempotently returns its metadata", async () => {
    const { controller, prisma, storage } = dependencies();
    prisma.document.create.mockResolvedValue({ id: "doc-1", status: "PENDING" });
    prisma.idempotencyKey.create.mockResolvedValue({ id: "idem-1", key: "document-1", userId: "driver-1", endpoint: "POST /media/documents", statusCode: null, responseJson: null });
    const req = { headers: { "idempotency-key": "document-1" } } as unknown as AuthedRequest;
    const res = response();
    const expected = { data: { id: "doc-1", kind: "drivers_license", status: "PENDING" } };
    prisma.idempotencyKey.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "idem-1", key: "document-1", userId: "driver-1", endpoint: "POST /media/documents",
        statusCode: 201, responseJson: expected,
      });
    const uploaded = await controller.uploadDocument(file, "drivers_license", req, res, user("DRIVER", "driver-1"));
    expect(uploaded).toEqual(expected);
    const replay = await controller.uploadDocument(file, "drivers_license", req, res, user("DRIVER", "driver-1"));
    expect(replay).toEqual(expected);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(storage.saveDriverDocument).toHaveBeenCalledOnce();
    expect(prisma.document.create).toHaveBeenCalledOnce();
    expect(prisma.document.create).toHaveBeenCalledWith({
      data: { userId: "driver-1", kind: "drivers_license", fileUrl: "pending" },
    });
    expect(prisma.idempotencyKey.update).toHaveBeenCalledOnce();
  });

  it("does not expose driver documents to another driver", async () => {
    const { controller, prisma } = dependencies();
    prisma.document.findUnique.mockResolvedValue({ id: "doc-1", userId: "driver-1", fileUrl: "documents/driver-1/doc-1.jpg" });
    await expect(controller.readDocument("doc-1", user("DRIVER", "driver-2"), response()))
      .rejects.toBeInstanceOf(NotFoundException);
  });
});
