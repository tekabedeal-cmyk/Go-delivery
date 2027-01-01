import { describe, expect, it } from "vitest";

import {
  DriverEarningsService,
  driverShareCents,
} from "./earnings.service";

/**
 * §12.3/§24 A5 unit pins for the pure share math + basis rules:
 *   - flat 70/30 split of finalPrice, integer cents, floors down;
 *   - post-pickup FAILED → flat attempt fee; pre-pickup → 0;
 *   - CANCELLED → 0 (pre-pickup cancel; post-pickup cancel is not permitted).
 */

describe("driverShareCents — flat split (§12.3)", () => {
  it("computes 70% of finalPrice in integer cents", () => {
    expect(driverShareCents(20_600, 70)).toBe(14_420);
    expect(driverShareCents(41_000, 70)).toBe(28_700);
  });

  it("floors non-integer splits (money is integer cents, §19.1)", () => {
    expect(driverShareCents(101, 70)).toBe(70); // 70.7 → 70
    expect(driverShareCents(7, 70)).toBe(4); // 4.9 → 4
    expect(driverShareCents(1, 70)).toBe(0);
  });

  it("handles boundary rules", () => {
    expect(driverShareCents(20_600, 0)).toBe(0);
    expect(driverShareCents(20_600, 100)).toBe(20_600);
    expect(driverShareCents(0, 70)).toBe(0);
  });
});

describe("basisFor — §8.2 failed/cancelled fee rules", () => {
  it("COMPLETED → SHARE regardless of pickup detection", () => {
    expect(DriverEarningsService.basisFor("COMPLETED", false)).toBe("SHARE");
    expect(DriverEarningsService.basisFor("COMPLETED", true)).toBe("SHARE");
  });

  it("FAILED post-pickup → ATTEMPT_FEE; pre-pickup → NONE", () => {
    expect(DriverEarningsService.basisFor("FAILED", true)).toBe("ATTEMPT_FEE");
    expect(DriverEarningsService.basisFor("FAILED", false)).toBe("NONE");
  });

  it("CANCELLED and in-flight statuses pay nothing", () => {
    expect(DriverEarningsService.basisFor("CANCELLED", true)).toBe("NONE");
    expect(DriverEarningsService.basisFor("CANCELLED", false)).toBe("NONE");
    expect(DriverEarningsService.basisFor("IN_TRANSIT", true)).toBe("NONE");
  });
});
