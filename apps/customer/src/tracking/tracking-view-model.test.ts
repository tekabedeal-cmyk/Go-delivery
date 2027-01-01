import { describe, expect, it } from "vitest";

import type { Delivery, DeliveryEvent } from "../api/client";
import { ApiError } from "../api/client";
import {
  BACKOFF_MS,
  buildTrackingViewModel,
  canCancel,
  mapStatus,
  nextPollDelay,
  receiptConfirmationStatus,
  shouldContinuePolling,
  TRACKING_LABELS,
} from "./tracking-view-model";

const delivery = (over: Partial<Delivery> = {}): Delivery => ({
  id: "d1",
  code: "AD-1",
  status: "CONFIRMED",
  problemFlag: false,
  categoryId: "cat1",
  itemDescription: "Documents",
  notes: null,
  quotedPrice: 12000,
  finalPrice: 12000,
  distanceKm: 3.2,
  pickup: {
    address: "Bole",
    contactName: "A",
    contactPhone: "0911223344",
    point: { lat: 9.0, lng: 38.7 },
  },
  dropoff: {
    address: "Piassa",
    contactName: "B",
    contactPhone: "0911223355",
    point: { lat: 9.03, lng: 38.74 },
  },
  proofPhotoUrl: null,
  placedAt: "2026-10-17T08:00:00.000Z",
  confirmedAt: "2026-10-17T08:00:05.000Z",
  deliveredAt: null,
  cancelledAt: null,
  cancellationReason: null,
  ...over,
});

const event = (over: Partial<DeliveryEvent> = {}): DeliveryEvent => ({
  id: "e1",
  type: "STATUS_CHANGED",
  fromStatus: "REQUESTED",
  toStatus: "CONFIRMED",
  actorRole: "SYSTEM",
  metadata: null,
  createdAt: "2026-10-17T08:00:05.000Z",
  ...over,
});

describe("mapStatus / TRACKING_LABELS (§24 B14 friendly labels)", () => {
  it("maps every real server status to a label", () => {
    const serverStatuses = [
      "REQUESTED",
      "CONFIRMED",
      "DRIVER_ASSIGNED",
      "DRIVER_EN_ROUTE",
      "ARRIVED_AT_PICKUP",
      "PICKED_UP",
      "IN_TRANSIT",
      "ARRIVED_AT_DROPOFF",
      "DELIVERED",
      "COMPLETED",
      "CANCELLED",
      "FAILED",
    ];
    for (const status of serverStatuses) {
      expect(mapStatus(status)).toBe(status);
      expect(TRACKING_LABELS[mapStatus(status)].length).toBeGreaterThan(0);
    }
  });

  it("uses friendly arrival copy while the server keeps internal status", () => {
    expect(TRACKING_LABELS.ARRIVED_AT_PICKUP).toBe("Driver has arrived at pickup");
    expect(TRACKING_LABELS.ARRIVED_AT_DROPOFF).toBe("Driver has arrived at the drop-off");
  });

  it("degrades unknown values to UNKNOWN instead of crashing", () => {
    expect(mapStatus("SOMETHING_NEW")).toBe("UNKNOWN");
    expect(mapStatus("SOMETHING_NEW")).toBe("UNKNOWN");
  });
});

describe("§7.2 CAN/CANNOT table", () => {
  it("allows cancel only pre-pickup", () => {
    for (const status of [
      "REQUESTED",
      "CONFIRMED",
      "DRIVER_ASSIGNED",
      "DRIVER_EN_ROUTE",
      "ARRIVED_AT_PICKUP",
    ] as const) {
      expect(canCancel(delivery({ status }))).toBe(true);
    }
    for (const status of [
      "PICKED_UP",
      "IN_TRANSIT",
      "ARRIVED_AT_DROPOFF",
      "DELIVERED",
      "COMPLETED",
      "CANCELLED",
      "FAILED",
    ] as const) {
      expect(canCancel(delivery({ status }))).toBe(false);
    }
  });

  it("offers receipt confirmation only at DELIVERED", () => {
    expect(receiptConfirmationStatus(delivery({ status: "DELIVERED" }))).toBe(true);
    expect(receiptConfirmationStatus(delivery({ status: "COMPLETED" }))).toBe(false);
    expect(receiptConfirmationStatus(delivery({ status: "IN_TRANSIT" }))).toBe(false);
  });
});

describe("buildTrackingViewModel (§21 classes)", () => {
  it("class 1 blocking error: never loaded AND failing → blocked with retry, no data", () => {
    const vm = buildTrackingViewModel({
      delivery: null,
      events: [],
      lastFetchError: new Error("timeout"),
      hasLoaded: false,
      lastUpdated: null,
    });
    expect(vm.blocked).toBe(true);
    expect(vm.banner).toBe("Couldn't refresh — showing your last view.");
    expect(vm.lastUpdated).toBeNull();
    expect(vm.canCancel).toBe(false);
    expect(vm.canConfirmReceipt).toBe(false);
    expect(vm.events).toEqual([]);
  });

  it("class 1 offline: loaded earlier → NOT blocked, offline banner, action queued", () => {
    const vm = buildTrackingViewModel({
      delivery: delivery(),
      events: [event()],
      lastFetchError: new TypeError("Network request failed"),
      hasLoaded: true,
      lastUpdated: "2026-10-17T08:05:00.000Z",
    });
    expect(vm.blocked).toBe(false);
    expect(vm.banner).toContain("offline");
    expect(vm.shouldQueueRetry).toBe(true);
    expect(vm.lastUpdated).toBe("2026-10-17T08:05:00.000Z");
    expect(vm.status).toBe("CONFIRMED");
    // §21: never present a failed refresh as progress — actions gated while failing
    expect(vm.canCancel).toBe(false);
    expect(vm.canConfirmReceipt).toBe(false);
  });

  it("server rejection is not offline: banner shown, no queueing", () => {
    const vm = buildTrackingViewModel({
      delivery: delivery(),
      events: [],
      lastFetchError: new ApiError("FORBIDDEN", "nope", 403),
      hasLoaded: true,
      lastUpdated: "2026-10-17T08:05:00.000Z",
    });
    expect(vm.shouldQueueRetry).toBe(false);
    expect(vm.blocked).toBe(false);
    expect(vm.banner).toBe("Couldn't refresh — showing your last view.");
  });

  it("healthy load: no banner, actions derived from status, events attached", () => {
    const vm = buildTrackingViewModel({
      delivery: delivery({ status: "DELIVERED" }),
      events: [event()],
      lastFetchError: null,
      hasLoaded: true,
      lastUpdated: "2026-10-17T09:00:00.000Z",
    });
    expect(vm.banner).toBeNull();
    expect(vm.blocked).toBe(false);
    expect(vm.shouldQueueRetry).toBe(false);
    expect(vm.label).toBe("Delivered");
    expect(vm.canConfirmReceipt).toBe(true);
    expect(vm.canCancel).toBe(false);
    expect(vm.events).toHaveLength(1);
  });

  it("§24 B12: PROBLEM overlay keeps the true status, adds the support banner", () => {
    const vm = buildTrackingViewModel({
      delivery: delivery({ status: "IN_TRANSIT", problemFlag: true }),
      events: [],
      lastFetchError: null,
      hasLoaded: true,
      lastUpdated: "2026-10-17T09:00:00.000Z",
    });
    expect(vm.status).toBe("IN_TRANSIT");
    expect(vm.label).toBe("On the way to the drop-off");
    expect(vm.problem).toBe(true);
    expect(vm.problemLabel).toBe("Support is handling this delivery");
  });
});

describe("polling", () => {
  it("escalates through the backoff ladder and caps at the last step", () => {
    expect(nextPollDelay(0)).toBe(BACKOFF_MS[0]);
    expect(nextPollDelay(1)).toBe(BACKOFF_MS[1]);
    expect(nextPollDelay(2)).toBe(BACKOFF_MS[2]);
    expect(nextPollDelay(50)).toBe(BACKOFF_MS[BACKOFF_MS.length - 1]);
    expect(nextPollDelay(-1)).toBe(BACKOFF_MS[0]);
  });

  it("stops polling on terminal states and keeps trying otherwise", () => {
    expect(shouldContinuePolling(delivery({ status: "COMPLETED" }), 0)).toBe(false);
    expect(shouldContinuePolling(delivery({ status: "CANCELLED" }), 0)).toBe(false);
    expect(shouldContinuePolling(delivery({ status: "FAILED" }), 0)).toBe(false);
    expect(shouldContinuePolling(delivery({ status: "IN_TRANSIT" }), 0)).toBe(true);
    expect(shouldContinuePolling(null, 0)).toBe(true);
    // hard cap on consecutive-failure escalation
    expect(shouldContinuePolling(delivery({ status: "IN_TRANSIT" }), 100)).toBe(false);
  });
});