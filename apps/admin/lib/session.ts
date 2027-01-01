/**
 * Session storage for the ops dashboard.
 *
 * Access tokens live in localStorage (§15.3: 15-minute access token, 30-day
 * refresh). The dashboard is an internal tool opened on an ops machine; the
 * server remains the truth — every request carries the token and a 401 just
 * drops back to /login. Tokens are never written to logs or URLs.
 *
 * Pure module (no React imports) so it is unit-testable.
 */

export interface Session {
  accessToken: string;
  refreshToken: string;
  userId: string;
  /** Admin email used for §9.1.1 password login — display only. */
  email: string;
}

const STORAGE_KEY = "gofoodie.admin.session";

export function loadSession(): Session | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const candidate = parsed as Partial<Session>;
    if (typeof candidate.accessToken !== "string" || typeof candidate.email !== "string") return null;
    return candidate as Session;
  } catch {
    return null;
  }
}

export function saveSession(session: Session): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(STORAGE_KEY);
}

/**
 * Reads `role` straight out of the JWT payload. Presentation-only (§9.0):
 * it keeps a non-admin from reaching a UI that only returns 403s — the API
 * re-checks the signature and role on every request regardless.
 */
export function roleOf(accessToken: string): string | null {
  try {
    const payload = accessToken.split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)
        .join(""),
    );
    const claims: unknown = JSON.parse(json);
    const role = (claims as { role?: unknown }).role;
    return typeof role === "string" ? role : null;
  } catch {
    return null;
  }
}
