/**
 * Offer sheet view-model (MVP-SPEC §8.1.5, §11.1).
 *
 * The countdown is entirely server-driven: the offer row carries `expiresAt`
 * from the assignment settings (seed 60s, §11.1) and the client only counts
 * down what the server said — "the client never hard-codes it" (§8.1.5).
 */

import type { Offer } from "../api/client";

export interface OfferCountdown {
  /** Whole seconds left until the server expires the offer; null when the
   *  server sent no expiry (then the client shows no timer and just polls). */
  secondsLeft: number | null;
  /** Server expiry passed — treat the offer as gone (§8.2 "auto-expire"). */
  expired: boolean;
}

/** Seconds remaining between `nowMs` and the server's `expiresAt`. */
export function offerCountdown(expiresAt: string | null, nowMs: number): OfferCountdown {
  if (!expiresAt) return { secondsLeft: null, expired: false };
  const endsAt = Date.parse(expiresAt);
  if (Number.isNaN(endsAt)) return { secondsLeft: null, expired: false };
  const remaining = endsAt - nowMs;
  if (remaining <= 0) return { secondsLeft: 0, expired: true };
  return { secondsLeft: Math.ceil(remaining / 1000), expired: false };
}

/**
 * The server offers exclusively to one ranked driver at a time (§11.1), so
 * the sheet shows the first open row and any later rows simply replace it.
 */
export function primaryOffer(offers: Offer[]): Offer | null {
  return offers.length > 0 ? offers[0]! : null;
}

/** Human distance from the server's Haversine value (ordering only, §11.1). */
export function formatDistance(distanceKm: number | null): string {
  if (distanceKm === null) return "Distance unknown";
  if (distanceKm < 1) return `${Math.round(distanceKm * 1000)} m`;
  return `${distanceKm.toFixed(1)} km`;
}

/** Fee in ETB from integer cents (§12.1 — server-owned, never computed here). */
export function formatFee(amountCents: number): string {
  return `${(amountCents / 100).toFixed(2)} ETB`;
}