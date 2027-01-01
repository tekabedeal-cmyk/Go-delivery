import { afterEach, describe, expect, it, vi } from "vitest";

import {
  adminLogin,
  apiRequest,
  ApiError,
  createZone,
  listIncidents,
  resolveIncident,
  toApiError,
} from "./api";

/**
 * The dashboard's client mirrors the customer app's §18.0 contract: one
 * error envelope, an Idempotency-Key on every create/irreversible action,
 * a bearer token on every call, and same-origin paths (proxied by the Next
 * rewrite so the API stays CORS-locked). These tests pin that contract.
 */

const BASE = "http://api.test";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("error envelope (§17.4)", () => {
  it("maps the spec envelope onto ApiError with code and details", () => {
    const error = toApiError(409, {
      error: { code: "ZONE_OVERLAP", message: "Polygon overlaps another active zone", details: ["x"] },
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("ZONE_OVERLAP");
    expect(error.status).toBe(409);
    expect(error.details).toEqual(["x"]);
  });

  it("never trusts a non-JSON failure body (proxy HTML)", () => {
    const error = toApiError(502, "<html>bad gateway</html>");
    expect(error.code).toBe("UNKNOWN_ERROR");
    expect(error.status).toBe(502);
  });

  it("throws ApiError from apiRequest on non-2xx", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: { code: "FORBIDDEN", message: "nope" } }, 403)));
    await expect(apiRequest("/admin/zones", { baseUrl: BASE })).rejects.toMatchObject({
      code: "FORBIDDEN",
      status: 403,
    });
  });
});

describe("request shape (§18.0)", () => {
  it("prefixes /api/v1 and sends the bearer token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await apiRequest("/admin/zones", { baseUrl: BASE, accessToken: "tok-123" });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/v1/admin/zones`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-123");
  });

  it("carries Idempotency-Key on a create (§18.0)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }, 201));
    vi.stubGlobal("fetch", fetchMock);

    await createZone(
      { name: "Bole", polygon: [[[38.7, 9.0], [38.75, 9.0], [38.7, 9.05], [38.7, 9.0]]] },
      { baseUrl: BASE, accessToken: "tok-123" },
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe(`${BASE}/api/v1/admin/zones`);
    expect(init.method).toBe("POST");
    expect(headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("sends Idempotency-Key on incident resolution too", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal("fetch", fetchMock);

    await resolveIncident("inc-1", "resume", "handled", { baseUrl: BASE, accessToken: "tok" });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBeTruthy();
  });

  it("encodes the status filter on the queue (§9.1.15)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await listIncidents("OPEN", { baseUrl: BASE, accessToken: "tok" });

    expect((fetchMock.mock.calls[0] as [string, RequestInit])[0]).toBe(
      `${BASE}/api/v1/admin/incidents?status=OPEN`,
    );
  });
});

describe("admin login (§9.1.1)", () => {
  it("posts the seeded email/password pair and unwraps data", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ data: { accessToken: "a", refreshToken: "r", userId: "u" } }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tokens = await adminLogin("ops@gofoodie.test", "a-very-long-password", { baseUrl: BASE });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/v1/auth/admin/login`);
    expect(JSON.parse(init.body as string)).toEqual({
      email: "ops@gofoodie.test",
      password: "a-very-long-password",
    });
    expect(tokens.accessToken).toBe("a");
  });
});
