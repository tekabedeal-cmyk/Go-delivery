import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  acceptOffer,
  advanceDelivery,
  declineOffer,
  getDelivery,
  getDeliveryEvents,
  getDriverApplication,
  getEarnings,
  getMe,
  listDriverApplicationZones,
  requestDriverOtp,
  isNetworkError,
  isValidOtpCode,
  isValidPhone,
  listDeliveries,
  listOffers,
  newIdempotencyKey,
  requestOtp,
  reportDeliveryIssue,
  setAvailability,
  updateMe,
  uploadDriverDocument,
  uploadProofPhoto,
  verifyDriverOtp,
  verifyOtp,
  submitDriverApplication,
} from "./client";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Call = [string, RequestInit | undefined];

const auth = { baseUrl: "http://api.test", accessToken: "jwt" };

describe("driver api client", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests an OTP without a token (§18.1)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { status: "SENT" } }));
    const res = await requestOtp("0912345678", { baseUrl: "http://api.test" });
    expect(res.data.status).toBe("SENT");
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/auth/otp/request");
    const headers = init!.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(JSON.parse(init!.body as string)).toEqual({ phone: "0912345678" });
  });

  it("uses separate OTP endpoints for new driver registration", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { status: "sent" } }, 202));
    await requestDriverOtp("0912345678", { baseUrl: "http://api.test" });
    expect(fetchMock.mock.calls[0]![0]).toBe("http://api.test/api/v1/auth/driver/otp/request");

    fetchMock.mockResolvedValue(jsonResponse({ data: { accessToken: "access", refreshToken: "refresh", userId: "driver" } }, 201));
    await verifyDriverOtp("0912345678", "123456", { baseUrl: "http://api.test" });
    expect(fetchMock.mock.calls[1]![0]).toBe("http://api.test/api/v1/auth/driver/otp/verify");
    expect(JSON.parse(fetchMock.mock.calls[1]![1]!.body as string)).toEqual({ phone: "0912345678", code: "123456" });
  });

  it("surfaces the §17.4 error envelope as ApiError with the spec code", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { code: "INVALID_OTP", message: "Wrong code" } }, 401),
    );
    try {
      await verifyOtp("0912345678", "123456", { baseUrl: "http://api.test" });
      expect.unreachable("verifyOtp must reject on non-2xx");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).code).toBe("INVALID_OTP");
      expect((err as ApiError).status).toBe(401);
    }
  });

  it("falls back to UNKNOWN_ERROR when the body is not an envelope", async () => {
    fetchMock.mockResolvedValue(new Response("<html>bad gateway</html>", { status: 502 }));
    await expect(getMe(auth)).rejects.toMatchObject({ code: "UNKNOWN_ERROR", status: 502 });
  });

  it("reads /me with the bearer token (role + approval gate, §8.1.2)", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: {
          id: "u1",
          role: "DRIVER",
          name: "Dana",
          phone: "0911",
          email: null,
          status: "ACTIVE",
          driverStatus: "APPROVED",
          isOnline: false,
        },
      }),
    );
    const res = await getMe(auth);
    expect(res.data.driverStatus).toBe("APPROVED");
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/me");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer jwt");
  });

  it("posts availability with the B22 coarse fix when going online", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { isOnline: true } }));
    await setAvailability(true, { lat: 9.02, lng: 38.76 }, auth);
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/driver/availability");
    expect(init!.method).toBe("POST");
    expect(JSON.parse(init!.body as string)).toEqual({
      online: true,
      position: { lat: 9.02, lng: 38.76 },
    });

    fetchMock.mockResolvedValue(jsonResponse({ data: { isOnline: false } }));
    await setAvailability(false, undefined, auth);
    expect(JSON.parse(fetchMock.mock.calls[1]![1]!.body as string)).toEqual({ online: false });
  });

  it("lists open offers with the bearer token (§18.4)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [] }));
    const res = await listOffers(auth);
    expect(res.data).toEqual([]);
    const [url] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/driver/offers");
  });

  it("accepts an offer with the required Idempotency-Key (§18.0/§18.4)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: "d1", status: "DRIVER_ASSIGNED" } }));
    await acceptOffer("off-1", { ...auth, idempotencyKey: "key-1" });
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/offers/off-1/accept");
    const headers = init!.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("key-1");
    expect(headers.Authorization).toBe("Bearer jwt");
  });

  it("declines with an optional reason and no idempotency key", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: true } }));
    await declineOffer("off-1", "Too far", auth);
    let init = fetchMock.mock.calls[0]![1]!;
    expect(JSON.parse(init.body as string)).toEqual({ reason: "Too far" });
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBeUndefined();

    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: true } }));
    await declineOffer("off-1", undefined, auth);
    init = fetchMock.mock.calls[1]![1]!;
    expect(JSON.parse(init.body as string)).toEqual({});
  });

  it("calls each §10.1 phase endpoint with an Idempotency-Key", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: "d1", status: "DRIVER_EN_ROUTE" } }));
    await advanceDelivery("d1", "en-route", { ...auth, idempotencyKey: "key-1" });
    let [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/deliveries/d1/en-route");
    expect((init!.headers as Record<string, string>)["Idempotency-Key"]).toBe("key-1");

    fetchMock.mockResolvedValue(jsonResponse({ data: { id: "d1", status: "PICKED_UP" } }));
    await advanceDelivery("d1", "pickup", { ...auth, idempotencyKey: "key-2" });
    [url, init] = fetchMock.mock.calls[1]! as Call;
    expect(url).toBe("http://api.test/api/v1/deliveries/d1/pickup");
    expect(init!.body).toBeUndefined(); // transitions carry no status/price fields (§10.4)
  });

  it("uploads proof as multipart without a JSON content type or base64 body", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { proofPhotoUrl: "/api/v1/media/proof/d1/uuid" } }, 201));
    const result = await uploadProofPhoto("d1", {
      uri: "file:///proof.jpg",
      name: "proof.jpg",
      type: "image/jpeg",
    }, { ...auth, idempotencyKey: "upload-key" });
    expect(result.data.proofPhotoUrl).toContain("/media/proof/d1/");
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/media/proof/d1");
    expect(init!.method).toBe("POST");
    const headers = init!.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer jwt");
    expect(headers["Idempotency-Key"]).toBe("upload-key");
    expect(headers["Content-Type"]).toBeUndefined();
    expect(init!.body).toBeInstanceOf(FormData);
  });

  it("loads application zones and posts an idempotent application", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ id: "zone-1", name: "Bole" }] }));
    expect((await listDriverApplicationZones(auth)).data).toEqual([{ id: "zone-1", name: "Bole" }]);
    expect(fetchMock.mock.calls[0]![0]).toBe("http://api.test/api/v1/driver/application/zones");

    fetchMock.mockResolvedValue(jsonResponse({ data: { application: null, documents: [] } }));
    expect((await getDriverApplication(auth)).data.application).toBeNull();
    expect(fetchMock.mock.calls[1]![0]).toBe("http://api.test/api/v1/driver/application");

    fetchMock.mockResolvedValue(jsonResponse({ data: { status: "PENDING" } }, 201));
    await submitDriverApplication({ name: "Driver Name", city: "Addis Ababa", vehicleType: "motorcycle", vehiclePlate: "AA-12345", preferredZoneId: "zone-1", consent: true }, { ...auth, idempotencyKey: "application-key" });
    const [url, init] = fetchMock.mock.calls[2]! as Call;
    expect(url).toBe("http://api.test/api/v1/driver/application");
    expect((init!.headers as Record<string, string>)["Idempotency-Key"]).toBe("application-key");
  });

  it("fetches the bounded earnings window with from/to query params (§8.1.15)", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: {
          from: "2026-11-04T00:00:00.000Z",
          to: "2026-11-04T12:00:00.000Z",
          rule: { driverSharePct: 70, attemptFeeCents: 5_000 },
          totals: {
            completedCount: 1,
            failedAttemptsCount: 0,
            cancelledCount: 0,
            finalPriceTotalCents: 20_600,
            driverTotalCents: 14_420,
            pendingSettlement: true,
          },
          deliveries: [
            {
              deliveryId: "d1",
              code: "AD-20261101-AAAA01",
              status: "COMPLETED",
              placedAt: "2026-11-01T10:00:00.000Z",
              finalPriceCents: 20_600,
              driverShareCents: 14_420,
              basis: "SHARE",
            },
          ],
        },
      }),
    );
    const { data } = await getEarnings(
      "2026-11-04T00:00:00.000Z",
      "2026-11-04T12:00:00.000Z",
      { ...auth },
    );
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe(
      "http://api.test/api/v1/driver/earnings?from=2026-11-04T00%3A00%3A00.000Z&to=2026-11-04T12%3A00%3A00.000Z",
    );
    expect(init!.method).toBe("GET");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer jwt");
    expect(data.totals.pendingSettlement).toBe(true);
    expect(data.deliveries[0]!.driverShareCents).toBe(14_420);
  });

  it("updates the driver's own name via PATCH /me", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { name: "Driver Name", phone: "+251911122334" } }));
    const { data } = await updateMe({ name: "Driver Name" }, { ...auth });
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/me");
    expect(init!.method).toBe("PATCH");
    expect(JSON.parse(init!.body as string)).toEqual({ name: "Driver Name" });
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer jwt");
    expect(data.name).toBe("Driver Name");
  });

  it("reports a delivery issue with an idempotency key", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: {
      id: "incident-1",
      deliveryId: "delivery-1",
      type: "WRONG_ADDRESS",
      issue: "The address is inaccessible",
      status: "OPEN",
      photoUrl: null,
      openedByUserId: "driver-1",
    } }, 201));
    const result = await reportDeliveryIssue("delivery-1", {
      type: "WRONG_ADDRESS",
      description: "The address is inaccessible",
    }, { ...auth, idempotencyKey: "issue-key" });
    expect(result.data.status).toBe("OPEN");
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/deliveries/delivery-1/report-issue");
    expect(init!.method).toBe("POST");
    expect(JSON.parse(init!.body as string)).toEqual({
      type: "WRONG_ADDRESS",
      description: "The address is inaccessible",
    });
    expect((init!.headers as Record<string, string>)["Idempotency-Key"]).toBe("issue-key");
  });

  it("uploads a driver document with multipart metadata", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: "doc1", kind: "drivers_license", status: "PENDING" } }, 201));
    await uploadDriverDocument("drivers_license", {
      uri: "file:///license.jpg",
      name: "license.jpg",
      type: "image/jpeg",
    }, { ...auth, idempotencyKey: "document-key" });
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/media/documents");
    expect(init!.body).toBeInstanceOf(FormData);
    const headers = init!.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBeUndefined();
    expect(headers["Idempotency-Key"]).toBe("document-key");
  });

  it("sends only the uploaded proof reference on /deliver", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: "d1", status: "DELIVERED" } }));
    await advanceDelivery("d1", "deliver", {
      ...auth,
      idempotencyKey: "key-3",
      proofPhotoUrl: "/api/v1/media/proof/d1/00000000-0000-0000-0000-000000000001",
    });
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/deliveries/d1/deliver");
    expect(JSON.parse(init!.body as string)).toEqual({
      proofPhotoUrl: "/api/v1/media/proof/d1/00000000-0000-0000-0000-000000000001",
    });
  });

  it("reads detail/events and builds the role-scoped list query", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { id: "d1", status: "PICKED_UP", problemFlag: false } }),
    );
    const d = await getDelivery("d1", auth);
    // PROBLEM is an overlay flag, never folded into status (§10.1/B12).
    expect(d.data.problemFlag).toBe(false);
    expect((fetchMock.mock.calls[0]![0] as string).endsWith("/api/v1/deliveries/d1")).toBe(true);

    fetchMock.mockResolvedValue(jsonResponse({ data: [] }));
    await getDeliveryEvents("d1", auth);
    expect(fetchMock.mock.calls[1]![0]).toContain("/api/v1/deliveries/d1/events");

    fetchMock.mockResolvedValue(jsonResponse({ data: [] }));
    await listDeliveries({ ...auth, page: 2, limit: 10, status: "IN_TRANSIT" });
    expect(fetchMock.mock.calls[2]![0]).toContain(
      "/api/v1/deliveries?page=2&limit=10&status=IN_TRANSIT",
    );
  });
});

describe("isNetworkError (§21 offline class)", () => {
  it("distinguishes connectivity loss from server rejection", () => {
    expect(isNetworkError(new TypeError("Network request failed"))).toBe(true);
    expect(isNetworkError(new ApiError("CONFLICT", "gone", 409))).toBe(false);
    expect(isNetworkError(new Error("boom"))).toBe(false);
  });
});

describe("newIdempotencyKey", () => {
  it("generates unique keys", () => {
    const a = newIdempotencyKey();
    expect(a).not.toBe(newIdempotencyKey());
    expect(a.length).toBeGreaterThan(8);
  });
});

describe("validators (mirror backend zod schemas)", () => {
  it("accepts phone/OTP shapes the backend accepts", () => {
    expect(isValidPhone("0912345678")).toBe(true);
    expect(isValidPhone("+251911223344")).toBe(true);
    expect(isValidPhone("abc")).toBe(false);
    expect(isValidOtpCode("123456")).toBe(true);
    expect(isValidOtpCode("12345")).toBe(false);
  });
});
