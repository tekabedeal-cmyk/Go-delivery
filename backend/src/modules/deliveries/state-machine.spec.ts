import { describe, expect, it } from "vitest";

import { DeliveryStatus } from "@prisma/client";

import {
  ALL_STATUSES,
  DeliverySnapshot,
  evaluateTransition,
  TransitionRequest,
} from "./state-machine";

const OWNER = "cust-1";
const DRIVER = "drv-1";

function snap(over: Partial<DeliverySnapshot> = {}): DeliverySnapshot {
  return {
    status: "REQUESTED",
    customerId: OWNER,
    assignedDriverId: DRIVER,
    problemFlag: false,
    finalPrice: 20_600,
    ...over,
  };
}

const driverReq = (to: DeliveryStatus, extra: Partial<TransitionRequest> = {}): TransitionRequest => ({
  to,
  actorRole: "DRIVER",
  actorUserId: DRIVER,
  ...extra,
});

const adminReq = (to: DeliveryStatus, reason = "ops"): TransitionRequest => ({
  to,
  actorRole: "ADMIN",
  actorUserId: "admin-1",
  reason,
});

/** Every valid row of §10.2 with its required actor/preconditions. */
const VALID_ROWS: Array<{
  from: DeliveryStatus;
  to: DeliveryStatus;
  req: TransitionRequest;
  note: string;
}> = [
  { from: "REQUESTED", to: "CONFIRMED", req: { to: "CONFIRMED", actorRole: "SYSTEM" }, note: "quote accept (server)" },
  { from: "CONFIRMED", to: "DRIVER_ASSIGNED", req: driverReq("DRIVER_ASSIGNED"), note: "driver accepts offer" },
  { from: "CONFIRMED", to: "DRIVER_ASSIGNED", req: adminReq("DRIVER_ASSIGNED"), note: "admin commits assignment" },
  { from: "DRIVER_ASSIGNED", to: "DRIVER_EN_ROUTE", req: driverReq("DRIVER_EN_ROUTE"), note: "head to pickup" },
  { from: "DRIVER_EN_ROUTE", to: "ARRIVED_AT_PICKUP", req: driverReq("ARRIVED_AT_PICKUP"), note: "arrive pickup" },
  { from: "ARRIVED_AT_PICKUP", to: "PICKED_UP", req: driverReq("PICKED_UP"), note: "confirm pickup" },
  { from: "PICKED_UP", to: "IN_TRANSIT", req: driverReq("IN_TRANSIT"), note: "start transit" },
  { from: "IN_TRANSIT", to: "ARRIVED_AT_DROPOFF", req: driverReq("ARRIVED_AT_DROPOFF"), note: "arrive dropoff" },
  {
    from: "ARRIVED_AT_DROPOFF",
    to: "DELIVERED",
    req: driverReq("DELIVERED", { proofPhotoUrl: "s3://proof/1.jpg" }),
    note: "deliver with proof photo (MUST §5.1)",
  },
  { from: "DELIVERED", to: "COMPLETED", req: { to: "COMPLETED", actorRole: "CUSTOMER", actorUserId: OWNER }, note: "owner confirms receipt" },
  { from: "DELIVERED", to: "COMPLETED", req: { to: "COMPLETED", actorRole: "SYSTEM" }, note: "24h auto-complete (A6)" },
  ...(["REQUESTED", "CONFIRMED", "DRIVER_ASSIGNED", "DRIVER_EN_ROUTE", "ARRIVED_AT_PICKUP"] as DeliveryStatus[]).map(
    (from) => ({ from, to: "CANCELLED" as DeliveryStatus, req: { to: "CANCELLED" as DeliveryStatus, actorRole: "CUSTOMER" as const, actorUserId: OWNER, reason: "changed my mind" }, note: `owner cancels pre-pickup from ${from}` }),
  ),
  ...(["DRIVER_ASSIGNED", "DRIVER_EN_ROUTE", "ARRIVED_AT_PICKUP"] as DeliveryStatus[]).map(
    (from) => ({ from, to: "CONFIRMED" as DeliveryStatus, req: adminReq("CONFIRMED", "driver unavailable"), note: `admin reassigns from ${from}` }),
  ),
  ...ALL_STATUSES.filter((s) => !["COMPLETED", "CANCELLED", "FAILED"].includes(s)).map(
    (from) => ({ from, to: "FAILED" as DeliveryStatus, req: adminReq("FAILED", "customer unreachable at dropoff"), note: `admin fails from ${from}` }),
  ),
];

const VALID_PAIRS: Array<[DeliveryStatus, DeliveryStatus]> = VALID_ROWS.map((r) => [r.from, r.to]);

describe("§10.2 valid transition rows", () => {
  it.each(VALID_ROWS.map((r) => [`${r.from} → ${r.to} (${r.note})`, r] as const))(
    "%s",
    (_name, row) => {
      const result = evaluateTransition(row.req, snap({ status: row.from }));
      expect(result.ok, JSON.stringify(result)).toBe(true);
      if (result.ok) {
        expect(result.event.fromStatus).toBe(row.from);
        expect(result.event.toStatus).toBe(row.to);
        expect(result.event.type).toBeTruthy();
      }
    },
  );
});

describe("matrix sweep: only whitelisted pairs are accepted", () => {
  it("rejects every non-§10.2 pair with 409 for an admin actor", () => {
    const failures: string[] = [];
    for (const from of ALL_STATUSES) {
      for (const to of ALL_STATUSES) {
        if (from === to) continue;
        if (VALID_PAIRS.some(([f, t]) => f === from && t === to)) continue;
        const result = evaluateTransition(adminReq(to), snap({ status: from }));
        if (result.ok || result.http !== 409) {
          failures.push(`${from} → ${to}: ${result.ok ? "accepted" : `http ${result.http}`}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("rejects every same-status no-op with 409", () => {
    for (const status of ALL_STATUSES) {
      const result = evaluateTransition(adminReq(status), snap({ status }));
      expect(result.ok, status).toBe(false);
      if (!result.ok) expect(result.http).toBe(409);
    }
  });
});

describe("§10.3 explicitly rejected transitions", () => {
  it("terminal states are immutable (409 TERMINAL)", () => {
    for (const status of ["COMPLETED", "CANCELLED", "FAILED"] as DeliveryStatus[]) {
      for (const to of ALL_STATUSES) {
        const result = evaluateTransition(adminReq(to), snap({ status }));
        expect(result.ok, `${status} → ${to}`).toBe(false);
        if (!result.ok) {
          expect(result.http).toBe(409);
          expect(result.code).toBe("TERMINAL");
        }
      }
    }
  });

  it("cannot skip the assignment (CONFIRMED → DRIVER_EN_ROUTE)", () => {
    const result = evaluateTransition(driverReq("DRIVER_EN_ROUTE"), snap({ status: "CONFIRMED" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.http).toBe(409);
  });

  it("no backward step in the chain (PICKED_UP → ARRIVED_AT_PICKUP)", () => {
    const result = evaluateTransition(driverReq("ARRIVED_AT_PICKUP"), snap({ status: "PICKED_UP" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("INVALID_TRANSITION");
  });

  it("post-pickup cancel is prohibited even for the owner", () => {
    const result = evaluateTransition(
      { to: "CANCELLED", actorRole: "CUSTOMER", actorUserId: OWNER, reason: "too late" },
      snap({ status: "IN_TRANSIT" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.http).toBe(409);
  });

  it("DELIVERED → CANCELLED is rejected (§10.3)", () => {
    const result = evaluateTransition(adminReq("CANCELLED"), snap({ status: "DELIVERED" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("INVALID_TRANSITION"); // cancel block fires before terminal? DELIVERED is active → PRE_PICKUP check rejects
  });

  it("non-assigned driver gets 403 on any driver action", () => {
    const result = evaluateTransition(
      driverReq("PICKED_UP"),
      snap({ status: "ARRIVED_AT_PICKUP", assignedDriverId: "someone-else" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.http).toBe(403);
      expect(result.code).toBe("DRIVER_NOT_ASSIGNED");
    }
  });

  it("drivers cannot cancel deliveries (§20 case 5)", () => {
    const result = evaluateTransition(driverReq("CANCELLED", { reason: "wont work" }), snap({ status: "DRIVER_ASSIGNED" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.http).toBe(403);
  });

  it("owner cannot cancel someone else's delivery", () => {
    const result = evaluateTransition(
      { to: "CANCELLED", actorRole: "CUSTOMER", actorUserId: "intruder", reason: "nope" },
      snap({ status: "CONFIRMED" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.http).toBe(403);
  });

  it("proof photo required for DELIVERED (MUST §5.1)", () => {
    const result = evaluateTransition(driverReq("DELIVERED"), snap({ status: "ARRIVED_AT_DROPOFF" }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.http).toBe(409);
      expect(result.code).toBe("PROOF_REQUIRED");
    }
  });

  it("reason required for cancellation (§6)", () => {
    const result = evaluateTransition(
      { to: "CANCELLED", actorRole: "CUSTOMER", actorUserId: OWNER },
      snap({ status: "CONFIRMED" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("REASON_REQUIRED");
  });

  it("reason required for admin failure (§10.2 resolution note)", () => {
    const result = evaluateTransition(
      { to: "FAILED", actorRole: "ADMIN", actorUserId: "admin-1" },
      snap({ status: "PICKED_UP" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("REASON_REQUIRED");
  });
});

describe("PROBLEM overlay (§10.1/B12 — never a status)", () => {
  it("locks transitions while the incident is open (409 PROBLEM_LOCK)", () => {
    const result = evaluateTransition(
      driverReq("ARRIVED_AT_DROPOFF"),
      snap({ status: "IN_TRANSIT", problemFlag: true }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("PROBLEM_LOCK");
  });

  it("admin resume clears the overlay without changing status (§9.1.15)", () => {
    const result = evaluateTransition(
      { to: "IN_TRANSIT", actorRole: "ADMIN", actorUserId: "admin-1", incidentOutcome: "resume" },
      snap({ status: "IN_TRANSIT", problemFlag: true }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.patch).toEqual({ problemFlag: false });
      expect(result.event.type).toBe("PROBLEM_RESOLVED");
      expect(result.event.toStatus).toBe("IN_TRANSIT");
    }
  });

  it("non-admin cannot resolve an incident (403)", () => {
    const result = evaluateTransition(
      { to: "IN_TRANSIT", actorRole: "DRIVER", actorUserId: DRIVER, incidentOutcome: "resume" },
      snap({ status: "IN_TRANSIT", problemFlag: true }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.http).toBe(403);
  });

  it("resume is rejected when no incident is open (409)", () => {
    const result = evaluateTransition(
      { to: "IN_TRANSIT", actorRole: "ADMIN", actorUserId: "admin-1", incidentOutcome: "resume" },
      snap({ status: "IN_TRANSIT", problemFlag: false }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("NO_OPEN_INCIDENT");
  });

  it("admin can resolve a post-pickup incident into FAILED and clears the lock", () => {
    const result = evaluateTransition(
      { to: "FAILED", actorRole: "ADMIN", actorUserId: "admin-1", reason: "item damaged", incidentOutcome: "fail" },
      snap({ status: "IN_TRANSIT", problemFlag: true }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.patch).toEqual({ problemFlag: false });
  });

  it("admin incident cancellation clears the lock as well", () => {
    const result = evaluateTransition(
      { to: "CANCELLED", actorRole: "ADMIN", actorUserId: "admin-1", reason: "cannot complete", incidentOutcome: "cancel" },
      snap({ status: "CONFIRMED", problemFlag: true }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.patch).toMatchObject({ problemFlag: false });
  });
});

describe("§10.2 audit metadata (§22 assertions)", () => {
  it("DELIVERED event carries codAmount = finalPrice (§12.4, no payment table)", () => {
    const result = evaluateTransition(
      driverReq("DELIVERED", { proofPhotoUrl: "s3://proof/x.jpg" }),
      snap({ status: "ARRIVED_AT_DROPOFF", finalPrice: 12_000 }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.event.metadata).toMatchObject({
        codAmount: 12_000,
        currency: "ETB",
        proofPhotoUrl: "s3://proof/x.jpg",
      });
      expect(result.patch).toHaveProperty("deliveredAt");
    }
  });

  it("COMPLETED carries confirmSource (customer | auto-24h | admin)", () => {
    const sources: Array<[TransitionRequest, string]> = [
      [{ to: "COMPLETED", actorRole: "CUSTOMER", actorUserId: OWNER }, "customer"],
      [{ to: "COMPLETED", actorRole: "SYSTEM" }, "auto-24h"],
      [{ to: "COMPLETED", actorRole: "ADMIN", actorUserId: "admin-1" }, "admin"],
    ];
    for (const [req, expected] of sources) {
      const result = evaluateTransition(req, snap({ status: "DELIVERED" }));
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.event.metadata.confirmSource).toBe(expected);
    }
  });

  it("SYSTEM cannot act outside quote-confirm and auto-complete (403)", () => {
    const result = evaluateTransition({ to: "DRIVER_ASSIGNED", actorRole: "SYSTEM" }, snap({ status: "CONFIRMED" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.http).toBe(403);
  });
});
