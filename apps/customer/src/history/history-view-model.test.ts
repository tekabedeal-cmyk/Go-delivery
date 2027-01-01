import { describe, expect, it } from "vitest";

import type { Delivery } from "../api/client";
import {
  buildHistoryRows,
  emptyCopy,
  filterFor,
  HISTORY_FILTERS,
  isActive,
  matchesFilter,
  matchesSearch,
} from "./history-view-model";

function delivery(over: Partial<Delivery> = {}): Delivery {
  return {
    id: "d1",
    code: "AD-20261020-ABC123",
    status: "COMPLETED",
    problemFlag: false,
    categoryId: "cat",
    itemDescription: "Signed contract",
    notes: null,
    quotedPrice: 20_600,
    finalPrice: 20_600,
    distanceKm: 4,
    pickup: {
      address: "Bole Rd, Addis Ababa",
      contactName: "Abebe",
      contactPhone: "+251911223344",
      point: { lat: 9.02, lng: 38.75 },
    },
    dropoff: {
      address: "Piassa, Addis Ababa",
      contactName: "Selamawit",
      contactPhone: "+251911445566",
      point: { lat: 9.03, lng: 38.76 },
    },
    proofPhotoUrl: null,
    placedAt: "2026-10-20T10:00:00.000Z",
    confirmedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    cancellationReason: null,
    ...over,
  };
}

describe("filter chips map onto the §18.5 `status?` contract", () => {
  it("offers All, Active and the three terminal statuses", () => {
    expect(HISTORY_FILTERS.map((f) => f.key)).toEqual([
      "all",
      "active",
      "completed",
      "cancelled",
      "failed",
    ]);
    expect(filterFor("completed").status).toBe("COMPLETED");
    expect(filterFor("cancelled").status).toBe("CANCELLED");
    expect(filterFor("failed").status).toBe("FAILED");
    // The two non-exact filters never send a status the server can't answer.
    expect(filterFor("all").status).toBeUndefined();
    expect(filterFor("active").status).toBeUndefined();
    expect(filterFor("nope" as never).key).toBe("all");
  });

  it("active means every non-terminal state (§10.1)", () => {
    expect(isActive(delivery({ status: "IN_TRANSIT" }))).toBe(true);
    expect(isActive(delivery({ status: "CONFIRMED" }))).toBe(true);
    expect(isActive(delivery({ status: "DELIVERED" }))).toBe(true);
    expect(isActive(delivery({ status: "COMPLETED" }))).toBe(false);
    expect(isActive(delivery({ status: "CANCELLED" }))).toBe(false);
    expect(isActive(delivery({ status: "FAILED" }))).toBe(false);

    const active = filterFor("active");
    expect(matchesFilter(delivery({ status: "PICKED_UP" }), active)).toBe(true);
    expect(matchesFilter(delivery({ status: "FAILED" }), active)).toBe(false);
    expect(matchesFilter(delivery({ status: "FAILED" }), filterFor("all"))).toBe(true);
    expect(matchesFilter(delivery({ status: "FAILED" }), filterFor("failed"))).toBe(true);
    expect(matchesFilter(delivery({ status: "CANCELLED" }), filterFor("failed"))).toBe(false);
  });
});

describe("search (§7 screen 18: search by code)", () => {
  it("matches the code case-insensitively, or the item description", () => {
    const d = delivery();
    expect(matchesSearch(d, "abc123")).toBe(true);
    expect(matchesSearch(d, "  AD-2026  ")).toBe(true);
    expect(matchesSearch(d, "contract")).toBe(true);
    expect(matchesSearch(d, "nomatch")).toBe(false);
    expect(matchesSearch(d, "   ")).toBe(true); // empty query = no filter
  });
});

describe("buildHistoryRows", () => {
  it("pins active deliveries on top while keeping newest-first order (§7.1.18)", () => {
    const rows = buildHistoryRows(
      [
        delivery({ id: "old-active", status: "DRIVER_EN_ROUTE", placedAt: "2026-10-18T09:00:00.000Z" }),
        delivery({ id: "new-done", status: "COMPLETED", placedAt: "2026-10-25T09:00:00.000Z" }),
        delivery({ id: "new-active", status: "IN_TRANSIT", placedAt: "2026-10-26T09:00:00.000Z" }),
        delivery({ id: "old-done", status: "CANCELLED", placedAt: "2026-10-19T09:00:00.000Z" }),
      ],
      filterFor("all"),
    );
    expect(rows.map((r) => r.id)).toEqual(["new-active", "old-active", "new-done", "old-done"]);
  });

  it("applies the active filter and the search together", () => {
    const rows = buildHistoryRows(
      [
        delivery({ id: "a", status: "CONFIRMED", code: "AD-1-XYZ" }),
        delivery({ id: "b", status: "COMPLETED", code: "AD-1-XYZ" }),
        delivery({ id: "c", status: "COMPLETED", code: "AD-2-QQQ" }),
      ],
      filterFor("active"),
      "xyz",
    );
    expect(rows.map((r) => r.id)).toEqual(["a"]);
  });

  it("renders friendly labels, B12 banner, price and date (B14/B12)", () => {
    const [row] = buildHistoryRows(
      [delivery({ status: "ARRIVED_AT_DROPOFF", problemFlag: true, finalPrice: 12_345 })],
      filterFor("all"),
    );
    expect(row).toBeDefined();
    expect(row!.statusLabel).toBe("Driver has arrived at the drop-off");
    expect(row!.banner).toBe("Support is handling this delivery");
    expect(row!.priceLabel).toBe("123.45 ETB");
    expect(row!.dateLabel).toContain("2026");
    expect(row!.active).toBe(true);
    expect(row!.from).toBe("Bole Rd, Addis Ababa");
    expect(row!.code).toBe("AD-20261020-ABC123");

    const [clean] = buildHistoryRows([delivery({ status: "COMPLETED" })], filterFor("all"));
    expect(clean!.banner).toBeUndefined();
    expect(clean!.active).toBe(false);
  });
});

describe("empty copy", () => {
  it("first run invites an order; a filtered view explains the filter", () => {
    expect(emptyCopy(false, filterFor("all")).title).toBe("No deliveries yet");

    const activeEmpty = emptyCopy(true, filterFor("active"));
    expect(activeEmpty.title).toBe("No active deliveries");

    const failedEmpty = emptyCopy(true, filterFor("failed"));
    expect(failedEmpty.title).toBe("No failed deliveries");
    expect(failedEmpty.detail).toContain("could not be completed");
  });
});
