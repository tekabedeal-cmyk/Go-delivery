"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

import { identifyUser, track } from "@/lib/analytics";
import { adminPinLogin, ApiError } from "@/lib/api";
import { roleOf, saveSession } from "@/lib/session";

/**
 * Dashboard access uses the server-configured master PIN and stores only the
 * normal short-lived admin session returned by the API.
 */
export default function LoginScreen() {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const tokens = await adminPinLogin(pin);
      if (roleOf(tokens.accessToken) !== "ADMIN") {
        setError("That account is not an ADMIN — ops screens are admin-only (§9.0).");
        return;
      }
      saveSession({ ...tokens, email: "PIN access" });
      // Funnel start: this admin is now the PostHog person for every ops action.
      identifyUser(tokens.userId, { role: "ADMIN" });
      track("admin_signed_in");
      router.replace("/deliveries");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Could not reach the GoFoodie API. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="centered">
      <form className="card loginCard" onSubmit={(e) => void onSubmit(e)}>
        <div className="loginBrand">
          <Image
            className="loginBrandImage"
            src={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icons/gofoodie-icon-1024.png`}
            alt="Go Foodie"
            width={72}
            height={72}
            priority
          />
          Go Foodie <span>Ops</span>
        </div>
        <p className="muted small">
          Operations dashboard — zones, pricing and the incident queue (MVP-SPEC §9).
        </p>

        <div className="stack" style={{ marginTop: 18 }}>
          <label className="field">
            <span className="label">Enter your 4-digit PIN</span>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{4}"
              maxLength={4}
              required
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              aria-label="Four digit admin PIN"
            />
          </label>

          {error ? <div className="error">{error}</div> : null}

          <button className="btn btnPrimary" type="submit" disabled={busy}>
            {busy ? "Checking PIN…" : "Continue"}
          </button>
        </div>
      </form>
    </div>
  );
}
