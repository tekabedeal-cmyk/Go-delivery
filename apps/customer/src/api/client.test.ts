import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  cancelDelivery,
  confirmReceipt,
  createDelivery,
  getCategories,
  getDelivery,
  getDeliveryEvents,
  getMe,
  getQuote,
  isNetworkError,
  isValidOtpCode,
  isValidPhone,
  listDeliveries,
  newIdempotencyKey,
  requestOtp,
  updateMe,
  verifyOtp,
} from "./client";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Call = [string, RequestInit | undefined];

describe("apiRequest", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the phone to /api/v1/auth/otp/request without a token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { status: "SENT" } }));
    const res = await requestOtp("0912345678", { baseUrl: "http://api.test" });
    expect(res.data).toEqual({ status: "SENT" });
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/auth/otp/request");
    expect(init!.method).toBe("POST");
    const headers = init!.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers.Authorization).toBeUndefined();
    expect(JSON.parse(init!.body as string)).toEqual({ phone: "0912345678" });
  });

  it("throws ApiError with code from the error envelope", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: "INVALID_OTP",
            message: "Wrong code",
            details: ["attempts left: 2"],
          },
        },
        400,
      ),
    );

    try {
      await verifyOtp("0912345678", "123456", { baseUrl: "http://api.test" });
      expect.unreachable("verifyOtp must reject on non-2xx");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.code).toBe("INVALID_OTP");
      expect(apiErr.status).toBe(400);
      expect(apiErr.message).toBe("Wrong code");
      expect(apiErr.details).toEqual(["attempts left: 2"]);
    }
  });

  it("falls back to UNKNOWN_ERROR when the body is not the §17.4 envelope", async () => {
    fetchMock.mockResolvedValue(new Response("<html>bad gateway</html>", { status: 502 }));
    await expect(requestOtp("0912345678", { baseUrl: "http://api.test" })).rejects.toMatchObject({
      code: "UNKNOWN_ERROR",
      status: 502,
    });
  });

  it("sends Idempotency-Key when provided (create/cancel/confirm)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: "d1" } }));
    const opts = { baseUrl: "http://api.test", accessToken: "jwt", idempotencyKey: "key-1" };
    await createDelivery(
      {
        categoryCode: "document",
        pickup: { address: "A", contactName: "N", contactPhone: "0911223344", lat: 1, lng: 2 },
        dropoff: { address: "B", contactName: "M", contactPhone: "0911223355", lat: 3, lng: 4 },
        itemDescription: "Docs",
        quoteToken: "tok",
      },
      opts,
    );
    let init = fetchMock.mock.calls[0]![1]!;
    let headers = init.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("key-1");
    expect(headers.Authorization).toBe("Bearer jwt");

    fetchMock.mockResolvedValue(jsonResponse({ data: { id: "d1" } }));
    await cancelDelivery("d1", "Too late", opts);
    init = fetchMock.mock.calls[1]![1]!;
    headers = init.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("key-1");
    expect(JSON.parse(init.body as string)).toEqual({ reason: "Too late" });

    fetchMock.mockResolvedValue(jsonResponse({ data: { id: "d1" } }));
    await confirmReceipt("d1", opts);
    init = fetchMock.mock.calls[2]![1]!;
    headers = init.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("key-1");
  });

  it("omits the header on reads and builds the pagination query", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [] }));
    await listDeliveries({ baseUrl: "http://api.test", accessToken: "jwt", page: 2, limit: 5 });
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toContain("/api/v1/deliveries?page=2&limit=5");
    expect((init!.headers as Record<string, string>)["Idempotency-Key"]).toBeUndefined();
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer jwt");
  });

  it("fetches quote (POST) and categories (GET)", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: {
          quoteToken: "t",
          amountCents: 100,
          distanceKm: 1,
          breakdown: [],
          expiresAt: "",
          currency: "ETB",
        },
      }),
    );
    const q = await getQuote(
      { categoryCode: "document", pickup: { lat: 1, lng: 2 }, dropoff: { lat: 3, lng: 4 } },
      { baseUrl: "http://api.test" },
    );
    expect(q.data.amountCents).toBe(100);
    const quoteCall = fetchMock.mock.calls[0]! as Call;
    expect(quoteCall[0]).toBe("http://api.test/api/v1/pricing/quote");
    expect(quoteCall[1]!.method).toBe("POST");

    fetchMock.mockResolvedValue(jsonResponse({ data: [] }));
    await getCategories({ baseUrl: "http://api.test" });
    const catCall = fetchMock.mock.calls[1]! as Call;
    expect(catCall[0]).toBe("http://api.test/api/v1/categories");
    expect(catCall[1]!.method).toBe("GET");

    fetchMock.mockResolvedValue(
      jsonResponse({ data: { id: "d1", status: "CONFIRMED", problemFlag: false, events: [] } }),
    );
    const d = await getDelivery("d1", { baseUrl: "http://api.test", accessToken: "jwt" });
    expect(d.data.status).toBe("CONFIRMED");
    // problemFlag is an overlay flag, never folded into status (§10.1/B12)
    expect(d.data.problemFlag).toBe(false);
    const detailCall = fetchMock.mock.calls[2]! as Call;
    expect(detailCall[0]).toBe("http://api.test/api/v1/deliveries/d1");

    fetchMock.mockResolvedValue(jsonResponse({ data: [] }));
    await getDeliveryEvents("d1", { baseUrl: "http://api.test", accessToken: "jwt" });
    const eventsCall = fetchMock.mock.calls[3]! as Call;
    expect(eventsCall[0]).toBe("http://api.test/api/v1/deliveries/d1/events");
  });

  it("filters the history list by one exact status (§18.5 `status?`)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [] }));
    await listDeliveries({
      baseUrl: "http://api.test",
      accessToken: "jwt",
      page: 1,
      status: "COMPLETED",
    });
    const [url] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/deliveries?page=1&status=COMPLETED");
  });

  it("reads the §18.2 profile with the caller's own token", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: {
          id: "u1",
          role: "CUSTOMER",
          name: "Abebe Kebede",
          phone: "+251911223344",
          email: null,
          status: "ACTIVE",
          driverStatus: null,
          isOnline: null,
        },
      }),
    );
    const res = await getMe({ baseUrl: "http://api.test", accessToken: "jwt" });
    expect(res.data.name).toBe("Abebe Kebede");
    expect(res.data.driverStatus).toBeNull();
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/me");
    expect(init!.method).toBe("GET");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer jwt");
    expect((init!.headers as Record<string, string>)["Idempotency-Key"]).toBeUndefined();
  });

  it("updates the name only — PATCH /me with {name} (§15.3 phone is fixed)", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: {
          id: "u1",
          role: "CUSTOMER",
          name: "New Name",
          phone: "+251911223344",
          email: null,
          status: "ACTIVE",
          driverStatus: null,
          isOnline: null,
        },
      }),
    );
    const res = await updateMe("New Name", { baseUrl: "http://api.test", accessToken: "jwt" });
    expect(res.data.name).toBe("New Name");
    const [url, init] = fetchMock.mock.calls[0]! as Call;
    expect(url).toBe("http://api.test/api/v1/me");
    expect(init!.method).toBe("PATCH");
    expect(JSON.parse(init!.body as string)).toEqual({ name: "New Name" });
  });
});

describe("isNetworkError (§21 offline class)", () => {
  it("distinguishes connectivity loss from server rejection", () => {
    expect(isNetworkError(new TypeError("Network request failed"))).toBe(true);
    expect(isNetworkError(new ApiError("SERVER", "boom", 500))).toBe(false);
    expect(isNetworkError(new DOMException("Aborted", "AbortError"))).toBe(false);
    expect(isNetworkError(new Error("boom"))).toBe(false);
  });
});

describe("newIdempotencyKey", () => {
  it("generates unique keys", () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThan(8);
  });
});

describe("validators (mirror auth.controller zod schemas)", () => {
  it("accepts 7–15 digit phones with optional +", () => {
    expect(isValidPhone("0912345678")).toBe(true);
    expect(isValidPhone("+251912345678")).toBe(true);
    expect(isValidPhone("251912345678")).toBe(true);
    expect(isValidPhone("123")).toBe(false);
    expect(isValidPhone("09 123 456 78")).toBe(false);
    expect(isValidPhone("abcdefghij")).toBe(false);
  });

  it("validates six-digit OTP codes", () => {
    expect(isValidOtpCode("123456")).toBe(true);
    expect(isValidOtpCode("12345")).toBe(false);
    expect(isValidOtpCode("abcdef")).toBe(false);
  });
});