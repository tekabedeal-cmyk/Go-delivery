/**
 * Customer-visible delivery presentation (MVP-SPEC §7.2).
 *
 * Two owner-approved rules live here so they can never drift between
 * screens (both are presentation only — the server status is the truth):
 *
 * - B14 (round 4): the internal ARRIVED_* statuses render as simple,
 *   customer-friendly labels, e.g. "Driver has arrived at pickup".
 * - B12 (round 11): while an incident locks the delivery (PROBLEM
 *   overlay), the customer sees the TRUE status plus a calm "Support is
 *   handling this delivery" banner — never a status change, never a
 *   "problem" badge. The banner clears when admin resolves (§9.1.15).
 *
 * Pure module (no react-native imports) so it is unit-testable.
 */
import { DeliveryStatus } from "@go-foodie/shared";

/**
 * §7.2 customer-friendly labels for every §10.1 status. The two arrival
 * labels are the exact B14-approved wording; the rest are the friendly
 * equivalents of the internal statuses (presentation only).
 */
export const STATUS_LABELS: Record<DeliveryStatus, string> = {
  REQUESTED: "Order received",
  CONFIRMED: "Finding a driver near you",
  DRIVER_ASSIGNED: "Driver assigned — preparing to move",
  DRIVER_EN_ROUTE: "Driver is on the way to the pickup",
  ARRIVED_AT_PICKUP: "Driver has arrived at pickup",
  PICKED_UP: "Your item has been picked up",
  IN_TRANSIT: "On the way to the drop-off",
  ARRIVED_AT_DROPOFF: "Driver has arrived at the drop-off",
  DELIVERED: "Delivered — confirm you received it",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  FAILED: "This delivery could not be completed",
};

/** §24 B12 (round 11): exact approved banner copy. */
export const INCIDENT_BANNER = "Support is handling this delivery";

export interface DeliveryPresentation {
  /** Friendly status label (B14). */
  label: string;
  /** Present only while the server sets problemFlag (B12); clears on resolution. */
  banner?: string;
}

export function presentDelivery(
  status: DeliveryStatus,
  problemFlag = false,
): DeliveryPresentation {
  const label = STATUS_LABELS[status];
  return problemFlag ? { label, banner: INCIDENT_BANNER } : { label };
}
