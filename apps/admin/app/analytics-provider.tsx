"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Suspense, useCallback, useEffect, useState } from "react";

import { analyticsConfigured, capturePageview, getConsent, setConsent } from "@/lib/analytics";
import type { AnalyticsConsent } from "@/lib/analytics";

/**
 * Analytics shell for the ops dashboard: keeps PostHog off until the admin
 * says yes (lib/analytics.ts), sends a `$pageview` on every App Router route
 * change, and shows the consent prompt while the choice is undecided.
 *
 * Mounted once in app/layout.tsx. Sign-in/sign-out identify and reset the
 * person (app/login, app/(ops)/layout.tsx); screens capture their own actions.
 */
function PageviewTracker({ consent }: { consent: AnalyticsConsent }) {
  const pathname = usePathname();

  useEffect(() => {
    // capturePageview initialises the SDK on the first consented render.
    if (consent === "granted") capturePageview(pathname);
  }, [consent, pathname]);

  return null;
}

export default function AnalyticsProvider({ children }: { children: ReactNode }) {
  const [consent, setConsentState] = useState<AnalyticsConsent>("undecided");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setConsentState(getConsent());
    setReady(true);
  }, []);

  const choose = useCallback((decision: "granted" | "denied") => {
    setConsent(decision);
    setConsentState(decision);
  }, []);

  const askConsent = ready && analyticsConfigured() && consent === "undecided";

  return (
    <>
      <Suspense fallback={null}>
        <PageviewTracker consent={consent} />
      </Suspense>
      {children}
      {askConsent ? (
        <aside
          className="card"
          aria-label="Analytics consent"
          style={{
            position: "fixed",
            right: 16,
            bottom: 16,
            zIndex: 40,
            maxWidth: "min(440px, calc(100vw - 32px))",
            boxShadow: "0 8px 28px rgba(0, 0, 0, 0.18)",
          }}
        >
          <strong className="small">Product analytics</strong>
          <p className="small muted" style={{ margin: "6px 0 12px" }}>
            Help us improve the ops dashboard: usage events (page views and ops actions) go to
            PostHog, tied to your admin account id and role. No names, emails, phone numbers or
            delivery data are sent.
          </p>
          <div className="row">
            <button
              className="btn btnPrimary btnSmall"
              type="button"
              onClick={() => choose("granted")}
            >
              Allow analytics
            </button>
            <button
              className="btn btnQuiet btnSmall"
              type="button"
              onClick={() => choose("denied")}
            >
              No thanks
            </button>
          </div>
        </aside>
      ) : null}
    </>
  );
}
