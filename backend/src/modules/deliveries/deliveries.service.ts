import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { Delivery, DeliveryStatus, Prisma } from "@prisma/client";

import { PrismaService } from "../../common/prisma.service";
import { AuthUser } from "../../common/auth";
import { AssignmentService } from "../assignments/assignment.service";
import { GeoPoint, PricingService } from "../pricing/pricing.service";
import { DeliveryStateService } from "./delivery-state.service";

/**
 * Deliveries read model + creation (MVP-SPEC §18.5): list/detail are scoped
 * by the JWT subject — never client-supplied IDs (§17.2) — contacts are
 * masked for drivers (F1 masked contact at launch), and creation verifies
 * the signed quote (F3), re-checks zones live, enforces the A3 re-quote
 * tolerance, and transitions REQUESTED→CONFIRMED in the same transaction.
 * Once the delivery rests at CONFIRMED, the §11 assignment engine is
 * dispatched (post-commit, §16.2) to open the exclusive offer loop.
 */

export interface EndpointContact {
  address: string;
  contactName: string;
  contactPhone: string;
  lat: number;
  lng: number;
}

export interface CreateDeliveryInput {
  categoryCode: string;
  pickup: EndpointContact;
  dropoff: EndpointContact;
  itemDescription: string;
  notes?: string;
  quoteToken: string;
}

const TERMINAL = ["COMPLETED", "CANCELLED", "FAILED"] as const;

function maskPhone(phone: string): string {
  if (phone.length <= 6) return "***";
  return `${phone.slice(0, 5)}***${phone.slice(-2)}`;
}

function newDeliveryCode(): string {
  const d = new Date();
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  return `AD-${ymd}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

type DeliveryRow = Delivery;

@Injectable()
export class DeliveriesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DeliveryStateService) private readonly state: DeliveryStateService,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(AssignmentService) private readonly assignments: AssignmentService,
  ) {}

  /** Contact masking for non-owner viewers (§7.1.19, F1). */
  static maskSnapshot(snapshot: unknown): unknown {
    if (snapshot === null || typeof snapshot !== "object") return snapshot;
    const s = snapshot as Record<string, unknown>;
    const phone = s.contactPhone;
    return typeof phone === "string" ? { ...s, contactPhone: maskPhone(phone) } : snapshot;
  }

  /** Serialize a delivery for a viewer role (CUSTOMER sees own data unmasked). */
  serialize(delivery: DeliveryRow, viewer: AuthUser): Record<string, unknown> {
    if (!delivery) return delivery;
    const mask = viewer.role !== "CUSTOMER";
    return {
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
      pickup: mask ? DeliveriesService.maskSnapshot(delivery.pickupSnapshot) : delivery.pickupSnapshot,
      dropoff: mask ? DeliveriesService.maskSnapshot(delivery.dropoffSnapshot) : delivery.dropoffSnapshot,
      proofPhotoUrl: delivery.proofPhotoUrl,
      placedAt: delivery.placedAt.toISOString(),
      confirmedAt: delivery.confirmedAt?.toISOString() ?? null,
      deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
      cancelledAt: delivery.cancelledAt?.toISOString() ?? null,
      cancellationReason: delivery.cancellationReason,
    };
  }

  private scopeFor(viewer: AuthUser): Record<string, unknown> {
    switch (viewer.role) {
      case "CUSTOMER":
        return { customerId: viewer.sub };
      case "DRIVER":
        // Spec §18.5: driver sees deliveries offered to or assigned to them.
        return { assignments: { some: { driverId: viewer.sub, status: { in: ["OFFERED", "ACCEPTED"] } } } };
      case "ADMIN":
        return {};
    }
  }

  async list(
    viewer: AuthUser,
    filters: { status?: DeliveryStatus; page: number; limit: number },
  ): Promise<unknown> {
    const where = {
      ...(this.scopeFor(viewer) as object),
      ...(filters.status ? { status: filters.status } : {}),
    } as { status?: DeliveryStatus } & Record<string, unknown>;
    const rows = await this.prisma.delivery.findMany({
      where,
      orderBy: { placedAt: "desc" },
      skip: (filters.page - 1) * filters.limit,
      take: filters.limit,
    });
    return rows.map((r) => this.serialize(r, viewer));
  }

  async detail(id: string, viewer: AuthUser): Promise<DeliveryRow> {
    const delivery = await this.prisma.delivery.findUnique({
      where: { id },
      include: { assignments: { orderBy: { offeredAt: "desc" } } },
    });
    if (!delivery) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery not found" });
    }
    const inScope =
      viewer.role === "ADMIN" ||
      delivery.customerId === viewer.sub ||
      delivery.assignments.some((a) => a.driverId === viewer.sub);
    // Non-participants get 404, not 403 — never leak existence (§7.1.19).
    if (!inScope) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery not found" });
    }
    return delivery;
  }

  async events(id: string, viewer: AuthUser): Promise<unknown> {
    await this.detail(id, viewer); // membership check (§18.5)
    const events = await this.prisma.deliveryEvent.findMany({
      where: { deliveryId: id },
      orderBy: { createdAt: "asc" },
    });
    return events.map((e) => ({
      id: e.id,
      type: e.type,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      actorRole: e.actorRole,
      metadata: e.metadataJson,
      createdAt: e.createdAt.toISOString(),
    }));
  }

  /**
   * Create + confirm (§18.5): quote signature verified, category active,
   * zones re-checked live, A3 tolerance enforced against a fresh
   * recomputation, then REQUESTED→CONFIRMED atomically (audited, §6).
   */
  async create(input: CreateDeliveryInput, customerId: string): Promise<Record<string, unknown>> {
    const quoted = await this.pricing.verifyQuoteToken(input.quoteToken, {
      categoryCode: input.categoryCode,
      pickup: { lat: input.pickup.lat, lng: input.pickup.lng },
      dropoff: { lat: input.dropoff.lat, lng: input.dropoff.lng },
    });

    const now = new Date();
    const recomputed = await this.pricing.computePrice(
      input.categoryCode,
      { lat: input.pickup.lat, lng: input.pickup.lng },
      { lat: input.dropoff.lat, lng: input.dropoff.lng },
      now,
    );
    if (!PricingService.withinTolerance(quoted.amountCents, recomputed.amountCents)) {
      throw new ConflictException({
        code: "STALE_QUOTE",
        message: "Pricing changed beyond the ±10%/±25 ETB tolerance; request a new quote (A3)",
        details: { quotedAmountCents: quoted.amountCents, currentAmountCents: recomputed.amountCents },
      });
    }

    const category = await this.prisma.deliveryCategory.findUnique({ where: { code: input.categoryCode } });
    if (!category) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Unknown category" });
    }

    const snapshot = (e: EndpointContact): Prisma.InputJsonObject => ({
      address: e.address,
      contactName: e.contactName,
      contactPhone: e.contactPhone,
      point: { lat: e.lat, lng: e.lng },
    });

    try {
      const { id, body } = await this.prisma.$transaction(async (tx) => {
        const delivery = await tx.delivery.create({
          data: {
            code: newDeliveryCode(),
            customerId,
            categoryId: category.id,
            status: "REQUESTED",
            pickupZoneId: recomputed.pickupZoneId,
            pickupSnapshot: snapshot(input.pickup),
            dropoffSnapshot: snapshot(input.dropoff),
            itemDescription: input.itemDescription,
            notes: input.notes ?? null,
            quotedPrice: quoted.amountCents,
            finalPrice: quoted.amountCents, // = quoted at confirmation (§12.2)
            distanceKm: recomputed.distanceKm,
            quotedRuleVersion: quoted.ruleVersion,
          },
        });
        // REQUESTED is transient but audited (§6 steps 1–2): confirm in the
        // same transaction so a delivery can never be stranded unconfirmed.
        await this.state.applyIn(tx, delivery.id, { to: "CONFIRMED", actorRole: "SYSTEM" });
        return {
          id: delivery.id,
          body: this.serialize({ ...delivery, status: "CONFIRMED" } as DeliveryRow, {
            sub: customerId,
            role: "CUSTOMER",
          }),
        };
      });
      // §11.2 "on delivery entering CONFIRMED": start the offer loop now that
      // the create has committed. Post-commit side effect (§16.2) that never
      // throws — a failed engine step must not fail the committed create.
      await this.assignments.dispatch(id);
      return body;
    } catch (e) {
      // Unique code collision (astronomically unlikely): retry once.
      if (
        e instanceof Error &&
        "code" in e &&
        (e as { code?: string }).code === "P2002"
      ) {
        return this.create(input, customerId);
      }
      throw e;
    }
  }
}
