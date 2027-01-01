import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { DeliveryStatus } from "@prisma/client";

import { PrismaService } from "../../common/prisma.service";

/**
 * §8.1.15/§12.3 driver earnings — computed, never stored (no wallet/payout
 * tables, §19 out-of-scope; settlement is manual admin remittance in MVP).
 *
 * Formula (owner round 9, §24 A5): flat split of `finalPrice` — driver keeps
 * `settlement.driverSharePct` (seed 70%), platform 30%. The split applies to
 * `finalPrice` as a whole (§12.3): multipliers and the night surcharge sit
 * inside it. Waiting fee (§12.3: 100% driver) is NOT separated per delivery —
 * per-delivery waiting minutes are not recorded on the Delivery row in MVP,
 * so the share is the flat split; the limitation is recorded in DECISIONS.md.
 *
 * Failed deliveries: post-pickup → flat attempt fee
 * `settlement.failedAttemptFeeCents` (seed 5000¢ = 50 ETB); pre-pickup → 0.
 * "Post-pickup" ≈ the delivery recorded any pickup-phase event (§8.2 table:
 * the fee compensates the attempt, §20.16). Cash is never "earned" on FAILED
 * (§12.4): the fee is the settlement input only.
 *
 * Settings are seeded owner-approved values in AppSetting (§12.3), read like
 * the assignment engine reads its timers — admin-editable without code
 * changes; the values below only fire when the seed row is missing.
 */

const DEFAULT_SHARE_PCT = 70;
const DEFAULT_ATTEMPT_FEE_CENTS = 5_000;

/** Bounded query range (§18.4 "bounded range" for GET /driver/earnings). */
export const MAX_RANGE_DAYS = 186;

/** Statuses whose earnings line is a settled input (terminal, §10.1). */
const TERMINAL: DeliveryStatus[] = ["COMPLETED", "CANCELLED", "FAILED"];

/** Handover-confirmed statuses for COMPLETED deliveries (deliveredAt set). */
const DELIVERED_PLUS: DeliveryStatus[] = ["DELIVERED", "COMPLETED"];

/** Forms the basis for an earnings line (per the A5 formula). */
export type EarningsBasis = "SHARE" | "ATTEMPT_FEE" | "NONE";

/** Pure share math (integer cents ETB, §19.1 — never floats). */
export function driverShareCents(finalPriceCents: number, sharePct: number): number {
  return Math.floor((finalPriceCents * sharePct) / 100);
}

export interface EarningsLine {
  deliveryId: string;
  code: string;
  status: DeliveryStatus;
  placedAt: string;
  finalPriceCents: number;
  driverShareCents: number;
  basis: EarningsBasis;
}

export interface EarningsResult {
  from: string;
  to: string;
  rule: { driverSharePct: number; attemptFeeCents: number };
  totals: {
    completedCount: number;
    failedAttemptsCount: number;
    cancelledCount: number;
    finalPriceTotalCents: number;
    driverTotalCents: number;
    pendingSettlement: true;
  };
  deliveries: EarningsLine[];
}

@Injectable()
export class DriverEarningsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Validated settlement settings (§12.3) with seed-default fallbacks. */
  private async settings(): Promise<{ driverSharePct: number; attemptFeeCents: number }> {
    const rows = await this.prisma.appSetting.findMany({
      where: { key: { in: ["settlement.driverSharePct", "settlement.failedAttemptFeeCents"] } },
      select: { key: true, valueJson: true },
    });
    let driverSharePct = DEFAULT_SHARE_PCT;
    let attemptFeeCents = DEFAULT_ATTEMPT_FEE_CENTS;
    for (const row of rows) {
      const v = row.valueJson;
      if (row.key === "settlement.driverSharePct" && typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100) {
        driverSharePct = Math.floor(v);
      }
      if (
        row.key === "settlement.failedAttemptFeeCents" &&
        typeof v === "number" &&
        Number.isFinite(v) &&
        v >= 0
      ) {
        attemptFeeCents = Math.floor(v);
      }
    }
    return { driverSharePct, attemptFeeCents };
  }

  /** Share/fee basis for one terminal delivery row (pure, exported for tests via statics). */
  static basisFor(status: DeliveryStatus, pickedUp: boolean): EarningsBasis {
    if (status === "COMPLETED") return "SHARE";
    if (status === "FAILED") return pickedUp ? "ATTEMPT_FEE" : "NONE";
    return "NONE"; // CANCELLED — pre-pickup cancels pay 0 (post-pickup cancel is not permitted, §6)
  }

  /**
   * §18.4 GET /driver/earnings — this driver's own history scoped by the JWT.
   * Lines are the terminal deliveries this driver SERVED (a completed or
   * failed delivery keeps its ACCEPTED assignment; reassignment flips the
   * released driver's row).
   */
  async earnings(driverId: string, from: Date, to: Date): Promise<EarningsResult> {
    const { driverSharePct, attemptFeeCents } = await this.settings();

    const assignments = await this.prisma.driverAssignment.findMany({
      where: { driverId, status: "ACCEPTED" },
      select: {
        deliveryId: true,
        delivery: {
          select: { id: true, code: true, status: true, finalPrice: true, placedAt: true },
        },
      },
    });

    const terminal = assignments
      .map((a) => a.delivery)
      .filter((d): d is { id: string; code: string; status: DeliveryStatus; finalPrice: number; placedAt: Date } =>
        Boolean(d) && TERMINAL.includes(d.status) && d.placedAt >= from && d.placedAt <= to,
      )
      .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime());

    // Post-pickup detection (§8.2): any pickup-phase event on the delivery.
    const ids = terminal.map((d) => d.id);
    const events = ids.length
      ? await this.prisma.deliveryEvent.findMany({
          where: { deliveryId: { in: ids }, toStatus: { in: DELIVERED_PLUS } },
          select: { deliveryId: true },
        })
      : [];
    const pickedUp = new Set(events.map((e) => e.deliveryId));

    const deliveries: EarningsLine[] = terminal.map((d) => {
      const basis = DriverEarningsService.basisFor(d.status, pickedUp.has(d.id));
      const share =
        basis === "SHARE"
          ? driverShareCents(d.finalPrice, driverSharePct)
          : basis === "ATTEMPT_FEE"
            ? attemptFeeCents
            : 0;
      return {
        deliveryId: d.id,
        code: d.code,
        status: d.status,
        placedAt: d.placedAt.toISOString(),
        finalPriceCents: d.finalPrice,
        driverShareCents: share,
        basis,
      };
    });

    const totals = deliveries.reduce(
      (acc, line) => {
        if (line.status === "COMPLETED") {
          acc.completedCount += 1;
          acc.finalPriceTotalCents += line.finalPriceCents;
        } else if (line.status === "FAILED" && line.basis === "ATTEMPT_FEE") {
          acc.failedAttemptsCount += 1;
        } else if (line.status === "CANCELLED") {
          acc.cancelledCount += 1;
        }
        acc.driverTotalCents += line.driverShareCents;
        return acc;
      },
      {
        completedCount: 0,
        failedAttemptsCount: 0,
        cancelledCount: 0,
        finalPriceTotalCents: 0,
        driverTotalCents: 0,
        pendingSettlement: true as const,
      },
    );

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      rule: { driverSharePct, attemptFeeCents },
      totals,
      deliveries,
    };
  }
}
