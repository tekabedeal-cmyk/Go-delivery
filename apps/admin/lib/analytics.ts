/**
 * PostHog product analytics for the ops dashboard (MVP-SPEC §9, §14.1).
 *
 * Consent is explicit: nothing is initialised or sent until an admin accepts
 * the analytics prompt rendered by app/analytics-provider.tsx, and the choice
 * is remembered per browser. Events carry opaque ids only — no admin emails,
 * no customer names, phones, addresses or delivery data (§14.1 data
 * minimisation: no analytics SDKs with PII) — so funnels and retention still
 * work without shipping personal data.
 *
 * Configured from NEXT_PUBLIC_POSTHOG_KEY / NEXT_PUBLIC_POSTHOG_HOST
 * (.env.example). With no key the whole module is a silent no-op.
 *
 * Pure module (no React imports) so it is unit-testable with vitest.
 */

import posthog from "posthog-js";

export const CONSENT_STORAGE_KEY = "gofoodie.admin.analytics-consent";

export type AnalyticsConsent = "granted" | "denied" | "undecided";

/** Property values we allow — scalars only, never objects that could smuggle PII. */
export type AnalyticsProperties = Record<string, string | number | boolean | null>;

/** True once this browser has initialised the SDK for the current session. */
let initialised = false;
let pendingUserId: string | null = null;

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The stored choice, or "undecided" until the admin answers the prompt. */
export function getConsent(): AnalyticsConsent {
  const store = storage();
  if (!store) return "undecided";
  try {
    const value = store.getItem(CONSENT_STORAGE_KEY);
    return value === "granted" || value === "denied" ? value : "undecided";
  } catch {
    return "undecided";
  }
}

/** True once a PostHog project key is configured for this build. */
export function analyticsConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY);
}

/**
 * Initialises the SDK — only with consent, a configured key, and in the
 * browser. Idempotent: later calls are no-ops unless consent was revoked.
 */
export function initAnalytics(): void {
  if (typeof window === "undefined" || initialised) return;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key || getConsent() !== "granted") return;

  posthog.init(key, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com",
    // Admins are internal and named; only create person profiles we identify.
    person_profiles: "identified_only",
    // Pageviews are sent by the provider on App Router navigation instead.
    capture_pageview: false,
    capture_pageleave: true,
    // Ops screens show customer PII — never record sessions by default.
    disable_session_recording: true,
    persistence: "localStorage",
  });
  initialised = true;

  if (pendingUserId) posthog.identify(pendingUserId);
}

/** Records an event. Does nothing until consent is granted. */
export function track(event: string, properties: AnalyticsProperties = {}): void {
  initAnalytics();
  if (!initialised) return;
  posthog.capture(event, properties);
}

/** App Router navigation: `$pageview` per route, so funnels line up. */
export function capturePageview(path: string): void {
  initAnalytics();
  if (!initialised) return;
  posthog.capture("$pageview", { path, $current_url: window.location.href });
}

/**
 * Ties events to the signed-in admin. Only the opaque user id and role are
 * sent — the email stays in localStorage and never reaches PostHog.
 */
export function identifyUser(userId: string, properties: AnalyticsProperties = {}): void {
  if (!userId) return;
  pendingUserId = userId;
  initAnalytics();
  if (!initialised) return;
  posthog.identify(userId, properties);
}

/** Sign-out: forget the PostHog person so the next admin is a new identity. */
export function resetAnalytics(): void {
  pendingUserId = null;
  if (!initialised) return;
  posthog.reset();
}

/**
 * Records the consent decision and starts or stops capture immediately.
 * "denied" keeps the SDK opted out; the admin can change their mind later.
 */
export function setConsent(next: Exclude<AnalyticsConsent, "undecided">): void {
  try {
    storage()?.setItem(CONSENT_STORAGE_KEY, next);
  } catch {
    // Private-mode storage failures must never break the dashboard.
  }

  if (next === "granted") {
    if (initialised) posthog.opt_in_capturing();
    else initAnalytics();
    return;
  }

  pendingUserId = null;
  if (!initialised) return;
  posthog.opt_out_capturing();
  posthog.reset();
}
