/**
 * Job screen view-model (MVP-SPEC §8.3 one-next-action-per-phase, §8.1.6–8.1.12).
 *
 * Pure functions — the screen renders what this maps, never rules of its own:
 * "the driver UI cannot reach a state the state machine doesn't define"
 * (§8.3) and the server remains the only status writer (§10).
 */

import type { DeliveryStatus } from "@go-foodie/shared";

import type { DriverPhase, GeoPoint } from "../api/client";

export type JobActionKind =
  /** Hand off to Maps/Waze, then book the server transition (§8.1.7/§8.1.10). */
  | "navigate"
  /** A single large confirm button drives a state-machine transition. */
  | "confirm"
  /** Job done on the driver's side — back to Home (§8.3). */
  | "done"
  /** Cancelled/failed delivery — nothing to do but leave. */
  | "ended"
  /** Problem/incident lock: wait for support (§8.1.13). No action. */
  | "locked"
  /** No action exists for this status in the driver's world. */
  | "none";

export interface JobAction {
  kind: JobActionKind;
  /** Dominant CTA label (§8.0: exactly one amber action per screen). */
  label: string;
  /** Server action tapped on the CTA; null unless navigate/confirm. */
  phase: DriverPhase | null;
  /** Which endpoint the Maps handoff targets (null for non-navigation). */
  opensMaps: "pickup" | "dropoff" | null;
  /** /deliver carries the mandatory proof photo (MUST §5.1). */
  requiresProofPhoto: boolean;
  /** Phase title rendered under the delivery code. */
  title: string;
  /** Which endpoint card is the focus in this phase. */
  focus: "pickup" | "dropoff" | "none";
  /** Why no action is offered (locked/ended/none). */
  reason?: string;
}

/** §8.3 table — the ONE dominant action per phase, in spec order. */
const ACTIONS: Partial<
  Record<
    DeliveryStatus,
    Pick<JobAction, "kind" | "label" | "phase" | "opensMaps" | "requiresProofPhoto" | "title" | "focus">
  >
> = {
  DRIVER_ASSIGNED: {
    kind: "navigate",
    label: "Navigate to pickup",
    phase: "en-route",
    opensMaps: "pickup",
    requiresProofPhoto: false,
    title: "Head to the pickup point",
    focus: "pickup",
  },
  DRIVER_EN_ROUTE: {
    kind: "confirm",
    label: "I've arrived",
    phase: "arrived",
    opensMaps: null,
    requiresProofPhoto: false,
    title: "On the way to the pickup",
    focus: "pickup",
  },
  ARRIVED_AT_PICKUP: {
    kind: "confirm",
    label: "Confirm pickup",
    phase: "pickup",
    opensMaps: null,
    requiresProofPhoto: false,
    title: "At the pickup point",
    focus: "pickup",
  },
  PICKED_UP: {
    kind: "navigate",
    label: "Navigate to drop-off",
    phase: "in-transit",
    opensMaps: "dropoff",
    requiresProofPhoto: false,
    title: "Item picked up",
    focus: "dropoff",
  },
  IN_TRANSIT: {
    kind: "confirm",
    label: "Arrived at drop-off",
    phase: "arrived-dropoff",
    opensMaps: null,
    requiresProofPhoto: false,
    title: "In transit to the drop-off",
    focus: "dropoff",
  },
  ARRIVED_AT_DROPOFF: {
    kind: "confirm",
    label: "Confirm delivery",
    phase: "deliver",
    opensMaps: null,
    requiresProofPhoto: true,
    title: "At the drop-off",
    focus: "dropoff",
  },
};

/** Statuses where the driver is holding (or finishing) a job (§8.1.4 B8). */
export const DRIVER_ACTIVE_STATUSES: readonly DeliveryStatus[] = [
  "DRIVER_ASSIGNED",
  "DRIVER_EN_ROUTE",
  "ARRIVED_AT_PICKUP",
  "PICKED_UP",
  "IN_TRANSIT",
  "ARRIVED_AT_DROPOFF",
  "DELIVERED",
] as const;

/** True while this delivery pins the driver's availability (one active job, B8). */
export function isDriverActiveJob(status: DeliveryStatus): boolean {
  return DRIVER_ACTIVE_STATUSES.includes(status);
}

/**
 * Maps a server delivery to the single action its phase allows.
 * `problemFlag` (overlay, §10.1/B12) locks the job first — while an incident
 * is open no driver transition is legal (§10.3), so the screen gets "locked"
 * with the calm §8.1.13 wording and no CTA.
 */
export function jobView(delivery: {
  status: DeliveryStatus;
  problemFlag: boolean;
}): JobAction {
  if (delivery.problemFlag) {
    return {
      kind: "locked",
      label: "",
      phase: null,
      opensMaps: null,
      requiresProofPhoto: false,
      title: "Support is handling this delivery",
      focus: "pickup",
      reason: "An open incident pauses every driver action until a support agent resolves it (§8.1.13).",
    };
  }

  const action = ACTIONS[delivery.status];
  if (action) return { ...action };

  switch (delivery.status) {
    case "DELIVERED":
      return {
        kind: "done",
        label: "Done — back to home",
        phase: null,
        opensMaps: null,
        requiresProofPhoto: false,
        title: "Delivered — waiting for the customer to confirm",
        focus: "dropoff",
        reason: "The customer's receipt confirmation completes the delivery (§7.1.17).",
      };
    case "COMPLETED":
      return {
        kind: "done",
        label: "Done — back to home",
        phase: null,
        opensMaps: null,
        requiresProofPhoto: false,
        title: "Delivery completed",
        focus: "none",
      };
    case "CANCELLED":
      return {
        kind: "ended",
        label: "Back to home",
        phase: null,
        opensMaps: null,
        requiresProofPhoto: false,
        title: "Delivery cancelled",
        focus: "none",
        reason: "The job ended before pickup — nothing else to do (§20).",
      };
    case "FAILED":
      return {
        kind: "ended",
        label: "Back to home",
        phase: null,
        opensMaps: null,
        requiresProofPhoto: false,
        title: "Delivery closed",
        focus: "none",
        reason: "Support resolved this delivery (§9.1.15).",
      };
    case "CONFIRMED":
    case "REQUESTED":
      return {
        kind: "none",
        label: "",
        phase: null,
        opensMaps: null,
        requiresProofPhoto: false,
        title: "Not assigned yet",
        focus: "none",
        reason: "This delivery is still in the assignment queue (§11.1).",
      };
    default:
      return {
        kind: "none",
        label: "",
        phase: null,
        opensMaps: null,
        requiresProofPhoto: false,
        title: delivery.status,
        focus: "none",
        reason: "Unknown status — the server owns every transition (§10).",
      };
  }
}

/** Friendly timeline text for the events shown on the job screen (§8.1.6). */
export function eventLabel(type: string): string {
  switch (type) {
    case "DELIVERY_CONFIRMED":
      return "Customer placed the order";
    case "DRIVER_ASSIGNED":
      return "Job accepted";
    case "DRIVER_EN_ROUTE":
      return "Heading to pickup";
    case "ARRIVED_AT_PICKUP":
      return "Arrived at pickup";
    case "PICKED_UP":
      return "Item picked up";
    case "IN_TRANSIT":
      return "On the way to the drop-off";
    case "ARRIVED_AT_DROPOFF":
      return "Arrived at drop-off";
    case "DELIVERED":
      return "Delivered";
    case "DELIVERY_COMPLETED":
      return "Customer confirmed receipt";
    case "DELIVERY_CANCELLED":
      return "Delivery cancelled";
    case "DELIVERY_FAILED":
      return "Delivery closed by support";
    case "DRIVER_REASSIGNED":
      return "Job reassigned";
    default:
      return type
        .toLowerCase()
        .split("_")
        .map((word) => (word ? word[0]!.toUpperCase() + word.slice(1) : word))
        .join(" ");
  }
}

/** Google Maps/Waze handoff target for a phase card (§8.1.7 — no in-app nav). */
export function mapsDestination(
  which: "pickup" | "dropoff",
  endpoints: { pickup: { point: GeoPoint }; dropoff: { point: GeoPoint } },
): GeoPoint {
  return which === "pickup" ? endpoints.pickup.point : endpoints.dropoff.point;
}

/** Turn-by-turn is delegated to the external maps app (§8.0 — never in-app). */
export function mapsDirUrl(destination: GeoPoint, travelMode: "driving" | "motorcycle" = "driving"): string {
  const { lat, lng } = destination;
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=${travelMode}`;
}
