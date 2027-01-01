import { describe, expect, it } from "vitest";

import type { DeliveryStatus } from "@go-foodie/shared";

import { eventLabel, isDriverActiveJob, jobView, mapsDestination, mapsDirUrl } from "./job-view-model";

const endpoints = {
  pickup: { point: { lat: 9.01, lng: 38.75 } },
  dropoff: { point: { lat: 9.05, lng: 38.79 } },
};

describe("jobView — §8.3 one-next-action per status", () => {
  it("maps every §10.1 driver status to exactly the §8.3 dominant action", () => {
    const cases: Array<
      [DeliveryStatus, { label: string; phase: string | null; maps: "pickup" | "dropoff" | null }]
    > = [
      ["DRIVER_ASSIGNED", { label: "Navigate to pickup", phase: "en-route", maps: "pickup" }],
      ["DRIVER_EN_ROUTE", { label: "I've arrived", phase: "arrived", maps: null }],
      ["ARRIVED_AT_PICKUP", { label: "Confirm pickup", phase: "pickup", maps: null }],
      ["PICKED_UP", { label: "Navigate to drop-off", phase: "in-transit", maps: "dropoff" }],
      ["IN_TRANSIT", { label: "Arrived at drop-off", phase: "arrived-dropoff", maps: null }],
      ["ARRIVED_AT_DROPOFF", { label: "Confirm delivery", phase: "deliver", maps: null }],
    ];
    for (const [status, expected] of cases) {
      const view = jobView({ status, problemFlag: false });
      expect(view.label, status).toBe(expected.label);
      expect(view.phase, status).toBe(expected.phase);
      expect(view.opensMaps, status).toBe(expected.maps);
      expect(view.kind === "none" || view.kind === "locked", status).toBe(false);
    }
  });

  it("requires the proof photo only on confirm delivery (MUST §5.1)", () => {
    expect(jobView({ status: "ARRIVED_AT_DROPOFF", problemFlag: false }).requiresProofPhoto).toBe(
      true,
    );
    for (const status of [
      "DRIVER_ASSIGNED",
      "DRIVER_EN_ROUTE",
      "ARRIVED_AT_PICKUP",
      "PICKED_UP",
      "IN_TRANSIT",
    ] as DeliveryStatus[]) {
      expect(jobView({ status, problemFlag: false }).requiresProofPhoto, status).toBe(false);
    }
  });

  it("focuses the pickup cards before pickup and the drop-off cards after", () => {
    expect(jobView({ status: "DRIVER_ASSIGNED", problemFlag: false }).focus).toBe("pickup");
    expect(jobView({ status: "ARRIVED_AT_PICKUP", problemFlag: false }).focus).toBe("pickup");
    expect(jobView({ status: "PICKED_UP", problemFlag: false }).focus).toBe("dropoff");
    expect(jobView({ status: "IN_TRANSIT", problemFlag: false }).focus).toBe("dropoff");
  });

  it("locks the job while the PROBLEM overlay is set — no action, calm wording", () => {
    const view = jobView({ status: "IN_TRANSIT", problemFlag: true });
    expect(view.kind).toBe("locked");
    expect(view.phase).toBeNull();
    expect(view.label).toBe("");
    expect(view.title).toContain("Support is handling this delivery");
    // The overlay never replaces the true status (B12: status stays server truth).
    expect(view.reason).toBeTruthy();
  });

  it("offers 'done' at DELIVERED/COMPLETED and 'back home' at terminal negatives", () => {
    expect(jobView({ status: "DELIVERED", problemFlag: false }).kind).toBe("done");
    expect(jobView({ status: "COMPLETED", problemFlag: false }).kind).toBe("done");
    expect(jobView({ status: "CANCELLED", problemFlag: false }).kind).toBe("ended");
    expect(jobView({ status: "FAILED", problemFlag: false }).kind).toBe("ended");
    for (const status of ["DELIVERED", "COMPLETED", "CANCELLED", "FAILED"] as DeliveryStatus[]) {
      expect(jobView({ status, problemFlag: false }).phase, status).toBeNull();
    }
  });

  it("has no driver action pre-assignment", () => {
    expect(jobView({ status: "CONFIRMED", problemFlag: false }).kind).toBe("none");
    expect(jobView({ status: "REQUESTED", problemFlag: false }).kind).toBe("none");
  });
});

describe("isDriverActiveJob (§8.1.4 B8 availability pin)", () => {
  it("is true for the whole assigned→delivered window and false otherwise", () => {
    expect(isDriverActiveJob("DRIVER_ASSIGNED")).toBe(true);
    expect(isDriverActiveJob("IN_TRANSIT")).toBe(true);
    expect(isDriverActiveJob("DELIVERED")).toBe(true); // pinned until customer confirms
    expect(isDriverActiveJob("CONFIRMED")).toBe(false);
    expect(isDriverActiveJob("COMPLETED")).toBe(false);
    expect(isDriverActiveJob("CANCELLED")).toBe(false);
    expect(isDriverActiveJob("FAILED")).toBe(false);
  });
});

describe("maps handoff (§8.0 — delegated to Google Maps/Waze)", () => {
  it("picks the requested endpoint and builds a directions URL", () => {
    expect(mapsDestination("pickup", endpoints)).toEqual({ lat: 9.01, lng: 38.75 });
    expect(mapsDestination("dropoff", endpoints)).toEqual({ lat: 9.05, lng: 38.79 });
    expect(mapsDirUrl({ lat: 9.01, lng: 38.75 })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=9.01,38.75&travelmode=driving",
    );
  });
});

describe("eventLabel", () => {
  it("gives friendly timeline text and falls back to title-cased type names", () => {
    expect(eventLabel("PICKED_UP")).toBe("Item picked up");
    expect(eventLabel("DELIVERY_COMPLETED")).toBe("Customer confirmed receipt");
    expect(eventLabel("SOME_FUTURE_EVENT")).toBe("Some Future Event");
  });
});
