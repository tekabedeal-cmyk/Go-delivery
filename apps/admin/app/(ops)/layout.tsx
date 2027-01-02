"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { identifyUser, resetAnalytics, track } from "@/lib/analytics";
import { clearSession, loadSession, roleOf } from "@/lib/session";
import type { Session } from "@/lib/session";

const NAV = [
  { href: "/payments", label: "Payment reviews" },
  { href: "/orders", label: "Order flow" },
  { href: "/deliveries", label: "Deliveries" },
  { href: "/businesses", label: "Menu control" },
  { href: "/driver-approvals/upload-documents", label: "Driver documents" },
  { href: "/driver-approvals", label: "Driver approvals" },
  { href: "/zones", label: "Zones" },
  { href: "/pricing", label: "Pricing" },
  { href: "/incidents", label: "Incidents" },
];

/**
 * Ops shell (§9): one nav, a session guard, and sign-out. Every screen under
 * this layout is admin-only — the guard is UX, the API's @Roles("ADMIN") is
 * the enforcement (§9.0).
 */
export default function OpsLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = loadSession();
    if (!stored || roleOf(stored.accessToken) !== "ADMIN") {
      router.replace("/login");
      return;
    }
    setSession(stored);
    // A reload keeps the same PostHog person, so funnels survive page loads.
    identifyUser(stored.userId, { role: "ADMIN" });
    setReady(true);
  }, [router]);

  function signOut(): void {
    track("admin_signed_out");
    resetAnalytics();
    clearSession();
    router.replace("/login");
  }

  if (!ready) {
    return (
      <div className="centered">
        <p className="muted">Checking session…</p>
      </div>
    );
  }

  return (
    <div className="shell">
      <header className="topbar">
        <Link href="/deliveries" className="brand">
          <Image
            className="brandImage"
            src={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icons/gofoodie-icon-1024.png`}
            alt="Go Foodie"
            width={40}
            height={40}
            priority
          />
          <span>Go Foodie <em>Operations</em></span>
        </Link>
        <nav className="nav">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`navLink${pathname.startsWith(item.href) ? " navLinkActive" : ""}`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <span className="topbarMeta"><span className="presenceDot" />{session?.email}</span>
        <button className="btn btnQuiet btnSmall" type="button" onClick={signOut}>
          Sign out
        </button>
      </header>

      <main className="main">{children}</main>
    </div>
  );
}
