import { DeliveryStatus } from "@go-foodie/shared";
import { describe, expect, it } from "vitest";

import { INCIDENT_BANNER, STATUS_LABELS, presentDelivery } from "./status";

describe("STATUS_LABELS (§7.2 / B14)", () => {
  it("has a friendly label for every one of the 12 statuses", () => {
    const all = Object.values(DeliveryStatus);
    expect(all).toHaveLength(12);
    for (const status of all) {
      expect(STATUS_LABELS[status], `missing label for ${status}`).toBeTruthy();
    }
  });

  it("uses the exact B14-approved arrival wording", () => {
    expect(STATUS_LABELS.ARRIVED_AT_PICKUP).toBe("Driver has arrived at pickup");
    expect(STATUS_LABELS.ARRIVED_AT_DROPOFF).toBe("Driver has arrived at the drop-off");
  });

  it("never leaks internal status names into customer labels", () => {
    for (const label of Object.values(STATUS_LABELS)) {
      expect(label).not.toMatch(/^[A-Z_]+$/);
    }
  });
});

describe("presentDelivery (§24 B12, round 11)", () => {
  it("shows no banner while the delivery is healthy", () => {
    const presentation = presentDelivery(DeliveryStatus.IN_TRANSIT);
    expect(presentation.banner).toBeUndefined();
    expect(presentation.label).toBe(STATUS_LABELS.IN_TRANSIT);
  });

  it("keeps the TRUE status and adds the support banner while incident-locked", () => {
    const presentation = presentDelivery(DeliveryStatus.IN_TRANSIT, true);
    expect(presentation.label).toBe(STATUS_LABELS.IN_TRANSIT);
    expect(presentation.banner).toBe("Support is handling this delivery");
    expect(presentation.banner).toBe(INCIDENT_BANNER);
  });

  it("uses the banner, never a problem word, in any locked state", () => {
    for (const status of Object.values(DeliveryStatus)) {
      const presentation = presentDelivery(status, true);
      expect(presentation.label).toBe(STATUS_LABELS[status]);
      expect(presentation.banner).toBe(INCIDENT_BANNER);
      expect(presentation.banner).not.toMatch(/problem/i);
    }
  });
});
