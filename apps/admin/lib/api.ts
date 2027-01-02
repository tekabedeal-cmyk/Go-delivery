/** x
 * Typed API client for the Go Foodie admin/ops dashboard (MVP-SPEC §18).
 *
 * Conventions (§18.0):
 * - one /api/v1 prefix — proxied by next.config.ts rewrites, so the browser
 *   only ever talks to its own origin and the API stays CORS-locked (§17);
 * - one error envelope `{ error: { code, message, details? } }` on failure
 *   (§17.4), surfaced as ApiError with the spec code;
 * - Idempotency-Key on every create/irreversible action, generated here so
 *   no caller can forget it;
 * - bearer token comes from lib/session.
 *
 * Kept free of React imports so it is unit-testable with vitest.
 */

import { loadSession } from "./session";

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  userId: string;
}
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

/** §18.0: never trust a non-JSON failure (proxy/gateway HTML pages). */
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

const DASHBOARD_BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "");
export const API_PREFIX = `${DASHBOARD_BASE_PATH}/api/v1`;

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  accessToken?: string;
  /** §18.0: required on create/irreversible actions. */
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Test seam — defaults to same-origin (the Next rewrite proxy). */
  baseUrl?: string;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const base = (options.baseUrl ?? "").replace(/\/+$/, "");
  const token = options.accessToken ?? loadSession()?.accessToken;
  const response = await fetch(`${base}${API_PREFIX}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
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

  if (!response.ok) throw toApiError(response.status, parsed);
  return parsed as T;
}

/** §9.1.1 — admin password login (internal, seeded accounts). */
export async function adminLogin(
  email: string,
  password: string,
  options: RequestOptions = {},
): Promise<TokenPair> {
  const { data } = await apiRequest<{ data: TokenPair }>("/auth/admin/login", {
    method: "POST",
    body: { email, password },
    ...options,
  });
  return data;
}
export async function adminPinLogin(pin: string, options: RequestOptions = {}): Promise<TokenPair> {
  const { data } = await apiRequest<{ data: TokenPair }>("/auth/admin/pin", {
    method: "POST",
    body: { pin },
    ...options,
  });
  return data;
}

export interface BusinessView { id: string; name: string; slug: string; address: string; phone: string; latitude: number; longitude: number; accentColor: string | null; isActive: boolean; createdAt: string; menuItems: number; orders: number; members: number }
export interface CreateBusinessInput { name: string; slug: string; address: string; phone: string; loginPhone: string; loginEmail: string; latitude: number; longitude: number; accentColor?: string }
export async function listBusinesses(): Promise<BusinessView[]> { const { data } = await apiRequest<{ data: BusinessView[] }>("/admin/businesses"); return data; }
export async function createBusiness(input: CreateBusinessInput): Promise<{ id: string; name: string; slug: string; credentials: { email: string; temporaryPassword: string } }> { const { data } = await apiRequest<{ data: { id: string; name: string; slug: string; credentials: { email: string; temporaryPassword: string } } }>("/admin/businesses", { method: "POST", body: input, idempotencyKey: crypto.randomUUID() }); return data; }
export async function updateBusiness(id: string, patch: Partial<Pick<BusinessView, "name" | "address" | "phone" | "latitude" | "longitude" | "accentColor" | "isActive">>): Promise<void> { await apiRequest(`/admin/businesses/${id}`, { method: "PATCH", body: patch, idempotencyKey: crypto.randomUUID() }); }
export interface BusinessMenuItemView { id: string; category: string; name: string; price: number; isAvailable: boolean }
export async function listBusinessMenu(id: string): Promise<BusinessMenuItemView[]> { const { data } = await apiRequest<{ data: BusinessMenuItemView[] }>(`/admin/businesses/${id}/menu`); return data; }
export async function updateBusinessMenuItem(businessId: string, itemId: string, patch: Partial<Pick<BusinessMenuItemView, "price" | "isAvailable">>): Promise<void> { await apiRequest(`/admin/businesses/${businessId}/menu/${itemId}`, { method: "PATCH", body: patch, idempotencyKey: crypto.randomUUID() }); }

export interface PaymentReview { id: string; code: string; total: number; createdAt: string; paymentMethod: "TELEBIRR" | "CBE"; paymentReference: string; paymentReceiptUrl: string; customerName: string; customerPhone: string; businessName: string; lines: { name: string; quantity: number }[] }
export async function listPaymentReviews(): Promise<PaymentReview[]> { const { data } = await apiRequest<{ data: PaymentReview[] }>("/admin/payments"); return data; }
export async function reviewPayment(id: string, action: "APPROVE" | "REJECT", note?: string): Promise<void> { await apiRequest(`/admin/payments/${id}/review`, { method: "POST", body: { action, ...(note ? { note } : {}) }, idempotencyKey: crypto.randomUUID() }); }
export async function openProtectedMedia(path: string): Promise<void> { const token = loadSession()?.accessToken; const apiPath = path.startsWith("/api/v1/") ? `${API_PREFIX}${path.slice("/api/v1".length)}` : path; const response = await fetch(apiPath, { headers: token ? { Authorization: `Bearer ${token}` } : {} }); if (!response.ok) throw new Error("Unable to open payment receipt"); const url = URL.createObjectURL(await response.blob()); window.open(url, "_blank", "noopener,noreferrer"); window.setTimeout(() => URL.revokeObjectURL(url), 60_000); }

// --- Restaurant order flow -------------------------------------------------

export type FoodOrderStatus = "SUBMITTED" | "ACCEPTED" | "PREPARING" | "READY_FOR_RIDER";
export type FoodOrderAction = "ACCEPT" | "PREPARE" | "READY" | "REJECT";
export interface FoodOrderView {
  id: string;
  code: string;
  status: FoodOrderStatus;
  customerNote: string | null;
  total: number;
  createdAt: string;
  lines: { id: string; name: string; unitPrice: number; quantity: number }[];
}
export async function listFoodOrders(): Promise<FoodOrderView[]> {
  const { data } = await apiRequest<{ data: FoodOrderView[] }>("/business/orders");
  return data;
}
export async function actOnFoodOrder(id: string, action: FoodOrderAction, rejectionReason?: string): Promise<void> {
  await apiRequest(`/business/orders/${id}/action`, {
    method: "POST",
    body: { action, ...(rejectionReason ? { rejectionReason } : {}) },
    idempotencyKey: crypto.randomUUID(),
  });
}

// --- Zone configuration (§13.5, §18.9, §9.1.11) ---------------------------

/** GeoJSON Polygon coordinates: [outerRing], ring = [[lng, lat], ...]. */
export type Polygon = number[][][];
export interface ZoneView {
  id: string;
  name: string;
  isActive: boolean;
  settings: Record<string, unknown>;
  polygon: Polygon;
  activeDeliveries: number;
}
export interface ZoneWriteInput {
  name: string;
  polygon: Polygon;
  settings?: Record<string, unknown>;
}
export interface ZoneStatusOptions {
  confirm?: boolean;
  reason?: string;
}
export async function listZones(options: RequestOptions = {}): Promise<ZoneView[]> {
  const { data } = await apiRequest<{ data: ZoneView[] }>("/admin/zones", options);
  return data;
}
export async function createZone(
  input: ZoneWriteInput,
  options: RequestOptions = {},
): Promise<ZoneView> {
  const { data } = await apiRequest<{ data: ZoneView }>("/admin/zones", {
    method: "POST",
    body: input,
    idempotencyKey: crypto.randomUUID(),
    ...options,
  });
  return data;
}
export async function updateZone(
  id: string,
  patch: Partial<ZoneWriteInput>,
  options: RequestOptions = {},
): Promise<ZoneView> {
  const { data } = await apiRequest<{ data: ZoneView }>(`/admin/zones/${id}`, {
    method: "PATCH",
    body: patch,
    idempotencyKey: crypto.randomUUID(),
    ...options,
  });
  return data;
}
export async function setZoneActive(
  id: string,
  active: boolean,
  statusOptions: ZoneStatusOptions,
  options: RequestOptions = {},
): Promise<ZoneView> {
  const { data } = await apiRequest<{ data: ZoneView }>(
    `/admin/zones/${id}/${active ? "activate" : "deactivate"}`,
    { method: "POST", body: statusOptions, ...options },
  );
  return data;
}

// --- Pricing rules (§12, §18.9, §9.1.12) --------------------------------

export interface PricingRuleView {
  id: string;
  baseFee: number;
  perKmFee: number;
  minFee: number;
  effectiveFrom: string;
  isActive: boolean;
  zone: { id: string; name: string } | null;
  category: { id: string; code: string; name: string } | null;
}
export interface PricingRuleInput {
  baseFee: number;
  perKmFee: number;
  minFee: number;
  effectiveFrom: string;
  zoneId?: string;
  categoryId?: string;
}
export interface CategoryView {
  id: string;
  code: string;
  name: string;
  pricingMultiplier: number;
  isActive: boolean;
}
export async function listPricingRules(
  options: RequestOptions = {},
): Promise<PricingRuleView[]> {
  const { data } = await apiRequest<{ data: PricingRuleView[] }>("/admin/pricing", options);
  return data;
}
export async function createPricingRule(
  input: PricingRuleInput,
  options: RequestOptions = {},
): Promise<PricingRuleView> {
  const { data } = await apiRequest<{ data: PricingRuleView }>("/admin/pricing", {
    method: "POST",
    body: input,
    idempotencyKey: crypto.randomUUID(),
    ...options,
  });
  return data;
}

/** §12.2: versions are retired, never rewritten — this flips `isActive`. */
export async function setPricingRuleActive(
  id: string,
  isActive: boolean,
  options: RequestOptions = {},
): Promise<PricingRuleView> {
  const { data } = await apiRequest<{ data: PricingRuleView }>(`/admin/pricing/${id}`, {
    method: "PATCH",
    body: { isActive },
    idempotencyKey: crypto.randomUUID(),
    ...options,
  });
  return data;
}

/** Dropdown source for the rule form (§9.1.13). */
export async function listCategories(
  options: RequestOptions = {},
): Promise<CategoryView[]> {
  const { data } = await apiRequest<{ data: CategoryView[] }>("/admin/categories", options);
  return data;
}

/** §9.1.12 preview calculator — the same engine the API quotes with. */
export async function previewPrice(
  input: { categoryCode: string; pickup: { lat: number; lng: number }; dropoff: { lat: number; lng: number } },
  options: RequestOptions = {},
): Promise<Record<string, unknown>> {
  const { data } = await apiRequest<{ data: Record<string, unknown> }>("/admin/pricing/preview", {
    method: "POST",
    body: input,
    ...options,
  });
  return data;
}

// --- Incident queue (§9.1.15, §18.10) -----------------------------------

export type IncidentStatusFilter = "OPEN" | "RESOLVED";
export type IncidentOutcome = "resume" | "cancel" | "fail";
export interface IncidentView {
  id: string;
  type: string;
  issue: string;
  photoUrl: string | null;
  status: "OPEN" | "RESOLVED";
  outcome: IncidentOutcome | null;
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
  openedBy: { id: string; phone: string; role: string } | null;
  delivery: { code: string; status: string; problemFlag: boolean } | null;
}
export async function listIncidents(
  status: IncidentStatusFilter,
  options: RequestOptions = {},
): Promise<IncidentView[]> {
  const { data } = await apiRequest<{ data: IncidentView[] }>(
    `/admin/incidents?status=${status}`,
    options,
  );
  return data;
}

// --- Admin delivery management (§18.6) ----------------------------------

export interface AdminDeliveryView {
  id: string;
  code: string;
  status: string;
  problemFlag: boolean;
  categoryId: string;
  itemDescription: string;
  notes: string | null;
  quotedPrice: number;
  finalPrice: number | null;
  distanceKm: number | null;
  pickup: { address: string; contactName: string; contactPhone: string; point: { lat: number; lng: number } };
  dropoff: { address: string; contactName: string; contactPhone: string; point: { lat: number; lng: number } };
  proofPhotoUrl: string | null;
  placedAt: string;
  confirmedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  customer: { id: string; phone: string; name: string | null } | null;
  assignedDriver: { id: string; name: string; phone: string; vehiclePlate: string } | null;
  events: Array<{
    id: string;
    type: string;
    fromStatus: string | null;
    toStatus: string | null;
    actorRole: string | null;
    metadata: unknown;
    createdAt: string;
  }>;
}
export interface AdminDeliveryListMeta {
  page: number;
  limit: number;
  total: number;
}
export async function listAdminDeliveries(
  options: RequestOptions & { status?: string; page?: number; limit?: number } = {},
): Promise<{ data: AdminDeliveryView[]; meta: AdminDeliveryListMeta }> {
  const params = new URLSearchParams();
  if (options.status) params.set("status", options.status);
  if (options.page && options.page !== 1) params.set("page", String(options.page));
  if (options.limit && options.limit !== 20) params.set("limit", String(options.limit));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  return apiRequest<{ data: AdminDeliveryView[]; meta: AdminDeliveryListMeta }>(
    `/admin/deliveries${suffix}`,
    options,
  );
}
export async function getAdminDelivery(
  id: string,
  options: RequestOptions = {},
): Promise<{ data: AdminDeliveryView }> {
  return apiRequest<{ data: AdminDeliveryView }>(
    `/admin/deliveries/${id}`,
    options,
  );
}
export async function assignDriver(
  deliveryId: string,
  driverId: string,
  options: RequestOptions = {},
): Promise<{ deliveryId: string; driverId: string; status: string; eventId: string }> {
  const { data } = await apiRequest<{ data: { deliveryId: string; driverId: string; status: string; eventId: string } }>(
    `/admin/deliveries/${deliveryId}/assign`,
    {
      method: "POST",
      body: { driverId },
      idempotencyKey: crypto.randomUUID(),
      ...options,
    },
  );
  return data;
}
export async function reassignDriver(
  deliveryId: string,
  reason: string,
  options: RequestOptions = {},
): Promise<{ data: AdminDeliveryView }> {
  return apiRequest<{ data: AdminDeliveryView }>(
    `/admin/deliveries/${deliveryId}/reassign`,
    {
      method: "POST",
      body: { reason },
      idempotencyKey: crypto.randomUUID(),
      ...options,
    },
  );
}
export async function cancelDelivery(
  deliveryId: string,
  reason: string,
  options: RequestOptions = {},
): Promise<{ data: AdminDeliveryView }> {
  return apiRequest<{ data: AdminDeliveryView }>(
    `/admin/deliveries/${deliveryId}/cancel`,
    {
      method: "POST",
      body: { reason },
      idempotencyKey: crypto.randomUUID(),
      ...options,
    },
  );
}
export async function completeDelivery(
  deliveryId: string,
  options: RequestOptions = {},
): Promise<{ data: AdminDeliveryView }> {
  return apiRequest<{ data: AdminDeliveryView }>(
    `/admin/deliveries/${deliveryId}/complete`,
    {
      method: "POST",
      idempotencyKey: crypto.randomUUID(),
      ...options,
    },
  );
}

// --- Driver approvals (§9.1.7) -----------------------------------------

export interface DriverApprovalView {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  vehicleType: string | null;
  vehiclePlate: string | null;
  status: string;
  docsStatus: string;
  city: string | null;
  preferredZoneId: string | null;
  createdAt: string;
}
export interface DriverApprovalMeta {
  page: number;
  limit: number;
  total: number;
}
export async function listDriverApprovals(
  options: RequestOptions & { status?: string; page?: number; limit?: number } = {},
): Promise<{ data: DriverApprovalView[]; meta: DriverApprovalMeta }> {
  const params = new URLSearchParams();
  if (options.status) params.set("status", options.status);
  if (options.page && options.page !== 1) params.set("page", String(options.page));
  if (options.limit && options.limit !== 20) params.set("limit", String(options.limit));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  return apiRequest<{ data: DriverApprovalView[]; meta: DriverApprovalMeta }>(
    `/admin/driver-approvals${suffix}`,
    options,
  );
}
export async function approveDriver(
  driverId: string,
  status: "APPROVED" | "REJECTED" | "SUSPENDED",
  reason?: string,
  options: RequestOptions = {},
): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(
    `/admin/driver-approvals/${driverId}`,
    {
      method: "PATCH",
      body: { status, ...(reason ? { reason } : {}) },
      idempotencyKey: crypto.randomUUID(),
      ...options,
    },
  );
}

/** §18.10: outcome + required note, audited; releases the §8.2 job lock. */
export async function resolveIncident(
  id: string,
  outcome: IncidentOutcome,
  note: string,
  options: RequestOptions = {},
): Promise<Record<string, unknown>> {
  const { data } = await apiRequest<{ data: Record<string, unknown> }>(
    `/admin/incidents/${id}/resolve`,
    {
      method: "POST",
      body: { outcome, note },
      idempotencyKey: crypto.randomUUID(),
      ...options,
    },
  );
  return data;
}
