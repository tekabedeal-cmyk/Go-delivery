import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  NotFoundException,
} from "@nestjs/common";
import { IncidentStatus, Prisma } from "@prisma/client";
import type { Response } from "express";
import { z } from "zod";

import { AuthedRequest, AuthUser, CurrentUser, Roles } from "../../common/auth";
import { requireIdempotencyKey, runIdempotent } from "../../common/idempotency";
import { RateLimitGuard } from "../../common/rate-limit";
import { PrismaService } from "../../common/prisma.service";
import { AssignmentService } from "../assignments/assignment.service";
import { DeliveriesService } from "../deliveries/deliveries.service";
import { DeliveryStateService } from "../deliveries/delivery-state.service";
import { IncidentsService } from "../deliveries/incidents.service";

/**
 * Admin delivery operations (MVP-SPEC §18.6): manual assign/reassign, ops
 * cancel, force completion. Every action writes an AuditEvent (§9.2) with
 * the typed reason, requires Idempotency-Key (§18.0), and goes through the
 * §10 single writer. Role gate: ADMIN (§9.0 Operational/Sensitive classes are
 * enforced client-side in the dashboard; server checks role only in MVP).
 */

const assignSchema = z.object({ driverId: z.string().min(1) }).strict();
const reasonSchema = z.object({ reason: z.string().min(3).max(500) }).strict();
const listQuerySchema = z.object({
  status: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: "Invalid request body",
      details: result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    });
  }
  return result.data;
}

@UseGuards(RateLimitGuard)
@Roles("ADMIN")
@Controller("admin/deliveries")
export class AdminDeliveriesController {
  constructor(
    @Inject(DeliveryStateService) private readonly state: DeliveryStateService,
    @Inject(DeliveriesService) private readonly deliveries: DeliveriesService,
    @Inject(AssignmentService) private readonly assignments: AssignmentService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  /** §18.6 GET /admin/deliveries — admin sees all deliveries, newest first. */
  @Get()
  async list(
    @Query() query: unknown,
  ): Promise<unknown> {
    const parsed = listQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Invalid query parameters",
        details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      });
    }
    const { status, page, limit } = parsed.data;
    const where = status ? { status } : {};
    const rows = await this.prisma.delivery.findMany({
      where,
      orderBy: { placedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        customer: { select: { id: true, phone: true, customerProfile: true } },
        assignments: {
          orderBy: { offeredAt: "desc" },
          include: {
            driver: {
              include: { user: { select: { phone: true } } },
            },
          },
        },
      },
    });
    return {
      data: rows.map((d) => ({
        id: d.id,
        code: d.code,
        status: d.status,
        problemFlag: d.problemFlag,
        categoryId: d.categoryId,
        itemDescription: d.itemDescription,
        notes: d.notes,
        quotedPrice: d.quotedPrice,
        finalPrice: d.finalPrice,
        distanceKm: d.distanceKm === null ? null : Number(d.distanceKm),
        pickup: d.pickupSnapshot,
        dropoff: d.dropoffSnapshot,
        proofPhotoUrl: d.proofPhotoUrl,
        placedAt: d.placedAt.toISOString(),
        confirmedAt: d.confirmedAt?.toISOString() ?? null,
        deliveredAt: d.deliveredAt?.toISOString() ?? null,
        cancelledAt: d.cancelledAt?.toISOString() ?? null,
        cancellationReason: d.cancellationReason,
        customer: d.customer ? { id: d.customer.id, phone: d.customer.phone, name: d.customer.customerProfile?.name ?? null } : null,
        assignedDriver: d.assignments.find((a) => a.status === "ACCEPTED") ? {
          id: d.assignments.find((a) => a.status === "ACCEPTED")!.driverId,
          name: d.assignments.find((a) => a.status === "ACCEPTED")!.driver.name,
          phone: d.assignments.find((a) => a.status === "ACCEPTED")!.driver.user.phone,
          vehiclePlate: d.assignments.find((a) => a.status === "ACCEPTED")!.driver.vehiclePlate,
        } : null,
      })),
      meta: { page, limit, total: await this.prisma.delivery.count({ where }) },
    };
  }

  /** §18.6 GET /admin/deliveries/:id — admin detail with customer + driver info. */
  @Get(":id")
  async detail(@Param("id") id: string): Promise<unknown> {
    const delivery = await this.prisma.delivery.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, phone: true, customerProfile: true } },
        assignments: {
          orderBy: { offeredAt: "desc" },
          include: {
            driver: {
              include: { user: { select: { phone: true } } },
            },
          },
        },
        events: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!delivery) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery not found" });
    }
    return {
      data: {
        id: delivery.id,
        code: delivery.code,
        status: delivery.status,
        problemFlag: delivery.problemFlag,
        categoryId: delivery.categoryId,
        itemDescription: delivery.itemDescription,
        notes: delivery.notes,
        quotedPrice: delivery.quotedPrice,
        finalPrice: delivery.finalPrice,
        distanceKm: delivery.distanceKm === null ? null : Number(delivery.distanceKm),
        pickup: delivery.pickupSnapshot,
        dropoff: delivery.dropoffSnapshot,
        proofPhotoUrl: delivery.proofPhotoUrl,
        placedAt: delivery.placedAt.toISOString(),
        confirmedAt: delivery.confirmedAt?.toISOString() ?? null,
        deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
        cancelledAt: delivery.cancelledAt?.toISOString() ?? null,
        cancellationReason: delivery.cancellationReason,
        customer: delivery.customer ? { id: delivery.customer.id, phone: delivery.customer.phone, name: delivery.customer.customerProfile?.name ?? null } : null,
        assignedDriver: delivery.assignments.find((a) => a.status === "ACCEPTED") ? {
          id: delivery.assignments.find((a) => a.status === "ACCEPTED")!.driverId,
          name: delivery.assignments.find((a) => a.status === "ACCEPTED")!.driver.name,
          phone: delivery.assignments.find((a) => a.status === "ACCEPTED")!.driver.user.phone,
          vehiclePlate: delivery.assignments.find((a) => a.status === "ACCEPTED")!.driver.vehiclePlate,
        } : null,
        events: delivery.events.map((e) => ({
          id: e.id,
          type: e.type,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
          actorRole: e.actorRole,
          metadata: e.metadataJson,
          createdAt: e.createdAt.toISOString(),
        })),
      },
    };
  }

  /** §18.6 manual assign: CONFIRMED delivery, eligible driver, audited. */
  @Post(":id/assign")
  async assign(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const { driverId } = parse(assignSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /admin/deliveries/:id/assign" },
      async () => {
        const result = await this.state.adminAssign(id, driverId, viewer.sub);
        await this.audit(viewer, "DELIVERY_ASSIGN", id, { driverId });
        return {
          status: 201,
          body: {
            data: {
              deliveryId: id,
              driverId,
              status: result.status,
              eventId: result.eventId,
            },
          },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /** §18.6 reassign: pre-pickup window only (§10.3), reason required. */
  @Post(":id/reassign")
  @HttpCode(200)
  async reassign(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const { reason } = parse(reasonSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /admin/deliveries/:id/reassign" },
      async () => {
        await this.state.transition(id, {
          to: "CONFIRMED",
          actorRole: "ADMIN",
          actorUserId: viewer.sub,
          reason,
        });
        // Release the held assignment so the driver no longer owns the job.
        await this.prisma.driverAssignment.updateMany({
          where: { deliveryId: id, status: "ACCEPTED" },
          data: { status: "REASSIGNED", respondedAt: new Date() },
        });
        await this.audit(viewer, "DELIVERY_REASSIGN", id, { reason });
        // §11.2: re-entering CONFIRMED re-starts the automatic offer loop
        // (released driver excluded via the prior-offer filter; never throws).
        await this.assignments.dispatch(id);
        return {
          status: 200,
          body: { data: this.deliveries.serialize(await this.deliveries.detail(id, viewer), viewer) },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /** §18.6 ops cancel: same pre-pickup rule as §18.3, admin actor. */
  @Post(":id/cancel")
  @HttpCode(200)
  async cancel(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const { reason } = parse(reasonSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /admin/deliveries/:id/cancel" },
      async () => {
        await this.state.transition(id, {
          to: "CANCELLED",
          actorRole: "ADMIN",
          actorUserId: viewer.sub,
          reason,
        });
        await this.audit(viewer, "DELIVERY_CANCEL", id, { reason });
        return {
          status: 200,
          body: { data: this.deliveries.serialize(await this.deliveries.detail(id, viewer), viewer) },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /** §18.6 force completion at DELIVERED (A6 24h/audit rule). */
  @Post(":id/complete")
  @HttpCode(200)
  async complete(
    @Param("id") id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /admin/deliveries/:id/complete" },
      async () => {
        await this.state.transition(id, {
          to: "COMPLETED",
          actorRole: "ADMIN",
          actorUserId: viewer.sub,
        });
        await this.audit(viewer, "DELIVERY_FORCE_COMPLETE", id, {});
        return {
          status: 200,
          body: { data: this.deliveries.serialize(await this.deliveries.detail(id, viewer), viewer) },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /** §9.2: admin actions are audited (append-only AuditEvent row). */
  private async audit(
    viewer: AuthUser,
    action: string,
    entityId: string,
    after: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.prisma.auditEvent.create({
      data: {
        actorUserId: viewer.sub,
        actorRole: viewer.role,
        action,
        entity: "Delivery",
        entityId,
        afterJson: after,
      },
    });
  }
}

const resolveIncidentSchema = z
  .object({
    outcome: z.enum(["resume", "cancel", "fail"]),
    note: z.string().trim().min(3).max(500),
  })
  .strict();

@UseGuards(RateLimitGuard)
@Roles("ADMIN")
@Controller("admin/incidents")
export class AdminIncidentsController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(IncidentsService) private readonly incidents: IncidentsService,
  ) {}

  /**
   * §9.1.15 triage queue — open incidents oldest-first, scoped to delivery
   * incidents (general §19.2 tickets have no delivery to triage against).
   * The `status` filter validates against the IncidentStatus enum (§18.0).
   */
  @Get()
  async queue(@Query("status") status: string | undefined): Promise<unknown> {
    let statuses: IncidentStatus[];
    if (status === undefined) {
      statuses = ["OPEN"];
    } else {
      const requested = status === "" ? undefined : (status.toUpperCase() as IncidentStatus);
      if (!requested || !Object.values(IncidentStatus).includes(requested)) {
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: `Unknown incident status: ${status}. Valid: ${Object.values(IncidentStatus).join(", ")}`,
        });
      }
      statuses = [requested];
    }
    const rows = await this.prisma.supportTicket.findMany({
      where: { status: { in: statuses }, deliveryId: { not: null } },
      orderBy: { createdAt: "asc" },
      include: {
        delivery: { select: { id: true, code: true, status: true } },
      },
    });
    return { data: rows };
  }

  /** §18.10 resolves an open delivery incident exactly once (§10 single writer). */
  @Post(":id/resolve")
  @HttpCode(200)
  async resolve(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const input = parse(resolveIncidentSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /admin/incidents/:id/resolve" },
      async () => ({
        status: 200,
        body: { data: await this.incidents.resolveIncident(id, viewer, input) },
      }),
    );
    res.status(out.status);
    return out.body;
  }
}

/**
 * Driver approval admin surface (MVP-SPEC §9.1.7): list pending/approved/
 * rejected drivers, approve or reject applications with optional typed reason
 * (audited §9.2).
 */
const driverApprovalQuerySchema = z
  .object({
    status: z.enum(["PENDING", "APPROVED", "REJECTED", "SUSPENDED"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

const driverApprovalPatchSchema = z
  .object({
    status: z.enum(["APPROVED", "REJECTED", "SUSPENDED"]),
    reason: z.string().min(3).max(500).optional(),
  })
  .strict();

@UseGuards(RateLimitGuard)
@Roles("ADMIN")
@Controller("admin/driver-approvals")
export class AdminDriverApprovalsController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** §9.1.7 GET /admin/driver-approvals — paginated, filterable by status. */
  @Get()
  async list(
    @Query() query: unknown,
  ): Promise<unknown> {
    const parsed = driverApprovalQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Invalid query parameters",
        details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      });
    }
    const { status, page, limit } = parsed.data;
    const where = status ? { driverProfile: { status } } : {};
    const rows = await this.prisma.user.findMany({
      where: { role: "DRIVER", ...where },
      orderBy: { createdAt: "asc" },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        driverProfile: true,
      },
    });
    return {
      data: rows.map((u) => ({
        id: u.id,
        name: u.driverProfile?.name ?? "Unknown",
        phone: u.phone,
        email: u.email,
        vehicleType: u.driverProfile?.vehicleType ?? null,
        vehiclePlate: u.driverProfile?.vehiclePlate ?? null,
        status: u.driverProfile?.status ?? "PENDING",
        docsStatus: u.driverProfile?.docsStatus ?? "PENDING",
        city: u.driverProfile?.city ?? null,
        preferredZoneId: u.driverProfile?.preferredZoneId ?? null,
        createdAt: u.createdAt.toISOString(),
      })),
      meta: { page, limit, total: await this.prisma.user.count({ where: { role: "DRIVER", ...where } }) },
    };
  }

  /** §9.1.7 PATCH /admin/driver-approvals/:id — approve/reject/suspend. */
  @Patch(":id")
  async approve(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const { status, reason } = parse(driverApprovalPatchSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "PATCH /admin/driver-approvals/:id" },
      async () => {
        const user = await this.prisma.user.findUnique({
          where: { id },
          include: { driverProfile: true },
        });
        if (!user || user.role !== "DRIVER") {
          throw new NotFoundException({ code: "NOT_FOUND", message: "Driver not found" });
        }
        if (!user.driverProfile) {
          throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Driver has no application" });
        }
        const before = user.driverProfile.status;
        const updated = await this.prisma.driverProfile.update({
          where: { userId: id },
          data: { status },
        });
        await this.prisma.auditEvent.create({
          data: {
            actorUserId: viewer.sub,
            actorRole: viewer.role,
            action: status === "APPROVED" ? "DRIVER_APPROVED" : status === "REJECTED" ? "DRIVER_REJECTED" : "DRIVER_SUSPENDED",
            entity: "DriverProfile",
            entityId: id,
            beforeJson: { status: before },
            afterJson: { status },
            reason: reason ?? null,
          },
        });
        return {
          id: updated.userId,
          name: updated.name,
          vehicleType: updated.vehicleType,
          vehiclePlate: updated.vehiclePlate,
          status: updated.status,
          docsStatus: updated.docsStatus,
        };
      },
    );
    res.status(out.status);
    return out.body;
  }
}
