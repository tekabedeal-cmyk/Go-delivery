import { describe, expect, it } from "vitest";

import type { EarningsSummary } from "../api/client";
import {
  basisLabel,
  historyRows,
  periodRange,
  rangeParam,
  shareIndex,
  summarize,
  toRows,
} from "./earnings-view-model";

/** Fixed clock: Wed 2026-11-04 12:00 UTC (local 15:00 in Addis). */
const NOW = Date.parse("2026-11-04T12:00:00.000Z");

describe("periodRange — §8.1.15 chips", () => {
  it("today starts at midnight local and ends now", () => {
    const { from, to } = periodRange("today", NOW);
    expect(to.getTime()).toBe(NOW);
    expect(from.getHours()).toBe(0);
    expect(from.getMinutes()).toBe(0);
    expect(from.getFullYear()).toBe(new Date(NOW).getFullYear());
  });

  it("week covers the last 7 calendar days", () => {
    const { from } = periodRange("week", NOW);
    const day = from.getDate();
    expect((NOW - from.getTime()) / 36e5).toBeCloseTo(6 * 24 + (new Date(NOW).getHours()), 1);
    expect(day).toBe(new Date(NOW - 6 * 24 * 36e5).getDate());
  });

  it("month starts on the 1st of the current month", () => {
    const { from } = periodRange("month", NOW);
    expect(from.getDate()).toBe(1);
    expect(from.getMonth()).toBe(new Date(NOW).getMonth());
  });

  it("rangeParam emits ISO strings for the API", () => {
    const { from, to } = rangeParam(periodRange("today", NOW));
    expect(new Date(from).toISOString()).toBe(from);
    expect(new Date(to) <= new Date(NOW + 1_000)).toBe(true);
  });
});

const summary: EarningsSummary = {
  from: "2026-11-04T00:00:00.000Z",
  to: "2026-11-04T12:00:00.000Z",
  rule: { driverSharePct: 70, attemptFeeCents: 5_000 },
  totals: {
    completedCount: 2,
    failedAttemptsCount: 1,
    cancelledCount: 1,
    finalPriceTotalCents: 41_000,
    driverTotalCents: 29_300,
    pendingSettlement: true,
  },
  deliveries: [
    {
      deliveryId: "d1",
      code: "AD-20261101-AAAA01",
      status: "COMPLETED",
      placedAt: "2026-11-01T10:00:00.000Z",
      finalPriceCents: 20_600,
      driverShareCents: 14_420,
      basis: "SHARE",
    },
    {
      deliveryId: "d2",
      code: "AD-20261102-BBBB02",
      status: "COMPLETED",
      placedAt: "2026-11-02T10:00:00.000Z",
      finalPriceCents: 20_400,
      driverShareCents: 14_280,
      basis: "SHARE",
    },
    {
      deliveryId: "d3",
      code: "AD-20261103-CCCC03",
      status: "FAILED",
      placedAt: "2026-11-03T10:00:00.000Z",
      finalPriceCents: 18_000,
      driverShareCents: 5_000,
      basis: "ATTEMPT_FEE",
    },
    {
      deliveryId: "d4",
      code: "AD-20261104-DDDD04",
      status: "CANCELLED",
      placedAt: "2026-11-04T10:00:00.000Z",
      finalPriceCents: 15_000,
      driverShareCents: 0,
      basis: "NONE",
    },
  ],
};

describe("server-data mapping — no client-side money math (§12.1)", () => {
  it("summarize passes the server totals through", () => {
    expect(summarize(summary)).toEqual({
      completedCount: 2,
      failedAttemptsCount: 1,
      cancelledCount: 1,
      driverTotalCents: 29_300,
    });
  });

  it("toRows keeps the server share per line", () => {
    const rows = toRows(summary.deliveries);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({
      deliveryId: "d1",
      code: "AD-20261101-AAAA01",
      status: "COMPLETED",
      placedAt: "2026-11-01T10:00:00.000Z",
      shareCents: 14_420,
      basis: "SHARE",
    });
  });

  it("shareIndex maps delivery ids to the server share", () => {
    const index = shareIndex(summary);
    expect(index.get("d1")).toBe(14_420);
    expect(index.get("d4")).toBe(0);
    expect(shareIndex(null).size).toBe(0);
  });

  it("basisLabel matches the §12.3 wording", () => {
    expect(basisLabel("SHARE")).toBe("Delivered earnings");
    expect(basisLabel("ATTEMPT_FEE")).toBe("Attempt fee");
    expect(basisLabel("NONE")).toBe("No fee due");
  });
});

describe("historyRows — §8.1.14 pinning", () => {
  const make = (id: string, placedAt: string, status: "COMPLETED" | "IN_TRANSIT", problemFlag = false) => ({
    id,
    code: `AD-${id}`,
    status,
    problemFlag,
    categoryId: "cat",
    itemDescription: "parcel",
    notes: null,
    quotedPrice: 1,
    finalPrice: 1,
    distanceKm: null,
    pickup: { address: "a", contactName: "n", contactPhone: "p", lat: 0, lng: 0 },
    dropoff: { address: "a", contactName: "n", contactPhone: "p", lat: 0, lng: 0 },
    proofPhotoUrl: null,
    placedAt,
    confirmedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    cancellationReason: null,
  } as never);

  it("pins the active job on top, then newest-first history", () => {
    const rows = historyRows([
      make("old", "2026-10-01T00:00:00.000Z", "COMPLETED"),
      make("new", "2026-10-05T00:00:00.000Z", "COMPLETED"),
      make("mid", "2026-10-03T00:00:00.000Z", "COMPLETED"),
      make("live", "2026-10-02T00:00:00.000Z", "IN_TRANSIT"),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["live", "new", "mid", "old"]);
  });

  it("pins problem-flagged deliveries even when terminal", () => {
    const rows = historyRows([
      make("done", "2026-10-05T00:00:00.000Z", "COMPLETED"),
      make("flag", "2026-10-01T00:00:00.000Z", "COMPLETED", true),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["flag", "done"]);
  });
});
