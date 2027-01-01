import { describe, expect, it } from "vitest";

import type { Offer } from "../api/client";

import { formatDistance, formatFee, offerCountdown, primaryOffer } from "./offer-model";

function offer(id: string, expiresAt: string | null): Offer {
  return {
    id,
    offeredAt: "2026-10-18T10:00:00.000Z",
    expiresAt,
    delivery: {
      code: `AD-${id}`,
      itemDescription: "Documents",
      notes: null,
      category: { code: "documents", name: "Documents" },
      pickup: {
        address: "Bole, Addis Ababa",
        contactName: "Abebe",
        contactPhone: "+251911000000***",
        point: { lat: 9.01, lng: 38.75 },
      },
      dropoff: {
        address: "Piassa, Addis Ababa",
        contactName: "Selam",
        contactPhone: "+251911111111***",
        point: { lat: 9.05, lng: 38.79 },
      },
      distanceKm: 3.4,
      finalPrice: 16_200,
    },
  };
}

describe("offerCountdown (§8.1.5 — server-driven timer)", () => {
  const now = Date.parse("2026-10-18T10:00:10.000Z");

  it("counts whole seconds left against the server's expiresAt", () => {
    expect(offerCountdown("2026-10-18T10:01:10.000Z", now)).toEqual({
      secondsLeft: 60,
      expired: false,
    });
    // Sub-second remainder rounds up so the UI never shows 0 while alive.
    expect(offerCountdown("2026-10-18T10:00:10.400Z", now).secondsLeft).toBe(1);
  });

  it("flags expiry once the server timer passes (auto-expire, §8.2)", () => {
    expect(offerCountdown("2026-10-18T10:00:09.000Z", now)).toEqual({
      secondsLeft: 0,
      expired: true,
    });
    expect(offerCountdown("2026-10-18T10:00:10.000Z", now).expired).toBe(true);
  });

  it("never invents a duration when the server sent none", () => {
    expect(offerCountdown(null, now)).toEqual({ secondsLeft: null, expired: false });
    expect(offerCountdown("not-a-date", now)).toEqual({ secondsLeft: null, expired: false });
  });
});

describe("primaryOffer (exclusive offer, §11.1)", () => {
  it("returns the first open offer or null", () => {
    expect(primaryOffer([])).toBeNull();
    const first = offer("o1", null);
    expect(primaryOffer([first, offer("o2", null)])).toBe(first);
  });
});

describe("formatters", () => {
  it("formats distance from the server's Haversine value", () => {
    expect(formatDistance(3.44)).toBe("3.4 km");
    expect(formatDistance(0.42)).toBe("420 m");
    expect(formatDistance(null)).toBe("Distance unknown");
  });

  it("formats integer cents as ETB (§12.1)", () => {
    expect(formatFee(16_200)).toBe("162.00 ETB");
    expect(formatFee(12_500)).toBe("125.00 ETB");
  });
});