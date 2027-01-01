import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { refreshTokens, requestLocalTestCustomerSession, requestOtp, verifyOtp } from "../api/client";

import { clearTokens, getAccessToken, getRefreshToken, saveTokens } from "./token-storage";

export type AuthStatus = "loading" | "signedOut" | "signedIn" | "error";

// The visual Expo Go preview deliberately has no backend dependency: a phone
// cannot reach a developer machine through its own `localhost`. It only
// unlocks static/sample-data screens, is gated by both the explicit env flag
// and __DEV__, and therefore cannot be included in a production bundle.
const OFFLINE_PREVIEW_ENABLED = __DEV__ && process.env.EXPO_PUBLIC_DEMO_MODE === "true";
const TEST_CUSTOMER_PHONE = process.env.EXPO_PUBLIC_TEST_CUSTOMER_PHONE ?? "";

function normalizedPhone(phone: string): string {
  const trimmed = phone.trim().replace(/[\s-]/g, "");
  return trimmed.startsWith("0") ? `+251${trimmed.slice(1)}` : trimmed;
}

interface AuthContextValue {
  status: AuthStatus;
  /** Phone awaiting OTP verification (kept in memory, never persisted). */
  pendingPhone: string | null;
  /** Current access token (null when signed out) — screens attach it to API calls. */
  accessToken: string | null;
  /** Step 1: request an OTP (§18.1). Resolves true once the server accepted. */
  requestCode: (phone: string) => Promise<void>;
  /** Returns true only when the configured local Phase One customer signed in without OTP. */
  signInTestCustomer: (phone: string) => Promise<boolean>;
  /** Step 2: verify the OTP; on success stores tokens and flips to signedIn. */
  verifyCode: (code: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Re-attempt secure token restoration after a storage failure. */
  retrySessionRestore: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [pendingPhone, setPendingPhone] = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);

  // Restore session on launch: any stored token means a session exists; the
  // server is still the truth (§15.3) — an invalid token gets a 401 later and
  // the caller falls back to signOut.
  const restoreSession = useCallback(async () => {
    setStatus("loading");
    if (OFFLINE_PREVIEW_ENABLED) {
      // No token is created or persisted. Screens that require a real API
      // request still fail safely instead of impersonating a customer.
      setAccessToken(null);
      setStatus("signedIn");
      return;
    }
    try {
      const [access, refresh] = await Promise.all([getAccessToken(), getRefreshToken()]);
      // Access tokens are intentionally short-lived. Restore refreshes them
      // before exposing a session so checkout never sends an expired token.
      if (refresh) {
        try {
          const { data } = await refreshTokens(refresh);
          await saveTokens(data.accessToken, data.refreshToken);
          setAccessToken(data.accessToken);
          setStatus("signedIn");
          return;
        } catch {
          await clearTokens();
        }
      }
      setAccessToken(access);
      setStatus(access ? "signedIn" : "signedOut");
    } catch {
      // A locked/corrupt device keystore should offer recovery instead of
      // trapping the customer on an indeterminate splash screen.
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  const requestCode = useCallback(async (phone: string): Promise<void> => {
    await requestOtp(phone);
    setPendingPhone(phone);
  }, []);

  const signInTestCustomer = useCallback(async (phone: string): Promise<boolean> => {
    if (!__DEV__ || !TEST_CUSTOMER_PHONE || normalizedPhone(phone) !== normalizedPhone(TEST_CUSTOMER_PHONE)) {
      return false;
    }
    const { data } = await requestLocalTestCustomerSession();
    await saveTokens(data.accessToken, data.refreshToken);
    setPendingPhone(null);
    setAccessToken(data.accessToken);
    setStatus("signedIn");
    return true;
  }, []);

  const verifyCode = useCallback(
    async (code: string): Promise<void> => {
      if (!pendingPhone) {
        throw new Error("No phone pending verification — start at login");
      }
      const { data } = await verifyOtp(pendingPhone, code);
      await saveTokens(data.accessToken, data.refreshToken);
      setPendingPhone(null);
      setAccessToken(data.accessToken);
      setStatus("signedIn");
    },
    [pendingPhone],
  );

  // Local sign-out only: the MVP has no logout endpoint yet (§15.3 refresh
  // revocation is server-side; a client-side delete-token endpoint is a
  // §18.1 addition for a later pass). Tokens die at expiry either way.
  const signOut = useCallback(async () => {
    await clearTokens();
    setPendingPhone(null);
    setAccessToken(null);
    setStatus("signedOut");
  }, []);

  const value = useMemo(
    () => ({ status, pendingPhone, accessToken, requestCode, signInTestCustomer, verifyCode, signOut, retrySessionRestore: restoreSession }),
    [status, pendingPhone, accessToken, requestCode, signInTestCustomer, verifyCode, signOut, restoreSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
