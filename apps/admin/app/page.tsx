"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { loadSession, roleOf } from "@/lib/session";

/**
 * Route gate (§9.0): no session, or a non-ADMIN token, goes to /login. The
 * API re-checks the role on every request — this only avoids landing an
 * ops screen that could only ever answer 403.
 */
export default function Home() {
  const router = useRouter();

  useEffect(() => {
    const session = loadSession();
    if (session && roleOf(session.accessToken) === "ADMIN") {
      router.replace("/deliveries");
    } else {
      router.replace("/login");
    }
  }, [router]);

  return (
    <div className="centered">
      <p className="muted">Loading Go Foodie Operations…</p>
    </div>
  );
}
