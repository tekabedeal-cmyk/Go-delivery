/**
 * §21 live-tracking view-model: turns server delivery state + connectivity
 * into what the screen renders. The client NEVER decides status — status is
 * whatever the server returned; this module only derives presentation and
 * allowed actions from it (§7.2 CAN/CANNOT table).
 */
import { type Delivery, type DeliveryEvent } from "../api/client";
import { isNetworkError } from "../api/client";
import { type DeliveryStatus } from "@go-foodie/shared";

// ---------------------------------------------------------------------------
// §21 statuses presented to the customer — the server's 12 states, plus
// UNKNOWN for any value we don't recognize yet (forward compatibility).
// ---------------------------------------------------------------------------

export type TrackingStatus = DeliveryStatus | "UNKNOWN";

/** Friendly customer copy (§24 B14: ARRIVED_AT_* keep internal status server-side). */
export const TRACKING_LABELS: Record<TrackingStatus, string> = {
  REQUESTED: "Requesting",
  CONFIRMED: "Searching for a driver…",
  DRIVER_ASSIGNED: "Driver assigned",
  DRIVER_EN_ROUTE: "Driver is on the way to pickup",
  ARRIVED_AT_PICKUP: "Driver has arrived at pickup",
  PICKED_UP: "Picked up",
  IN_TRANSIT: "On the way to the drop-off",
  ARRIVED_AT_DROPOFF: "Driver has arrived at the drop-off",
  DELIVERED: "Delivered",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  FAILED: "Failed",
  UNKNOWN: "Updating…",
};

export interface TrackingViewModel {
  /** Displayed chip/status — unmodified server status, mapped to copy. */
  status: TrackingStatus;
  label: string;
  /** §10.1/B12 overlay — independent of status, never replaces it. */
  problem: boolean;
  problemLabel: string | null;
  /**
   * §21 class 1: the screen has NEVER successfully loaded AND refresh is
   * failing → blocking error with retry. Data from an earlier successful
   * load shows an offline banner instead (blocked stays false).
   */
  blocked: boolean;
  banner: string | null;
  /** §21 class 2: a mutating fetch failed at transport level → queue it. */
  shouldQueueRetry: boolean;
  lastUpdated: string | null;
  events: DeliveryEvent[];
  /** §7.2 CAN/CANNOT table → buttons active right now. */
  canCancel: boolean;
  canConfirmReceipt: boolean;
}

/** Receipt confirmation applies only at DELIVERED (§7.1.17, §7.2 row 9). */
export function receiptConfirmationStatus(delivery: Delivery): boolean {
  return delivery.status === "DELIVERED";
}

/**
 * §7.2: cancel (reason required) only PRE-pickup — REQUESTED, CONFIRMED,
 * DRIVER_ASSIGNED, DRIVER_EN_ROUTE, ARRIVED_AT_PICKUP. Post-pickup
 * cancellation is not permitted (§6), so PICKED_UP+ can never cancel.
 */
export function canCancel(delivery: Delivery): boolean {
  return (
    delivery.status === "REQUESTED" ||
    delivery.status === "CONFIRMED" ||
    delivery.status === "DRIVER_ASSIGNED" ||
    delivery.status === "DRIVER_EN_ROUTE" ||
    delivery.status === "ARRIVED_AT_PICKUP"
  );
}

export function mapStatus(status: string): TrackingStatus {
  return (Object.keys(TRACKING_LABELS) as TrackingStatus[]).includes(status as TrackingStatus)
    ? (status as TrackingStatus)
    : "UNKNOWN";
}

export interface BuildInput {
  delivery: Delivery | null;
  events: DeliveryEvent[];
  /** Most recent polling attempt outcome (null = last attempt succeeded). */
  lastFetchError: unknown;
  /** True when this screen has completed ≥1 successful load this session. */
  hasLoaded: boolean;
  lastUpdated: string | null;
}

export function buildTrackingViewModel(input: BuildInput): TrackingViewModel {
  const { delivery, events, lastFetchError, hasLoaded, lastUpdated } = input;
  const failed = lastFetchError !== null && lastFetchError !== undefined;
  const offline = failed && isNetworkError(lastFetchError);

  // Blocked only when we have nothing to show: never loaded AND failing.
  const blocked = delivery === null && !hasLoaded;
  const banner = !failed
    ? null
    : offline
      ? "You're offline — showing your last view. It refreshes when connected."
      : "Couldn't refresh — showing your last view.";

  const status: TrackingStatus = delivery ? mapStatus(delivery.status) : "UNKNOWN";
  // §24 B12: incident-locked deliveries show the TRUE status + support banner.
  const problem = delivery?.problemFlag ?? false;

  return {
    status,
    label: TRACKING_LABELS[status],
    problem,
    problemLabel: problem ? "Support is handling this delivery" : null,
    blocked,
    banner,
    shouldQueueRetry: offline,
    lastUpdated: hasLoaded ? lastUpdated : null,
    events: delivery ? events : [],
    canCancel: delivery ? canCancel(delivery) && !failed : false,
    canConfirmReceipt: delivery ? receiptConfirmationStatus(delivery) && !failed : false,
  };
}

// ---------------------------------------------------------------------------
// Polling
// ---------------------------------------------------------------------------

export const POLL_INTERVAL_MS = 10_000;
export const BACKOFF_MS = [10_000, 30_000, 60_000] as const;
export const TERMINAL_STATUSES = new Set<DeliveryStatus>(["COMPLETED", "CANCELLED", "FAILED"]);

export function nextPollDelay(turn: number): number {
  return BACKOFF_MS[Math.min(Math.max(turn, 0), BACKOFF_MS.length - 1)] ?? 60_000;
}

export function shouldContinuePolling(delivery: Delivery | null, turn: number): boolean {
  if (delivery && TERMINAL_STATUSES.has(delivery.status)) return false;
  // Cap escalation: after many consecutive failures keep trying at max backoff.
  return turn < 100;
}
