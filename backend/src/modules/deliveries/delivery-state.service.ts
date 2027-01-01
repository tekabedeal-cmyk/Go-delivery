import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";

import { Prisma } from "@prisma/client";

import { PrismaService } from "../../common/prisma.service";
import { MediaStorageService } from "../media/media-storage.service";
import { evaluateTransition, TransitionRequest } from "./state-machine";

type Tx = Prisma.TransactionClient;

/**
 * Single writer for delivery status (MVP-SPEC §10.4): validates the
 * transition through the pure state machine, then applies status + exactly
 * one DeliveryEvent in one DB transaction — no eventless transitions, no
 * statusless events, race-safe (conditional write inside the tx).
 * Rejections map to §18 errors: 403 wrong actor, 409 invalid/precondition.
 * Composite operations (offer accept, admin assign) reuse `applyIn` so the
 * assignment write and the status transition commit or roll back together.
 */
@Injectable()
export class DeliveryStateService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MediaStorageService) private readonly media: MediaStorageService,
  ) {}

  async transition(
    deliveryId: string,
    request: TransitionRequest,
  ): Promise<{ status: string; eventId: string }> {
    return this.prisma.$transaction((tx) => this.applyIn(tx, deliveryId, request));
  }

  /** Applies one transition inside a caller-owned transaction (§10.4). */
  async applyIn(
    tx: Tx,
    deliveryId: string,
    request: TransitionRequest,
  ): Promise<{ status: string; eventId: string }> {
    const delivery = await tx.delivery.findUnique({
      where: { id: deliveryId },
      include: {
        assignments: {
          where: { status: "ACCEPTED" },
          orderBy: { offeredAt: "desc" },
          take: 1,
        },
      },
    });
    if (!delivery) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery not found" });
    }

    // §10.2 precondition the pure machine cannot check: a driver may only
    // commit DRIVER_ASSIGNED while holding a live offer on this delivery
    // (the assignment engine owns offer ownership; admin commits bypass it).
    if (
      request.actorRole === "DRIVER" &&
      delivery.status === "CONFIRMED" &&
      request.to === "DRIVER_ASSIGNED"
    ) {
      if (!request.actorUserId) {
        throw new ForbiddenException({ code: "FORBIDDEN", message: "Driver action requires an actor" });
      }
      const offer = await tx.driverAssignment.findFirst({
        where: {
          deliveryId,
          driverId: request.actorUserId,
          status: { in: ["OFFERED", "ACCEPTED"] },
        },
      });
      if (!offer) {
        throw new ForbiddenException({
          code: "DRIVER_NOT_OFFERED",
          message: "Driver holds no live offer for this delivery (§10.2)",
        });
      }
    }

    if (request.to === "DELIVERED" && request.proofPhotoUrl) {
      await this.media.assertProofPhotoExists(deliveryId, request.proofPhotoUrl);
    }

    const result = evaluateTransition(request, {
      status: delivery.status,
      customerId: delivery.customerId,
      assignedDriverId: delivery.assignments[0]?.driverId ?? null,
      problemFlag: delivery.problemFlag,
      finalPrice: delivery.finalPrice,
    });

    if (!result.ok) {
      throw result.http === 403
        ? new ForbiddenException({ code: result.code, message: result.message })
        : new ConflictException({ code: result.code, message: result.message });
    }

    // Conditional write (§10.4 race-safety): re-check the status we read
    // inside the UPDATE so two concurrent accepts cannot both win — the
    // second row-lock waiter re-evaluates the predicate and sees 0 rows.
    const { count } = await tx.delivery.updateMany({
      where: { id: deliveryId, status: delivery.status },
      data: { status: result.event.toStatus, ...result.patch },
    });
    if (count === 0) {
      throw new ConflictException({
        code: "STATE_CHANGED",
        message: "Delivery changed since read; retry the action",
      });
    }
    const event = await tx.deliveryEvent.create({
      data: {
        deliveryId,
        type: result.event.type,
        fromStatus: result.event.fromStatus,
        toStatus: result.event.toStatus,
        actorUserId: request.actorUserId ?? null,
        actorRole: request.actorRole,
        metadataJson: result.event.metadata,
      },
    });

    return { status: result.event.toStatus, eventId: event.id };
  }

  /**
   * Driver accepts an exclusive offer (§18.4, §11.1): offer must belong to
   * this driver, be OFFERED, and unexpired; the OFFERED→ACCEPTED flip is
   * conditional so a concurrent accept/reassign loses cleanly (409).
   * Assignment commit + DRIVER_ASSIGNED transition share one transaction.
   */
  async acceptOffer(
    offerId: string,
    driverId: string,
  ): Promise<{ status: string; eventId: string }> {
    return this.prisma.$transaction(async (tx) => {
      const offer = await tx.driverAssignment.findUnique({ where: { id: offerId } });
      if (!offer || offer.driverId !== driverId) {
        throw new ForbiddenException({
          code: "FORBIDDEN",
          message: "Offer does not belong to this driver (§10.2)",
        });
      }
      if (offer.status !== "OFFERED") {
        throw new ConflictException({ code: "OFFER_CLOSED", message: "Offer is no longer open (§11.1)" });
      }
      if (offer.expiresAt && offer.expiresAt < new Date()) {
        throw new ConflictException({ code: "OFFER_EXPIRED", message: "Offer has expired (§11.1)" });
      }
      const { count } = await tx.driverAssignment.updateMany({
        where: { id: offerId, status: "OFFERED" },
        data: { status: "ACCEPTED", respondedAt: new Date() },
      });
      if (count === 0) {
        throw new ConflictException({
          code: "OFFER_CONTESTED",
          message: "Offer was already resolved by a concurrent action (§11.1)",
        });
      }
      return this.applyIn(tx, offer.deliveryId, {
        to: "DRIVER_ASSIGNED",
        actorRole: "DRIVER",
        actorUserId: driverId,
      });
    });
  }

  /**
   * Driver declines an open offer (§18.4): assignment → DECLINED and an
   * assignment-metadata DeliveryEvent is recorded; delivery status is
   * untouched (it stays CONFIRMED — the caller dispatches the re-offer loop
   * with the returned deliveryId, §11.2).
   */
  async declineOffer(
    offerId: string,
    driverId: string,
    reason?: string,
  ): Promise<{ deliveryId: string }> {
    let deliveryId = "";
    await this.prisma.$transaction(async (tx) => {
      const offer = await tx.driverAssignment.findUnique({ where: { id: offerId } });
      if (!offer || offer.driverId !== driverId) {
        throw new ForbiddenException({
          code: "FORBIDDEN",
          message: "Offer does not belong to this driver (§10.2)",
        });
      }
      // Naturally idempotent (§18.4 "Yes"): re-declining own resolved offer is a no-op.
      if (offer.status === "DECLINED") {
        deliveryId = offer.deliveryId;
        return;
      }
      if (offer.status !== "OFFERED") {
        throw new ConflictException({ code: "OFFER_CLOSED", message: "Offer is no longer open (§11.1)" });
      }
      deliveryId = offer.deliveryId;
      if (offer.expiresAt && offer.expiresAt < new Date()) {
        throw new ConflictException({ code: "OFFER_EXPIRED", message: "Offer has expired (§11.1)" });
      }
      const { count } = await tx.driverAssignment.updateMany({
        where: { id: offerId, status: "OFFERED" },
        data: { status: "DECLINED", respondedAt: new Date() },
      });
      if (count === 0) {
        throw new ConflictException({
          code: "OFFER_CONTESTED",
          message: "Offer was already resolved by a concurrent action (§11.1)",
        });
      }
      const delivery = await tx.delivery.findUnique({ where: { id: offer.deliveryId } });
      if (!delivery) {
        throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery not found" });
      }
      await tx.deliveryEvent.create({
        data: {
          deliveryId: offer.deliveryId,
          type: "OFFER_DECLINED",
          fromStatus: delivery.status,
          toStatus: null,
          actorUserId: driverId,
          actorRole: "DRIVER",
          metadataJson: { reason: reason ?? null },
        },
      });
    });
    return { deliveryId };
  }

  /**
   * Manual admin assignment (§18.6): delivery must be CONFIRMED, the driver
   * approved and free (§11.1 eligibility subset — full ranking/eligibility
   * with B22 arrives with the assignment engine). The ACCEPTED assignment row
   * and the DRIVER_ASSIGNED transition commit atomically, so two concurrent
   * assigns cannot both win (§10.4).
   */
  async adminAssign(
    deliveryId: string,
    driverId: string,
    adminId: string,
  ): Promise<{ status: string; eventId: string }> {
    return this.prisma.$transaction(async (tx) => {
      const delivery = await tx.delivery.findUnique({ where: { id: deliveryId } });
      if (!delivery) {
        throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery not found" });
      }
      if (delivery.status !== "CONFIRMED") {
        throw new ConflictException({
          code: "INVALID_TRANSITION",
          message: `Manual assignment requires CONFIRMED state (is ${delivery.status}) (§18.6)`,
        });
      }
      const profile = await tx.driverProfile.findUnique({ where: { userId: driverId } });
      if (!profile) {
        throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Unknown driver" });
      }
      if (profile.status !== "APPROVED") {
        throw new ConflictException({ code: "DRIVER_NOT_ELIGIBLE", message: "Driver is not approved (§11.1)" });
      }
      const active = await tx.driverAssignment.findFirst({
        where: {
          driverId,
          status: "ACCEPTED",
          delivery: { status: { notIn: ["COMPLETED", "CANCELLED", "FAILED"] } },
        },
      });
      if (active) {
        throw new ConflictException({
          code: "DRIVER_BUSY",
          message: "Driver already holds an active job (§8.1.4, B8)",
        });
      }
      await tx.driverAssignment.create({
        data: { deliveryId, driverId, status: "ACCEPTED", source: "ADMIN" },
      });
      return this.applyIn(tx, deliveryId, {
        to: "DRIVER_ASSIGNED",
        actorRole: "ADMIN",
        actorUserId: adminId,
      });
    });
  }
}
