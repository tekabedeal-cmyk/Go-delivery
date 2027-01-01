import { DeliveryStatus } from "@prisma/client";

/**
 * Delivery state machine (MVP-SPEC §10) — pure, DB-free logic so the
 * §10.2 transition table and §10.3 invalid rows are directly encodable as
 * tests (§22 state-machine tests). The backend is the single writer: clients
 * invoke actions, this module validates actor + preconditions, and
 * DeliveryStateService writes status + one DeliveryEvent atomically.
 */

export type ActorRole = "CUSTOMER" | "DRIVER" | "ADMIN" | "BUSINESS" | "SYSTEM";

export const ALL_STATUSES: DeliveryStatus[] = Object.values(DeliveryStatus);

const TERMINAL: DeliveryStatus[] = ["COMPLETED", "CANCELLED", "FAILED"];

/** §10.2 cancellation row — pre-pickup states only. */
const PRE_PICKUP_CANCEL: DeliveryStatus[] = [
  "REQUESTED",
  "CONFIRMED",
  "DRIVER_ASSIGNED",
  "DRIVER_EN_ROUTE",
  "ARRIVED_AT_PICKUP",
];

/** §10.2/§10.3 reassignment window — closed at PICKED_UP. */
const REASSIGN_FROM: DeliveryStatus[] = ["DRIVER_ASSIGNED", "DRIVER_EN_ROUTE", "ARRIVED_AT_PICKUP"];

/** Non-terminal states (§10.1) — FAILED is reachable from all of them (§10.2). */
const ACTIVE: DeliveryStatus[] = ALL_STATUSES.filter((s) => !TERMINAL.includes(s));

/** The driver-owned happy path chain (§10.1 happy path). */
const DRIVER_CHAIN: Array<[DeliveryStatus, DeliveryStatus]> = [
  ["DRIVER_ASSIGNED", "DRIVER_EN_ROUTE"],
  ["DRIVER_EN_ROUTE", "ARRIVED_AT_PICKUP"],
  ["ARRIVED_AT_PICKUP", "PICKED_UP"],
  ["PICKED_UP", "IN_TRANSIT"],
  ["IN_TRANSIT", "ARRIVED_AT_DROPOFF"],
  ["ARRIVED_AT_DROPOFF", "DELIVERED"],
];

export interface DeliverySnapshot {
  status: DeliveryStatus;
  customerId: string;
  /** Driver of the ACCEPTED assignment; null while no offer is committed. */
  assignedDriverId?: string | null;
  /** PROBLEM overlay flag — never a status (§10.1, B12). */
  problemFlag: boolean;
  /** Server-side settlement input for COD (§12.4 codAmount). */
  finalPrice?: number | null;
}

export interface TransitionRequest {
  to: DeliveryStatus;
  actorRole: ActorRole;
  actorUserId?: string;
  /** Required for cancel / reassign / fail rows (§10.2 preconditions). */
  reason?: string;
  /** Required for DELIVERED (proof photo MUST, §5.1). */
  proofPhotoUrl?: string;
  /** Admin incident resolution (§9.1.15): resume clears the overlay in place. */
  incidentOutcome?: "resume" | "cancel" | "fail";
}

export interface TransitionPatch {
  deliveredAt?: Date;
  proofPhotoUrl?: string;
  cancelledAt?: Date;
  cancellationReason?: string;
  confirmedAt?: Date;
  problemFlag?: false;
}

export type TransitionResult =
  | {
      ok: true;
      event: {
        type: string;
        fromStatus: DeliveryStatus;
        toStatus: DeliveryStatus;
        /** JSON-serialisable values only — written straight to DeliveryEvent.metadataJson. */
        metadata: Record<string, string | number | null>;
      };
      /** Status fields to apply atomically with the event (single writer §10.4). */
      patch: TransitionPatch;
    }
  | { ok: false; http: 403 | 409; code: string; message: string };

function deny(http: 403 | 409, code: string, message: string): TransitionResult {
  return { ok: false, http, code, message };
}

function isDriverChain(from: DeliveryStatus, to: DeliveryStatus): boolean {
  return DRIVER_CHAIN.some(([f, t]) => f === from && t === to);
}

/**
 * Evaluates one requested transition against §10.2 (valid rows) and §10.3
 * (explicitly rejected rows). Rejections carry the HTTP status the API must
 * return: 403 = wrong actor, 409 = invalid transition / failed precondition.
 */
export function evaluateTransition(
  request: TransitionRequest,
  delivery: DeliverySnapshot,
): TransitionResult {
  const { to, actorRole, actorUserId, reason } = request;
  const from = delivery.status;

  // Incident resolution paths (§10.2 last row): admin-only, even while locked.
  if (request.incidentOutcome === "resume") {
    if (actorRole !== "ADMIN") return deny(403, "FORBIDDEN", "Only admin can resolve an incident");
    if (!delivery.problemFlag)
      return deny(409, "NO_OPEN_INCIDENT", "No open incident on this delivery");
    if (to !== from)
      return deny(409, "INVALID_TRANSITION", "Resume keeps the underlying status unchanged");
    return {
      ok: true,
      event: { type: "PROBLEM_RESOLVED", fromStatus: from, toStatus: from, metadata: { outcome: "resume" } },
      patch: { problemFlag: false },
    };
  }

  // Terminal states are immutable (§10.3).
  if (TERMINAL.includes(from))
    return deny(409, "TERMINAL", `Delivery is terminal (${from}); no further transitions`);

  // Incident lock: only an explicit resolution may proceed (§8.2, §10.3).
  if (delivery.problemFlag && !request.incidentOutcome)
    return deny(409, "PROBLEM_LOCK", "Delivery is locked by an open incident (§9.1.15)");

  if (to === from) return deny(409, "NO_OP", "Delivery already in that status");

  // --- Cancellation: pre-pickup only, owner or admin, reason required (§10.2, §6) ---
  if (to === "CANCELLED") {
    if (!PRE_PICKUP_CANCEL.includes(from))
      return deny(409, "INVALID_TRANSITION", "Cancellation is pre-pickup only (§10.3)");
    if (actorRole === "CUSTOMER" && actorUserId !== delivery.customerId)
      return deny(403, "FORBIDDEN", "Only the delivery owner may cancel");
    if (actorRole !== "CUSTOMER" && actorRole !== "ADMIN")
      return deny(403, "FORBIDDEN", "Cancellation requires customer or admin actor");
    if (!reason) return deny(409, "REASON_REQUIRED", "Cancellation requires a reason (§6)");
    return {
      ok: true,
      event: { type: "DELIVERY_CANCELLED", fromStatus: from, toStatus: to, metadata: { reason } },
      patch: {
        cancelledAt: new Date(),
        cancellationReason: reason,
        ...(request.incidentOutcome ? { problemFlag: false } : {}),
      },
    };
  }

  // --- Failure: admin incident resolution only, from any active state (§10.2) ---
  if (to === "FAILED") {
    if (!ACTIVE.includes(from))
      return deny(409, "INVALID_TRANSITION", "FAILED is only reachable from an active state");
    if (actorRole !== "ADMIN") return deny(403, "FORBIDDEN", "Only admin can fail a delivery (§10.3)");
    if (!reason) return deny(409, "REASON_REQUIRED", "Failure requires a resolution note (§10.2)");
    return {
      ok: true,
      event: { type: "DELIVERY_FAILED", fromStatus: from, toStatus: to, metadata: { reason } },
      patch: request.incidentOutcome ? { problemFlag: false } : {},
    };
  }

  // --- Reassignment back to the queue: admin + reason, pre-pickup window (§10.2) ---
  if (to === "CONFIRMED") {
    if (from === "REQUESTED") {
      // Quote accept: System on the customer's confirmation (§10.2 first row).
      if (actorRole !== "SYSTEM" && actorRole !== "ADMIN")
        return deny(403, "FORBIDDEN", "Quote confirmation is a server-side action");
      return {
        ok: true,
        event: { type: "DELIVERY_CONFIRMED", fromStatus: from, toStatus: to, metadata: {} },
        patch: { confirmedAt: new Date() },
      };
    }
    if (!REASSIGN_FROM.includes(from))
      return deny(409, "INVALID_TRANSITION", "Reassignment window closed (§10.3: pre-pickup only)");
    if (actorRole !== "ADMIN")
      return deny(403, "FORBIDDEN", "Reassignment requires an admin actor");
    if (!reason) return deny(409, "REASON_REQUIRED", "Reassignment requires a reason (§10.2)");
    return {
      ok: true,
      event: { type: "DRIVER_REASSIGNED", fromStatus: from, toStatus: to, metadata: { reason } },
      patch: {},
    };
  }

  // --- Assignment commit: driver accepts the offer, or admin commits (§10.2 edge) ---
  if (from === "CONFIRMED" && to === "DRIVER_ASSIGNED") {
    if (actorRole === "DRIVER" || actorRole === "ADMIN") {
      return {
        ok: true,
        event: {
          type: "DRIVER_ASSIGNED",
          fromStatus: from,
          toStatus: to,
          metadata: { source: actorRole === "ADMIN" ? "ADMIN" : "AUTO" },
        },
        patch: {},
      };
    }
    return deny(403, "FORBIDDEN", "Assignment requires the driver or an admin");
  }

  // --- Completion: owner confirms, 24h timer, or admin intervention (§10.2, A6) ---
  if (from === "DELIVERED" && to === "COMPLETED") {
    let confirmSource: string;
    if (actorRole === "CUSTOMER") {
      if (actorUserId !== delivery.customerId)
        return deny(403, "FORBIDDEN", "Only the delivery owner may confirm receipt");
      confirmSource = "customer";
    } else if (actorRole === "SYSTEM") {
      confirmSource = "auto-24h"; // the only autonomous transition source (§11.3)
    } else if (actorRole === "ADMIN") {
      confirmSource = "admin";
    } else {
      return deny(403, "FORBIDDEN", "Completion requires customer, timer, or admin");
    }
    return {
      ok: true,
      event: {
        type: "DELIVERY_COMPLETED",
        fromStatus: from,
        toStatus: to,
        metadata: { confirmSource },
      },
      patch: {},
    };
  }

  // --- Driver chain (§10.1 happy path): assigned driver only ---
  if (isDriverChain(from, to)) {
    if (actorRole !== "DRIVER") return deny(403, "FORBIDDEN", "Driver action requires the assigned driver");
    if (!delivery.assignedDriverId || actorUserId !== delivery.assignedDriverId)
      return deny(403, "DRIVER_NOT_ASSIGNED", "Actor is not the assigned driver (§10.3)");

    if (to === "DELIVERED") {
      if (!request.proofPhotoUrl)
        return deny(409, "PROOF_REQUIRED", "Proof photo is required to confirm delivery (MUST §5.1)");
      return {
        ok: true,
        event: {
          type: "DELIVERED",
          fromStatus: from,
          toStatus: to,
          // COD collection attestation (§12.4): amount = finalPrice, no payment table.
          metadata: {
            codAmount: delivery.finalPrice ?? null,
            currency: "ETB",
            proofPhotoUrl: request.proofPhotoUrl,
          },
        },
        patch: { deliveredAt: new Date(), proofPhotoUrl: request.proofPhotoUrl },
      };
    }

    return {
      ok: true,
      event: { type: to, fromStatus: from, toStatus: to, metadata: {} },
      patch: {},
    };
  }

  return deny(409, "INVALID_TRANSITION", `No such transition in §10.2: ${from} → ${to}`);
}
