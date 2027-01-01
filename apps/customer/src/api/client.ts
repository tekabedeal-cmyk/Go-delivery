/**
 * Typed API client for the Go Foodie backend (MVP-SPEC §18).
 *
 * Conventions enforced here (§18.0):
 * - one base URL + the /api/v1 prefix the backend sets (backend/src/main.ts);
 * - one error envelope `{ error: { code, message, details? } }` on every
 *   failure (§17.4) — surfaced to screens as `ApiError` with the spec code;
 * - caller attaches the access token; token storage lives in src/auth
 *   (SecureStore — §17: tokens never in plain storage).
 *
 * Kept free of react-native imports so it is unit-testable with vitest.
 */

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

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const base = (options.baseUrl ?? API_BASE_URL).replace(/\/+$/, "");
  const response = await fetch(`${base}${API_PREFIX}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}),
      ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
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

/** Local Phase One device test; the server only enables this explicitly. */
export async function requestLocalTestCustomerSession(
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: TokenPair }> {
  return apiRequest("/auth/customer/test-session", { method: "POST", ...options });
}

/** §18.1 — verify the OTP; first verify registers the customer (§7.1.3). */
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

export interface FoodOrderResult { id: string; code: string; status: string; total: number }
export async function createFoodOrder(
  body: { businessSlug: string; lines: { menuItemId: string; quantity: number }[]; dropoff: { address: string; contactName: string; contactPhone: string; lat: number; lng: number }; customerNote?: string },
  options: RequestOptions,
): Promise<{ data: FoodOrderResult }> {
  return apiRequest("/food-orders", { method: "POST", body, ...options });
}

export async function uploadPaymentReceipt(orderId: string, uri: string, accessToken: string): Promise<{ data: { receiptUrl: string } }> {
  const form = new FormData();
  form.append("receipt", { uri, name: "payment-receipt.jpg", type: "image/jpeg" } as unknown as Blob);
  const response = await fetch(`${API_BASE_URL}${API_PREFIX}/media/payment-receipts/${encodeURIComponent(orderId)}`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` }, body: form });
  const body = await response.json().catch(() => null) as unknown;
  if (!response.ok) throw toApiError(response.status, body);
  return body as { data: { receiptUrl: string } };
}

export async function submitFoodOrderPayment(orderId: string, body: { method: "TELEBIRR" | "CBE"; reference: string; receiptUrl: string }, options: RequestOptions): Promise<{ data: FoodOrderResult & { paymentStatus: string } }> {
  return apiRequest(`/food-orders/${encodeURIComponent(orderId)}/payment`, { method: "POST", body, ...options });
}

export interface FoodOrderDetail {
  id: string; code: string; status: string; paymentStatus: string; paymentReviewNote: string | null; businessName: string; total: number; createdAt: string;
  lines: { id: string; name: string; unitPrice: number; quantity: number }[];
  delivery: { id: string; status: string } | null; canCancel: boolean;
}
export async function getFoodOrder(id: string, options: RequestOptions): Promise<{ data: FoodOrderDetail }> {
  return apiRequest(`/food-orders/${encodeURIComponent(id)}`, options);
}
export async function cancelFoodOrder(id: string, options: RequestOptions): Promise<{ data: { id: string; status: string } }> {
  return apiRequest(`/food-orders/${encodeURIComponent(id)}/cancel`, { method: "POST", ...options });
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
// pricing.service.quote, deliveries.service.events). Keep in sync with §18.
// ---------------------------------------------------------------------------

import type { DeliveryStatus } from "@go-foodie/shared";

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Road route calculated by the backend's Google Routes integration. */
export interface RoutePreview {
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline: string;
}

/** Server-computed binding quote (§12.2/F3): cents, ETB, signed token. */
export interface Quote {
  quoteToken: string;
  amountCents: number;
  distanceKm: number;
  breakdown: Array<{ label: string; amountCents: number }>;
  expiresAt: string;
  currency: "ETB";
}

export interface Category {
  code: string;
  name: string;
  pricingMultiplier: number;
}

/** Endpoint snapshot persisted at create — { address, contact, point }. */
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

/** Body accepted by POST /deliveries — never carries price/status fields. */
export interface CreateDeliveryInput {
  categoryCode: string;
  pickup: {
    address: string;
    contactName: string;
    contactPhone: string;
    lat: number;
    lng: number;
  };
  dropoff: {
    address: string;
    contactName: string;
    contactPhone: string;
    lat: number;
    lng: number;
  };
  itemDescription: string;
  notes?: string;
  quoteToken: string;
}

/**
 * Unique Idempotency-Key per logical create attempt (§18.0): retries of the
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

// ---------------------------------------------------------------------------
// §18 endpoints used by the wizard + live tracking (Phase 2, item 2).
// ---------------------------------------------------------------------------

/** §18.8 — active categories (public config surface). */
export async function getCategories(
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: Category[] }> {
  return apiRequest("/categories", options);
}

/** §18.8 POST /pricing/quote — server-computed; the client never sends price. */
export async function getQuote(
  input: { categoryCode: string; pickup: GeoPoint; dropoff: GeoPoint },
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: Quote }> {
  return apiRequest("/pricing/quote", { method: "POST", body: input, ...options });
}

/** Public map preview — coordinates only; the Google Routes key stays on the server. */
export async function getRoutePreview(
  input: { origin: GeoPoint; destination: GeoPoint },
  options: Pick<RequestOptions, "baseUrl" | "signal"> = {},
): Promise<{ data: RoutePreview }> {
  return apiRequest("/routes/preview", { method: "POST", body: input, ...options });
}

/** §18.3 create — Idempotency-Key required; REQUESTED→CONFIRMED inside. */
export async function createDelivery(
  input: CreateDeliveryInput,
  options: Pick<RequestOptions, "baseUrl" | "signal"> & {
    accessToken: string;
    idempotencyKey: string;
  },
): Promise<{ data: Delivery }> {
  return apiRequest("/deliveries", {
    method: "POST",
    body: input,
    ...options,
  });
}

/** §18.5 detail — JWT-scoped; non-participants get 404. */
export async function getDelivery(
  id: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> & { accessToken: string },
): Promise<{ data: Delivery }> {
  return apiRequest(`/deliveries/${encodeURIComponent(id)}`, options);
}

/** §18.5 events — the audit timeline shown on tracking/details. */
export async function getDeliveryEvents(
  id: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> & { accessToken: string },
): Promise<{ data: DeliveryEvent[] }> {
  return apiRequest(`/deliveries/${encodeURIComponent(id)}/events`, options);
}

/** §18.5 list — role-scoped by the server from the JWT. */
export async function listDeliveries(
  options: Pick<RequestOptions, "baseUrl" | "signal"> & {
    accessToken: string;
    page?: number;
    limit?: number;
    /** §18.5 `status?` — one exact status per request (server-side filter). */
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

/** §18.3 cancel — pre-pickup only, reason required, idempotent. */
export async function cancelDelivery(
  id: string,
  reason: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> & {
    accessToken: string;
    idempotencyKey: string;
  },
): Promise<{ data: Delivery }> {
  return apiRequest(`/deliveries/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    body: { reason },
    ...options,
  });
}

/** §18.3 confirm receipt at DELIVERED — idempotent (§7.1.17, §21 class 2). */
export async function confirmReceipt(
  id: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> & {
    accessToken: string;
    idempotencyKey: string;
  },
): Promise<{ data: Delivery }> {
  return apiRequest(`/deliveries/${encodeURIComponent(id)}/confirm`, {
    method: "POST",
    ...options,
  });
}

// ---------------------------------------------------------------------------
// §18.2 current profile — identity + settings (profile/settings screens).
// ---------------------------------------------------------------------------

/** §18.2 GET /me shape (backend MeController — additive driver fields null). */
export interface Me {
  id: string;
  role: "CUSTOMER" | "DRIVER" | "ADMIN";
  /** Null until the profile records a name (§19 CustomerProfile.name). */
  name: string | null;
  phone: string;
  email: string | null;
  status: string;
  driverStatus: string | null;
  isOnline: boolean | null;
}

/** §18.2 — the caller's own profile (never client-supplied IDs, §17.2). */
export async function getMe(
  options: Pick<RequestOptions, "baseUrl" | "signal"> & { accessToken: string },
): Promise<{ data: Me }> {
  return apiRequest("/me", options);
}

/**
 * §18.2 PATCH /me — name only. Phone is the identity and changes are
 * admin-assisted (§15.3), so anything else is rejected by the server.
 */
export async function updateMe(
  name: string,
  options: Pick<RequestOptions, "baseUrl" | "signal"> & { accessToken: string },
): Promise<{ data: Me }> {
  return apiRequest("/me", { method: "PATCH", body: { name }, ...options });
}
