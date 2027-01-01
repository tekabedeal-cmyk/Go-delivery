/**
 * History / earnings view-model (MVP-SPEC §8.1.14–15, §12.3).
 *
 * Pure date math and server-data shaping only — the share itself is always
 * the server's `driverShareCents` (§12.1: the client never computes money).
 */

import type { Delivery, EarningsLine, EarningsSummary } from "../api/client";

/** §8.1.15 filter chips: today / this week / this month. */
export type EarningsPeriod = "today" | "week" | "month";

export interface PeriodRange {
  from: Date;
  to: Date;
}

/** Calendar start (local day) of the timestamp — the devices runs in Addis tz. */
function startOfDay(ms: number): Date {
  const day = new Date(ms);
  day.setHours(0, 0, 0, 0);
  return day;
}

/**
 * Ranges for the three chips (device-local calendar):
 * - today → start of day .. now
 * - week  → start of day 6 days ago .. now (last 7 calendar days)
 * - month → start of this month .. now
 */
export function periodRange(period: EarningsPeriod, nowMs: number): PeriodRange {
  const to = new Date(nowMs);
  if (period === "today") return { from: startOfDay(nowMs), to };
  if (period === "week") return { from: startOfDay(nowMs - 6 * 24 * 3600 * 1000), to };
  const month = startOfDay(nowMs);
  month.setDate(1);
  return { from: month, to };
}

/** ISO request form for getEarnings. */
export function rangeParam(range: PeriodRange): { from: string; to: string } {
  return { from: range.from.toISOString(), to: range.to.toISOString() };
}

/** One renderable earnings/history row. */
export interface EarningsRow {
  deliveryId: string;
  code: string;
  status: string;
  placedAt: string;
  shareCents: number;
  basis: EarningsLine["basis"];
}

/** Map the server's lines into rows — no recomputation (§12.1). */
export function toRows(lines: EarningsLine[]): EarningsRow[] {
  return lines.map((l) => ({
    deliveryId: l.deliveryId,
    code: l.code,
    status: l.status,
    placedAt: l.placedAt,
    shareCents: l.driverShareCents,
    basis: l.basis,
  }));
}

/** Totals the screen header shows (pending settlement always server-stamped). */
export function summarize(summary: EarningsSummary): {
  completedCount: number;
  failedAttemptsCount: number;
  cancelledCount: number;
  driverTotalCents: number;
} {
  return {
    completedCount: summary.totals.completedCount,
    failedAttemptsCount: summary.totals.failedAttemptsCount,
    cancelledCount: summary.totals.cancelledCount,
    driverTotalCents: summary.totals.driverTotalCents,
  };
}

/**
 * §8.1.14 history: active job pinned on top, then newest first. Terminal
 * deliveries come from the same /deliveries list — statuses filter client-side
 * using server data only.
 */
export function historyRows(deliveries: Delivery[]): Delivery[] {
  const active = (s: Delivery["status"]): boolean =>
    ["DRIVER_ASSIGNED", "DRIVER_EN_ROUTE", "ARRIVED_AT_PICKUP", "PICKED_UP", "IN_TRANSIT", "ARRIVED_AT_DROPOFF", "DELIVERED"].includes(s);
  const sorted = [...deliveries].sort(
    (a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt),
  );
  const pinned = sorted.filter((d) => d.problemFlag || active(d.status));
  const rest = sorted.filter((d) => !(d.problemFlag || active(d.status)));
  return [...pinned, ...rest];
}

/** Share lookup built from an earnings summary — fee lines for history rows. */
export function shareIndex(summary: EarningsSummary | null): Map<string, number> {
  const map = new Map<string, number>();
  if (summary) for (const line of summary.deliveries) map.set(line.deliveryId, line.driverShareCents);
  return map;
}

/** Basis label shown beside the fee (pending settlement wording, §12.3). */
export function basisLabel(basis: EarningsLine["basis"]): string {
  switch (basis) {
    case "SHARE":
      return "Delivered earnings";
    case "ATTEMPT_FEE":
      return "Attempt fee";
    default:
      return "No fee due";
  }
}
