/**
 * Typed API client for the Go Foodie backend — driver surface (MVP-SPEC §18).
 *
 * Same conventions as the customer app's client (§18.0): one base URL +
 * the /api/v1 prefix, one error envelope `{ error: { code, message,
 * details? } }` surfaced as `ApiError`, caller attaches the access token.
 *
 * Kept free of react-native imports so it is unit-testable with vitest.
 * Domain shapes mirror the backend serializers — keep in sync with §18.4.
 */

import type { DeliveryStatus, DriverStatus, UserRole } from "@go-foodie/shared";
import { demoRequest } from "../demo/demo-api";

const DEMO_SESSION_ENABLED = typeof __DEV__ !== "undefined" && __DEV__ && process.env.EXPO_PUBLIC_DEMO_MODE === "true";

/** Verified OTP response shape (backend AuthService.issueTokens, C1 15m/30d). */
export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  userId: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: string[] };
}

/** Uniform client-side error — always carries the server's §18 error code. */
export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: string[],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Map any non-2xx response to ApiError. §18.0 guarantees the envelope; a
 * proxy/gateway failure may still return HTML, so never trust the shape.
 */
export function toApiError(status: number, body: unknown): ApiError {
  if (isRecord(body) && isRecord(body.error)) {
    const { code, message, details } = body.error;
    if (typeof code === "string" && typeof message === "string") {
      return new ApiError(
        code,
        message,
        status,
        Array.isArray(details) ? details.map(String) : undefined,
      );
    }
  }
  return new ApiError("UNKNOWN_ERROR", `Request failed with status ${status}`, status);
}

/** Base URL injected by Metro from EXPO_PUBLIC_API_URL (see .env.example). */
export const API_BASE_URL = (
  process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3000"
).replace(/\/+$/, "");

export const API_PREFIX = "/api/v1";

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  accessToken?: string;
  signal?: AbortSignal;
  /** Test seam — defaults to API_BASE_URL. */
  baseUrl?: string;
  /** §18.0: required header on creating/irreversible actions. */
  idempotencyKey?: string;
}

function isFormData(value: unknown): value is FormData {
  return typeof FormData !== "undefined" && value instanceof FormData;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (DEMO_SESSION_ENABLED && options.accessToken === "local-driver-preview") {
    return demoRequest<T>(path, options);
  }
  const base = (options.baseUrl ?? API_BASE_URL).replace(/\/+$/, "");
  const response = await fetch(`${base}${API_PREFIX}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...(isFormData(options.body) ? {} : { "Content-Type": "application/json" }),
      ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}),
      ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    },
    body: options.body === undefined
      ? undefined
      : isFormData(options.body)
        ? options.body
        : JSON.stringify(options.body),
    signal: options.signal,
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    throw toApiError(response.status, parsed);
  }
  return parsed as T;
}

/** §18.1 — request an OTP. Uniform response; never reveals if the phone exists (§17). */
export async function requestOtp(
  phone: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: { status: string } }> {
  return apiRequest("/auth/otp/request", {
    method: "POST",
    body: { phone },
    ...options,
  });
}

/** Local Phase One device test. Server rejects this unless explicitly enabled. */
export async function requestLocalTestDriverSession(
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: TokenPair }> {
  return apiRequest("/auth/driver/test-session", { method: "POST", ...options });
}

/** §18.1 — verify the OTP; the role comes from the existing account (§15.2). */
export async function verifyOtp(
  phone: string,
  code: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: TokenPair }> {
  return apiRequest("/auth/otp/verify", {
    method: "POST",
    body: { phone, code },
    ...options,
  });
}

/** Rotating refresh (§15.3): server revokes the old token and issues a new pair. */
export async function refreshTokens(
  refreshToken: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: TokenPair }> {
  return apiRequest("/auth/refresh", {
    method: "POST",
    body: { refreshToken },
    ...options,
  });
}

/** Same validation the backend applies (auth.controller zod schemas). */
export function isValidPhone(phone: string): boolean {
  return /^\+?[0-9]{7,15}$/.test(phone);
}

export function isValidOtpCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}

// ---------------------------------------------------------------------------
// Domain shapes — mirror backend serializers (deliveries.service.serialize,
// DriverOffersController.offers). Keep in sync with §18.4.
// ---------------------------------------------------------------------------

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Endpoint snapshot persisted at create — { address, contactName, contactPhone, point }. */
export interface DeliveryEndpoint {
  address: string;
  contactName: string;
  contactPhone: string;
  point: GeoPoint;
}

export interface Delivery {
  id: string;
  code: string;
  status: DeliveryStatus;
  /** §10.1/B12: PROBLEM overlay flag — never a status. */
  problemFlag: boolean;
  categoryId: string;
  itemDescription: string;
  notes: string | null;
  quotedPrice: number;
  finalPrice: number;
  distanceKm: number | null;
  pickup: DeliveryEndpoint;
  dropoff: DeliveryEndpoint;
  proofPhotoUrl: string | null;
  placedAt: string;
  confirmedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
}

export interface DeliveryEvent {
  id: string;
  type: string;
  fromStatus: DeliveryStatus | null;
  toStatus: DeliveryStatus;
  actorRole: string;
  metadata: unknown;
  createdAt: string;
}

/** §18.2 GET /me — plus the §8.1.2/§8.1.4 driver fields (null for other roles). */
export interface Me {
  id: string;
  role: UserRole;
  name: string | null;
  phone: string;
  email: string | null;
  status: string;
  driverStatus: DriverStatus | null;
  isOnline: boolean | null;
  docsStatus: string | null;
}

export interface DriverApplicationInput {
  name: string;
  city: string;
  vehicleType: "bike" | "motorcycle" | "scooter";
  vehiclePlate: string;
  preferredZoneId: string;
  consent: true;
}

export interface DriverApplication {
  name: string;
  city: string;
  vehicleType: "bike" | "motorcycle" | "scooter";
  vehiclePlate: string;
  preferredZoneId: string;
  status: DriverStatus;
  docsStatus: string;
}

export interface DriverZone {
  id: string;
  name: string;
}

export type DriverIssueType =
  | "CUSTOMER_UNREACHABLE"
  | "WRONG_ADDRESS"
  | "ITEM_DAMAGED"
  | "SUSPICIOUS_OR_PROHIBITED"
  | "CANNOT_COMPLETE"
  | "OTHER";

export interface DriverIssueInput {
  type: DriverIssueType;
  description: string;
  photoUrl?: string;
}

export interface ReportedIncident {
  id: string;
  deliveryId: string;
  type: DriverIssueType;
  issue: string;
  status: string;
  photoUrl: string | null;
  openedByUserId: string;
}

/** §18.4 GET /driver/offers — one open OFFERED row for this driver. */
export interface Offer {
  id: string;
  offeredAt: string;
  expiresAt: string | null;
  delivery: {
    code: string;
    itemDescription: string;
    notes: string | null;
    category: { code: string; name: string } | null;
    pickup: DeliveryEndpoint;
    dropoff: DeliveryEndpoint;
    distanceKm: number | null;
    /** Server-owned fee (§8.1.5); money never comes from the client (§12.2). */
    finalPrice: number;
  };
}

/**
 * Unique Idempotency-Key per logical action attempt (§18.0): retries of the
 * same payload reuse the key so the server replays instead of duplicating.
 */
export function newIdempotencyKey(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Fetch-level failure (no HTTP response at all) = connectivity loss, not a
 * server rejection. Used for the §21 offline class: blocked vs queued.
 * Aborts are intentional, never "offline".
 */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) return false;
  if (error instanceof DOMException && error.name === "AbortError") return false;
  if (error instanceof Error && error.name === "AbortError") return false;
  if (error instanceof TypeError) return true; // RN/browser: "Network request failed"
  if (error instanceof Error && /network request failed/i.test(error.message)) return true;
  return false;
}

type AuthedOptions = Pick<RequestOptions, "baseUrl" | "signal"> & { accessToken: string };
type MutatingOptions = AuthedOptions & { idempotencyKey: string };

// ---------------------------------------------------------------------------
// §18.4 driver operations
// ---------------------------------------------------------------------------

/** §18.2 GET /me — role + driver approval status gate the driver screens. */
export async function getMe(options: AuthedOptions): Promise<{ data: Me }> {
  return apiRequest("/me", options);
}

export async function listDriverApplicationZones(options: AuthedOptions): Promise<{ data: DriverZone[] }> {
  return apiRequest("/driver/application/zones", options);
}

export async function getDriverApplication(options: AuthedOptions): Promise<{
  data: { application: DriverApplication | null; documents: Array<{ kind: string; status: string }> };
}> {
  return apiRequest("/driver/application", options);
}

export async function submitDriverApplication(
  input: DriverApplicationInput,
  options: MutatingOptions,
): Promise<{ data: DriverApplication }> {
  return apiRequest("/driver/application", { method: "POST", body: input, ...options });
}

export async function requestDriverOtp(
  phone: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: { status: string } }> {
  return apiRequest("/auth/driver/otp/request", { method: "POST", body: { phone }, ...options });
}

export async function verifyDriverOtp(
  phone: string,
  code: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: TokenPair }> {
  return apiRequest("/auth/driver/otp/verify", { method: "POST", body: { phone, code }, ...options });
}

/**
 * §18.4 POST /driver/availability — going online requires a coarse position
 * (§8.1.4 GPS, §24 B22: the single fix the engine ranks by); going offline
 * sends none. Naturally idempotent.
 */
export async function setAvailability(
  online: boolean,
  position: GeoPoint | undefined,
  options: AuthedOptions,
): Promise<{ data: { isOnline: boolean } }> {
  return apiRequest("/driver/availability", {
    method: "POST",
    body: position ? { online, position } : { online },
    ...options,
  });
}

/** §18.4 GET /driver/offers — open OFFERED rows for the signed-in driver. */
export async function listOffers(options: AuthedOptions): Promise<{ data: Offer[] }> {
  return apiRequest("/driver/offers", options);
}

/** §18.4 POST /offers/:id/accept — first accept wins; Idempotency-Key required. */
export async function acceptOffer(
  offerId: string,
  options: MutatingOptions,
): Promise<{ data: Delivery }> {
  return apiRequest(`/offers/${encodeURIComponent(offerId)}/accept`, {
    method: "POST",
    body: {},
    ...options,
  });
}

/** §18.4 POST /offers/:id/decline — optional preset reason; naturally idempotent. */
export async function declineOffer(
  offerId: string,
  reason: string | undefined,
  options: AuthedOptions,
): Promise<{ data: { ok: boolean } }> {
  return apiRequest(`/offers/${encodeURIComponent(offerId)}/decline`, {
    method: "POST",
    body: reason ? { reason } : {},
    ...options,
  });
}

/** The §10.1 driver chain endpoints (canonical §18.4 names map to these paths). */
export type DriverPhase =
  | "en-route"
  | "arrived"
  | "pickup"
  | "in-transit"
  | "arrived-dropoff"
  | "deliver";

/**
 * §18.4 phase transitions — assigned-driver only, state machine validated
 * server-side, Idempotency-Key required. `/deliver` carries the mandatory
 * proof photo (MUST §5.1); every other phase sends no body.
 */
export interface LocalUploadFile {
  uri: string;
  name: string;
  type: string;
}

export async function uploadProofPhoto(
  deliveryId: string,
  photo: LocalUploadFile,
  options: MutatingOptions,
): Promise<{ data: { proofPhotoUrl: string } }> {
  const form = new FormData();
  form.append("photo", photo as unknown as Blob);
  return apiRequest(`/media/proof/${encodeURIComponent(deliveryId)}`, {
    method: "POST",
    body: form,
    ...options,
  });
}

export async function uploadDriverDocument(
  kind: "id_card" | "drivers_license" | "vehicle_registration" | "other",
  document: LocalUploadFile,
  options: MutatingOptions,
): Promise<{ data: { id: string; kind: string; status: string } }> {
  const form = new FormData();
  form.append("document", document as unknown as Blob);
  form.append("kind", kind);
  return apiRequest("/media/documents", {
    method: "POST",
    body: form,
    ...options,
  });
}

export async function reportDeliveryIssue(
  deliveryId: string,
  input: DriverIssueInput,
  options: MutatingOptions,
): Promise<{ data: ReportedIncident }> {
  return apiRequest(`/deliveries/${encodeURIComponent(deliveryId)}/report-issue`, {
    method: "POST",
    body: input,
    ...options,
  });
}

export async function advanceDelivery(
  deliveryId: string,
  phase: DriverPhase,
  options: MutatingOptions & { proofPhotoUrl?: string },
): Promise<{ data: Delivery }> {
  const { proofPhotoUrl, ...rest } = options;
  return apiRequest(`/deliveries/${encodeURIComponent(deliveryId)}/${phase}`, {
    method: "POST",
    body: phase === "deliver" ? { proofPhotoUrl } : undefined,
    ...rest,
  });
}

/** §18.5 detail — JWT-scoped; participants only (§18.5 membership check). */
export async function getDelivery(
  id: string,
  options: AuthedOptions,
): Promise<{ data: Delivery }> {
  return apiRequest(`/deliveries/${encodeURIComponent(id)}`, options);
}

/** §18.5 events — the audit timeline shown on the job screen. */
export async function getDeliveryEvents(
  id: string,
  options: AuthedOptions,
): Promise<{ data: DeliveryEvent[] }> {
  return apiRequest(`/deliveries/${encodeURIComponent(id)}/events`, options);
}

/** §18.5 list — role-scoped by the server: offered/assigned deliveries for a driver. */
export async function listDeliveries(
  options: AuthedOptions & {
    page?: number;
    limit?: number;
    status?: DeliveryStatus;
  },
): Promise<{ data: Delivery[] }> {
  const { page, limit, status, ...rest } = options;
  const query = new URLSearchParams();
  if (page !== undefined) query.set("page", String(page));
  if (limit !== undefined) query.set("limit", String(limit));
  if (status !== undefined) query.set("status", status);
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiRequest(`/deliveries${suffix}`, rest);
}

// ---------------------------------------------------------------------------
// §8.1.14–16 driver history / earnings / profile
// ---------------------------------------------------------------------------

/** §8.1.15 per-delivery earnings line (server-owned share, A5 round 9). */
export interface EarningsLine {
  deliveryId: string;
  code: string;
  status: DeliveryStatus;
  placedAt: string;
  finalPriceCents: number;
  driverShareCents: number;
  basis: "SHARE" | "ATTEMPT_FEE" | "NONE";
}

/** §8.1.15 computed summary — "pending settlement" until admin remittance. */
export interface EarningsSummary {
  from: string;
  to: string;
  rule: { driverSharePct: number; attemptFeeCents: number };
  totals: {
    completedCount: number;
    failedAttemptsCount: number;
    cancelledCount: number;
    finalPriceTotalCents: number;
    driverTotalCents: number;
    pendingSettlement: true;
  };
  deliveries: EarningsLine[];
}

/** §18.4 GET /driver/earnings — bounded from/to ISO timestamps, server-computed. */
export async function getEarnings(
  from: string,
  to: string,
  options: AuthedOptions,
): Promise<{ data: EarningsSummary }> {
  const query = new URLSearchParams({ from, to });
  return apiRequest(`/driver/earnings?${query.toString()}`, options);
}

/** §18.2 PATCH /me — updates the caller's own name (phone changes are admin-assisted). */
export async function updateMe(
  input: { name: string },
  options: AuthedOptions,
): Promise<{ data: Me }> {
  return apiRequest("/me", {
    method: "PATCH",
    body: input,
    ...options,
  });
}
