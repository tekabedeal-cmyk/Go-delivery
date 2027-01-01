import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { getMe, requestDriverOtp, requestLocalTestDriverSession, requestOtp, verifyDriverOtp, verifyOtp } from "../api/client";
import type { Me } from "../api/client";

import { clearTokens, getAccessToken, getRefreshToken, saveTokens } from "./token-storage";

export type AuthStatus = "loading" | "signedOut" | "signedIn";

// Local Expo Go preview only. `__DEV__` prevents this switch from bypassing
// authentication in a production bundle even if an environment variable leaks.
const DEMO_SESSION_ENABLED = typeof __DEV__ !== "undefined" && __DEV__ && process.env.EXPO_PUBLIC_DEMO_MODE === "true";
const TEST_DRIVER_SESSION_ENABLED = typeof __DEV__ !== "undefined" && __DEV__ && process.env.EXPO_PUBLIC_TEST_DRIVER_MODE === "true";
const DEMO_ACCESS_TOKEN = "local-driver-preview";
const DEMO_PROFILE: Me = {
  id: "local-driver-preview",
  role: "DRIVER",
  name: "Demo Rider",
  phone: "+251900000000",
  email: null,
  status: "ACTIVE",
  driverStatus: "APPROVED",
  isOnline: false,
  docsStatus: "APPROVED",
};

interface AuthContextValue {
  status: AuthStatus;
  /** True only for the local Expo Go walkthrough session. */
  isDemo: boolean;
  /** Phone awaiting OTP verification (kept in memory, never persisted). */
  pendingPhone: string | null;
  /** Current access token (null when signed out) — screens attach it to API calls. */
  accessToken: string | null;
  /**
   * §18.2 profile: role + driver approval state. Null until the first
   * successful /me fetch (app/index keeps the splash up meanwhile) and after
   * sign-out.
   */
  profile: Me | null;
  /** Set when the last profile load failed (transport) — index keeps splash+retry. */
  profileError: boolean;
  /** Step 1: request an OTP (§18.1). Resolves once the server accepted. */
  requestCode: (phone: string, registration?: boolean) => Promise<void>;
  /** Step 2: verify OTP; driver registration uses an isolated OTP purpose. */
  verifyCode: (code: string, registration?: boolean) => Promise<void>;
  /**
   * Load GET /me after sign-in — drives §8.1.2/3 routing (driver approval
   * gate, non-driver account notice). A 401 falls back to signOut.
   */
  loadProfile: () => Promise<Me | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [pendingPhone, setPendingPhone] = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<Me | null>(null);
  const [profileError, setProfileError] = useState(false);

  // Restore session on launch: any stored token means a session exists; the
  // server is still the truth (§15.3) — an invalid token gets a 401 later and
  // the caller falls back to signOut.
  useEffect(() => {
    void (async () => {
      if (DEMO_SESSION_ENABLED) {
        setAccessToken(DEMO_ACCESS_TOKEN);
        setProfile(DEMO_PROFILE);
        setProfileError(false);
        setStatus("signedIn");
        return;
      }
      if (TEST_DRIVER_SESSION_ENABLED) {
        try {
          const { data } = await requestLocalTestDriverSession();
          await saveTokens(data.accessToken, data.refreshToken);
          setAccessToken(data.accessToken);
          setStatus("signedIn");
        } catch {
          setStatus("signedOut");
        }
        return;
      }
      const [access, refresh] = await Promise.all([getAccessToken(), getRefreshToken()]);
      setAccessToken(access);
      setStatus(access || refresh ? "signedIn" : "signedOut");
    })();
  }, []);

  const requestCode = useCallback(async (phone: string, registration = false): Promise<void> => {
    if (registration) await requestDriverOtp(phone);
    else await requestOtp(phone);
    setPendingPhone(phone);
  }, []);

  const verifyCode = useCallback(
    async (code: string, registration = false): Promise<void> => {
      if (!pendingPhone) {
        throw new Error("No phone pending verification — start at login");
      }
      const { data } = registration
        ? await verifyDriverOtp(pendingPhone, code)
        : await verifyOtp(pendingPhone, code);
      await saveTokens(data.accessToken, data.refreshToken);
      setPendingPhone(null);
      setAccessToken(data.accessToken);
      setProfile(null);
      setProfileError(false);
      setStatus("signedIn");
    },
    [pendingPhone],
  );

  const signOut = useCallback(async () => {
    if (DEMO_SESSION_ENABLED) {
      // Keep local Expo Go preview immediately usable. Real sessions still
      // clear secure storage and return to the OTP gate below.
      setAccessToken(DEMO_ACCESS_TOKEN);
      setProfile(DEMO_PROFILE);
      setProfileError(false);
      setStatus("signedIn");
      return;
    }
    await clearTokens();
    setPendingPhone(null);
    setAccessToken(null);
    setProfile(null);
    setProfileError(false);
    setStatus("signedOut");
  }, []);

  const loadProfile = useCallback(async (): Promise<Me | null> => {
    if (DEMO_SESSION_ENABLED) {
      setProfile(DEMO_PROFILE);
      setProfileError(false);
      return DEMO_PROFILE;
    }
    const token = accessToken ?? (await getAccessToken());
    if (!token) return null;
    try {
      const { data } = await getMe({ accessToken: token });
      setProfile(data);
      setProfileError(false);
      return data;
    } catch (err) {
      // 401 = dead session (§15.3): drop to login; anything else is a
      // transport/config failure the caller may retry.
      if (err instanceof Error && "status" in err && (err as { status: number }).status === 401) {
        await signOut();
        return null;
      }
      setProfileError(true);
      return null;
    }
  }, [accessToken, signOut]);

  const value = useMemo(
    () => ({
      status,
      isDemo: DEMO_SESSION_ENABLED,
      pendingPhone,
      accessToken,
      profile,
      profileError,
      requestCode,
      verifyCode,
      loadProfile,
      signOut,
    }),
    [status, pendingPhone, accessToken, profile, profileError, requestCode, verifyCode, loadProfile, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
