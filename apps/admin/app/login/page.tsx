"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

import { identifyUser, track } from "@/lib/analytics";
import { adminLogin, ApiError } from "@/lib/api";
import { roleOf, saveSession } from "@/lib/session";

/**
 * §9.1.1 — admins are internal and seeded, so the dashboard signs in with
 * the email/password account (not the customer OTP flow). The token pair is
 * stored in localStorage; a non-ADMIN token is refused here even though the
 * API would 403 every call anyway.
 */
export default function LoginScreen() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const tokens = await adminLogin(email.trim(), password);
      if (roleOf(tokens.accessToken) !== "ADMIN") {
        setError("That account is not an ADMIN — ops screens are admin-only (§9.0).");
        return;
      }
      saveSession({ ...tokens, email: email.trim() });
      // Funnel start: this admin is now the PostHog person for every ops action.
      identifyUser(tokens.userId, { role: "ADMIN" });
      track("admin_signed_in");
      router.replace("/deliveries");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Could not reach the API — is it running on :3000?",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="centered">
      <form className="card loginCard" onSubmit={(e) => void onSubmit(e)}>
        <div className="loginBrand">
          Go Foodie <span>Ops</span>
        </div>
        <p className="muted small">
          Operations dashboard — zones, pricing and the incident queue (MVP-SPEC §9).
        </p>

        <div className="stack" style={{ marginTop: 18 }}>
          <label className="field">
            <span className="label">Email</span>
            <input
              className="input"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ops@gofoodie.et"
            />
          </label>

          <label className="field">
            <span className="label">Password</span>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              required
              minLength={11}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          {error ? <div className="error">{error}</div> : null}

          <button className="btn btnPrimary" type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>

          <p className="hint">
            Seeded admin accounts come from ADMIN_EMAIL / ADMIN_PASSWORD in the backend .env
            (§9.1.1). Access tokens last 15 minutes (§15.3) — sign in again after expiry.
          </p>
        </div>
      </form>
    </div>
  );
}
