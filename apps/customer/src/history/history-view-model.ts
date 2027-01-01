/**
 * §7 screen 18 — Delivery History presentation.
 *
 * Pure module (no react-native imports) so the screen stays declarative and
 * every rule below is unit-tested: status filtering (§18.5 `status?`), the
 * optional code search, active deliveries pinned on top, and the row copy
 * (friendly B14 labels + the B12 support banner, never a "problem" badge).
 */
import type { DeliveryStatus } from "@go-foodie/shared";

import type { Delivery } from "../api/client";
import { presentDelivery, STATUS_LABELS } from "../presentation/status";

/** §10.1 terminal states — everything else is still in progress. */
export const TERMINAL_STATUSES: readonly DeliveryStatus[] = [
  "COMPLETED",
  "CANCELLED",
  "FAILED",
];

export type HistoryFilterKey = "all" | "active" | "completed" | "cancelled" | "failed";

export interface HistoryFilter {
  key: HistoryFilterKey;
  label: string;
  /** Exact status sent to GET /deliveries when the server filters (§18.5). */
  status?: DeliveryStatus;
}

/**
 * Filter chips. Terminal statuses map 1:1 onto the server's single-status
 * filter; "active" is the complement of the terminal set, so the screen
 * scans pages client-side instead of inventing a multi-status query the API
 * does not have.
 */
export const HISTORY_FILTERS: readonly HistoryFilter[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "completed", label: "Completed", status: "COMPLETED" },
  { key: "cancelled", label: "Cancelled", status: "CANCELLED" },
  { key: "failed", label: "Failed", status: "FAILED" },
];

export interface HistoryRow {
  id: string;
  code: string;
  status: DeliveryStatus;
  /** Friendly label (B14 arrival wording included). */
  statusLabel: string;
  /** Present only while the server sets problemFlag (B12). */
  banner?: string;
  from: string;
  to: string;
  item: string;
  /** Raw placement timestamp — sorts the groups newest-first. */
  placedAt: string;
  dateLabel: string;
  priceLabel: string;
  active: boolean;
}

export function isActive(delivery: Delivery): boolean {
  return !TERMINAL_STATUSES.includes(delivery.status);
}

export function filterFor(key: HistoryFilterKey): HistoryFilter {
  return HISTORY_FILTERS.find((f) => f.key === key) ?? HISTORY_FILTERS[0]!;
}

export function matchesFilter(delivery: Delivery, filter: HistoryFilter): boolean {
  if (filter.key === "all") return true;
  if (filter.key === "active") return isActive(delivery);
  return delivery.status === filter.status;
}

/** §7 screen 18 "search by code" — also matches the item description. */
export function matchesSearch(delivery: Delivery, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    delivery.code.toLowerCase().includes(q) ||
    delivery.itemDescription.toLowerCase().includes(q)
  );
}

function dateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function priceLabel(cents: number): string {
  return `${(cents / 100).toFixed(2)} ETB`;
}

function toRow(delivery: Delivery): HistoryRow {
  const presentation = presentDelivery(delivery.status, delivery.problemFlag);
  return {
    id: delivery.id,
    code: delivery.code,
    status: delivery.status,
    statusLabel: presentation.label,
    banner: presentation.banner,
    from: delivery.pickup.address,
    to: delivery.dropoff.address,
    item: delivery.itemDescription,
    placedAt: delivery.placedAt,
    dateLabel: dateLabel(delivery.placedAt),
    priceLabel: priceLabel(delivery.finalPrice),
    active: isActive(delivery),
  };
}

/**
 * Filter → search → pin active on top (§7 screen 18), preserving the
 * server's newest-first order inside each group.
 */
export function buildHistoryRows(
  deliveries: readonly Delivery[],
  filter: HistoryFilter,
  query = "",
): HistoryRow[] {
  const rows = deliveries
    .filter((d) => matchesFilter(d, filter) && matchesSearch(d, query))
    .map(toRow);
  const newestFirst = (a: HistoryRow, b: HistoryRow): number =>
    Date.parse(b.placedAt) - Date.parse(a.placedAt);
  const active = rows.filter((r) => r.active).sort(newestFirst);
  const done = rows.filter((r) => !r.active).sort(newestFirst);
  return [...active, ...done];
}

/** §7 screen 18 empty state: first run vs "nothing matches this filter". */
export function emptyCopy(hasDeliveries: boolean, filter: HistoryFilter): {
  title: string;
  detail: string;
} {
  if (!hasDeliveries) {
    return {
      title: "No deliveries yet",
      detail: "Your completed and cancelled deliveries will appear here.",
    };
  }
  if (filter.key === "all") {
    return { title: "No deliveries yet", detail: "Start one to see it here." };
  }
  if (filter.key === "active") {
    return {
      title: "No active deliveries",
      detail: "Nothing is in progress right now — start a new delivery any time.",
    };
  }
  const label = filter.status ? STATUS_LABELS[filter.status] : "";
  return {
    title: `No ${filter.label.toLowerCase()} deliveries`,
    detail: `Nothing is showing as "${label}" right now.`,
  };
}
