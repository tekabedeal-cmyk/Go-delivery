// Must be imported before AppModule: forces test secrets/limits into
// process.env before ConfigModule loads (dotenv never overrides existing keys).
import "./test-env";

import { randomUUID } from "node:crypto";

import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import request from "supertest";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "./app.module";
import { PrismaService } from "./common/prisma.service";
import { OtpService } from "./modules/auth/otp.service";

/**
 * §18 HTTP integration tests (supertest over the real AppModule): one error
 * envelope for every failure (§18.0, no stack leaks §17.4), Bearer auth +
 * refresh rotation (§15), role gates (§15.5), JWT-scoped visibility
 * (§18.5/§7.1.19), idempotent creates + key reuse (§18.0), state-machine
 * 403/409 mappings over HTTP (§10.2/§10.3), and the admin assign → driver
 * chain → completion happy path (§10.1, §18.6). Needs the compose Postgres
 * (infrastructure/docker-compose.yml) with a migrated + seeded DB.
 */

interface Tokens {
  accessToken: string;
  refreshToken: string;
  userId: string;
}

// Per-run coordinates inside the E2E zone polygon (lng/lat box below).
const PICKUP = { lat: 9.02, lng: 38.75 };
const DROPOFF = { lat: 9.03, lng: 38.76 };

let app: INestApplication;
let otp: OtpService;
let setup: PrismaService;

const stamp = (Date.now() % 10_000_000).toString();
// Unique phones per run so "first login registers" (§7.1.3) is always fresh.
const PHONE_A = `+2519${stamp}1`;
const PHONE_B = `+2519${stamp}2`;
const PHONE_DRIVER_A = `+2519${stamp}3`;
const PHONE_DRIVER_B = `+2519${stamp}4`;
const PHONE_DRIVER_C = `+2519${stamp}5`;
const PHONE_DRIVER_REG = `+2519${stamp}8`;
const PHONE_ADMIN = `+2519${stamp}6`;
const ITEM_MARKER = `E2E parcel ${stamp}`;

let tokensA: Tokens;
let tokensB: Tokens;
let tokensDriverA: Tokens;
let tokensDriverB: Tokens;
let tokensDriverC: Tokens;
let tokensAdmin: Tokens;
let driverCId = "";
let quoteToken = "";
let deliveryAId = ""; // created + verified; stays alive for scoping tests
let deliveryACode = "";
let deliveryCancelId = "";
let deliveryChainId = "";
let deliveryChainCode = "";
const createKey = randomUUID(); // create + replay + reuse assertions
const assignKey = randomUUID(); // admin assign + replay assertions

const http = (): ReturnType<typeof request> => request(app.getHttpServer());

/** Asserts the §18.0 envelope: { error: { code, message, details? } }. */
function expectEnvelope(res: request.Response, status: number, code: string): void {
  expect(res.status).toBe(status);
  expect(res.body).toHaveProperty("error");
  expect(res.body.error.code).toBe(code);
  expect(typeof res.body.error.message).toBe("string");
  // §17.4: internals never leave the server.
  expect(res.body.error).not.toHaveProperty("stack");
  expect(res.body).not.toHaveProperty("statusCode");
}

async function login(phone: string): Promise<Tokens> {
  const code = await otp.issue(phone);
  const res = await http().post("/api/v1/auth/otp/verify").send({ phone, code });
  if (res.status !== 201) {
    throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as Tokens;
}

function createBody(qt: string): Record<string, unknown> {
  return {
    categoryCode: "food",
    pickup: {
      address: "Bole Road, Addis Ababa",
      contactName: "Abebe Kebede",
      contactPhone: "+251911122333",
      ...PICKUP,
    },
    dropoff: {
      address: "Piassa, Addis Ababa",
      contactName: "Selamawit Girma",
      contactPhone: "+251911445566",
      ...DROPOFF,
    },
    itemDescription: ITEM_MARKER,
    quoteToken: qt,
  };
}

async function quote(): Promise<{ quoteToken: string; amountCents: number }> {
  const res = await http()
    .post("/api/v1/pricing/quote")
    .send({ categoryCode: "food", pickup: PICKUP, dropoff: DROPOFF });
  if (res.status !== 201) {
    throw new Error(`quote failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data;
}

async function createDelivery(
  token: string,
  qt: string,
  key: string,
): Promise<request.Response> {
  return http()
    .post("/api/v1/deliveries")
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", key)
    .send(createBody(qt));
}

beforeAll(async () => {
  app = await NestFactory.create(AppModule, { logger: ["error"] });
  app.setGlobalPrefix("api/v1");
  await app.init();
  otp = app.get(OtpService, { strict: false });
  setup = new PrismaService();

  // Zones are admin-drawn, never seeded (§9.1.11) — E2E box around the
  // pickup/dropoff above so pricing ST_Contains passes (§13.2).
  const wkt = "POLYGON((38.6 8.9,38.9 8.9,38.9 9.1,38.6 9.1,38.6 8.9))";
  await setup.$executeRaw`
    INSERT INTO "ServiceZone" (id, name, polygon, "isActive")
    VALUES (gen_random_uuid()::text, 'E2E Test Zone', ST_GeomFromText(${wkt}::text, 4326), true)
    ON CONFLICT (name) DO UPDATE SET "isActive" = true`;

  const user = (phone: string, role: "CUSTOMER" | "DRIVER" | "ADMIN") =>
    setup.user.upsert({ where: { phone }, update: { role }, create: { phone, role } });

  const driverA = await user(PHONE_DRIVER_A, "DRIVER");
  const driverB = await user(PHONE_DRIVER_B, "DRIVER");
  const driverC = await user(PHONE_DRIVER_C, "DRIVER");
  driverCId = driverC.id;
  await user(PHONE_B, "CUSTOMER");
  await user(PHONE_ADMIN, "ADMIN");
  for (const [userId, name, status] of [
    [driverA.id, "E2E Driver A", "APPROVED"],
    [driverB.id, "E2E Driver B", "APPROVED"],
    [driverC.id, "E2E Driver C", "PENDING"],
  ] as const) {
    await setup.driverProfile.upsert({
      where: { userId },
      update: { status },
      create: {
        userId,
        name,
        vehicleType: "motorcycle",
        vehiclePlate: `E2E-${userId.slice(-4)}`,
        status,
      },
    });
  }

  // PHONE_A is intentionally NOT pre-created: registration is asserted below.
  tokensB = await login(PHONE_B);
  tokensDriverA = await login(PHONE_DRIVER_A);
  tokensDriverB = await login(PHONE_DRIVER_B);
  tokensDriverC = await login(PHONE_DRIVER_C);
  tokensAdmin = await login(PHONE_ADMIN);
}, 60_000);

afterAll(async () => {
  await app?.close();
  await setup?.$disconnect();
});

describe("auth (§15)", () => {
  it("accepts an OTP request with 202 and the uniform sent envelope", async () => {
    const res = await http().post("/api/v1/auth/otp/request").send({ phone: PHONE_A });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ data: { status: "sent" } });
  });

  it("rejects a wrong OTP with 401 INVALID_OTP", async () => {
    const code = await otp.issue(PHONE_A);
    const wrong = code === "000000" ? "111111" : "000000";
    const res = await http()
      .post("/api/v1/auth/otp/verify")
      .send({ phone: PHONE_A, code: wrong });
    expectEnvelope(res, 401, "INVALID_OTP");
  });

  it("registers the customer on first login and returns a token pair (§7.1.3)", async () => {
    const before = await setup.user.findUnique({ where: { phone: PHONE_A } });
    expect(before).toBeNull();

    const code = await otp.issue(PHONE_A);
    const res = await http().post("/api/v1/auth/otp/verify").send({ phone: PHONE_A, code });
    expect(res.status).toBe(201);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.body.data.refreshToken).toEqual(expect.any(String));
    tokensA = res.body.data as Tokens;

    const after = await setup.user.findUnique({ where: { phone: PHONE_A } });
    expect(after?.role).toBe("CUSTOMER");
    tokensA.userId = after!.id;
  });

  it("registers a distinct driver account through the driver-only OTP flow", async () => {
    const phone = `+2519${stamp}7`;
    const wrongPurpose = await otp.issue(phone);
    const rejected = await http().post("/api/v1/auth/driver/otp/verify").send({ phone, code: wrongPurpose });
    expectEnvelope(rejected, 401, "INVALID_OTP");

    const code = await otp.issue(phone, "DRIVER_REGISTRATION");
    const res = await http().post("/api/v1/auth/driver/otp/verify").send({ phone, code });
    expect(res.status).toBe(201);
    const driver = await setup.user.findUniqueOrThrow({ where: { phone } });
    expect(driver.role).toBe("DRIVER");

    const conflictPhone = `+2518${stamp}7`;
    await setup.user.create({ data: { phone: conflictPhone, role: "CUSTOMER" } });
    const conflictCode = await otp.issue(conflictPhone, "DRIVER_REGISTRATION");
    const conflict = await http().post("/api/v1/auth/driver/otp/verify").send({ phone: conflictPhone, code: conflictCode });
    expectEnvelope(conflict, 401, "INVALID_CREDENTIALS");
  });

  it("rejects missing/garbage/refresh-typed access tokens with 401 (§15.3)", async () => {
    expectEnvelope(await http().get("/api/v1/me"), 401, "UNAUTHORIZED");

    const garbage = await http()
      .get("/api/v1/me")
      .set("Authorization", "Bearer not.a.token");
    expectEnvelope(garbage, 401, "UNAUTHORIZED");

    // Signed with the ACCESS secret but typ:"refresh" — must never authenticate.
    const jwt = app.get(JwtService, { strict: false });
    const refreshTyped = jwt.sign(
      { sub: tokensA.userId, role: "CUSTOMER", typ: "refresh" },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: "15m" },
    );
    const res = await http().get("/api/v1/me").set("Authorization", `Bearer ${refreshTyped}`);
    expectEnvelope(res, 401, "UNAUTHORIZED");
  });

  it("rotates refresh tokens: the old one dies after one use (§15.3)", async () => {
    const first = await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: tokensA.refreshToken });
    expect(first.status).toBe(201);
    expect(first.body.data.refreshToken).toEqual(expect.any(String));

    const replay = await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: tokensA.refreshToken });
    expectEnvelope(replay, 401, "INVALID_TOKEN");

    tokensA = first.body.data as Tokens;
  });

  it("gives uniform 401s for bad admin credentials, then 429 at the login tier cap", async () => {
    // RATE_LIMIT_LOGIN_MAX=2 (test-env): requests 1-2 clear the limiter and
    // fail auth uniformly (§17); request 3 hits the tier cap (§17.5).
    const body = { email: "nobody@example.com", password: "wrong-password-123" };
    const one = await http().post("/api/v1/auth/admin/login").send(body);
    expectEnvelope(one, 401, "INVALID_CREDENTIALS");
    const two = await http().post("/api/v1/auth/admin/login").send(body);
    expectEnvelope(two, 401, "INVALID_CREDENTIALS");
    const three = await http().post("/api/v1/auth/admin/login").send(body);
    expectEnvelope(three, 429, "RATE_LIMITED");
  });
});

describe("error envelope (§18.0)", () => {
  it("wraps unknown routes as 404 NOT_FOUND without internals", async () => {
    const res = await http().get("/api/v1/definitely-not-a-route");
    expectEnvelope(res, 404, "NOT_FOUND");
  });

  it("wraps zod failures as 400 VALIDATION_ERROR with details", async () => {
    const res = await http().post("/api/v1/auth/otp/request").send({});
    expectEnvelope(res, 400, "VALIDATION_ERROR");
    expect(Array.isArray(res.body.error.details)).toBe(true);
    expect(res.body.error.details[0]).toContain("phone");
  });

  it("validates list query params (§18.5)", async () => {
    const res = await http()
      .get("/api/v1/deliveries?page=0")
      .set("Authorization", `Bearer ${tokensA.accessToken}`);
    expectEnvelope(res, 400, "VALIDATION_ERROR");
  });
});

describe("pricing quote (§12, §18.8)", () => {
  it("exposes active categories publicly", async () => {
    const res = await http().get("/api/v1/categories");
    expect(res.status).toBe(200);
    expect(res.body.data.map((c: { code: string }) => c.code)).toContain("food");
  });

  it("computes a binding quote server-side (no client price accepted)", async () => {
    const q = await quote();
    quoteToken = q.quoteToken;
    expect(typeof q.quoteToken).toBe("string");
    // §24 A1 min-fee floor: 120 ETB = 12 000 cents.
    expect(q.amountCents).toBeGreaterThanOrEqual(12_000);
  });

  it("rejects unknown client-supplied fields (§17.3 strict)", async () => {
    const res = await http()
      .post("/api/v1/pricing/quote")
      .send({ categoryCode: "food", pickup: PICKUP, dropoff: DROPOFF, price: 1 });
    expectEnvelope(res, 400, "VALIDATION_ERROR");
    expect(res.body.error.details[0]).toContain("price");
  });

  it("rejects out-of-zone points with 422 OUT_OF_ZONE + pinpointed details (§13.4)", async () => {
    const res = await http()
      .post("/api/v1/pricing/quote")
      .send({ categoryCode: "food", pickup: { lat: 0, lng: 0 }, dropoff: DROPOFF });
    expectEnvelope(res, 422, "OUT_OF_ZONE");
    expect(res.body.error.details).toEqual({ point: "pickup" });
  });
});

describe("delivery create + idempotency (§18.3, §18.0)", () => {
  it("requires Idempotency-Key on creates", async () => {
    const res = await http()
      .post("/api/v1/deliveries")
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .send(createBody(quoteToken));
    expectEnvelope(res, 400, "VALIDATION_ERROR");
    expect(res.body.error.message).toContain("Idempotency-Key");
  });

  it("creates a CONFIRMED delivery from the signed quote (§12.2)", async () => {
    const res = await createDelivery(tokensA.accessToken, quoteToken, createKey);
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe("CONFIRMED");
    expect(res.body.data.code).toMatch(/^AD-\d{8}-[0-9A-F]{6}$/);
    expect(res.body.data.quotedPrice).toBeGreaterThanOrEqual(12_000);
    deliveryAId = res.body.data.id;
    deliveryACode = res.body.data.code;
  });

  it("replays the original response for a repeated key without re-executing", async () => {
    const first = await createDelivery(tokensA.accessToken, quoteToken, createKey);
    const replay = await createDelivery(tokensA.accessToken, quoteToken, createKey);
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);

    const count = await setup.delivery.count({ where: { itemDescription: ITEM_MARKER } });
    expect(count).toBe(1);
  });

  it("rejects the same key from a different user with 409 (§18.0)", async () => {
    const res = await createDelivery(tokensB.accessToken, quoteToken, createKey);
    expectEnvelope(res, 409, "IDEMPOTENCY_KEY_REUSED");
  });

  it("rejects the same key on a different endpoint with 409 (§18.0)", async () => {
    const res = await http()
      .post(`/api/v1/deliveries/${deliveryAId}/cancel`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", createKey)
      .send({ reason: "changed my mind" });
    expectEnvelope(res, 409, "IDEMPOTENCY_KEY_REUSED");
  });

  it("rejects a quote issued for a different route with 409 STALE_QUOTE (§12.2)", async () => {
    const body = createBody(quoteToken);
    const dropoff = body.dropoff as Record<string, unknown>;
    dropoff.lat = 9.13;
    const res = await http()
      .post("/api/v1/deliveries")
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send(body);
    expectEnvelope(res, 409, "STALE_QUOTE");
  });

  it("keeps detail 404 for non-participants, never leaking existence (§7.1.19)", async () => {
    const outsider = await http()
      .get(`/api/v1/deliveries/${deliveryAId}`)
      .set("Authorization", `Bearer ${tokensB.accessToken}`);
    expectEnvelope(outsider, 404, "NOT_FOUND");

    const owner = await http()
      .get(`/api/v1/deliveries/${deliveryAId}`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`);
    expect(owner.status).toBe(200);
    expect(owner.body.data.code).toBe(deliveryACode);
  });

  it("scopes lists by the JWT subject (§18.5)", async () => {
    const asA = await http()
      .get("/api/v1/deliveries")
      .set("Authorization", `Bearer ${tokensA.accessToken}`);
    expect(asA.status).toBe(200);
    expect(asA.body.data.map((d: { code: string }) => d.code)).toContain(deliveryACode);

    const asB = await http()
      .get("/api/v1/deliveries")
      .set("Authorization", `Bearer ${tokensB.accessToken}`);
    expect(asB.status).toBe(200);
    expect(asB.body.data.map((d: { code: string }) => d.code)).not.toContain(deliveryACode);
  });
});

describe("role gates (§15.5)", () => {
  it("blocks a customer from admin assign with 403 FORBIDDEN", async () => {
    const res = await http()
      .post(`/api/v1/admin/deliveries/${deliveryAId}/assign`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ driverId: driverCId });
    expectEnvelope(res, 403, "FORBIDDEN");
  });

  it("blocks a driver from customer-only creates with 403 FORBIDDEN", async () => {
    const res = await http()
      .post("/api/v1/deliveries")
      .set("Authorization", `Bearer ${tokensDriverA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send(createBody(quoteToken));
    expectEnvelope(res, 403, "FORBIDDEN");
  });

  it("blocks a customer from offer actions with 403 FORBIDDEN", async () => {
    const res = await http()
      .post(`/api/v1/offers/${randomUUID()}/accept`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({});
    expectEnvelope(res, 403, "FORBIDDEN");
  });

  it("blocks a customer from the driver phase chain with 403 FORBIDDEN", async () => {
    const res = await http()
      .post(`/api/v1/deliveries/${deliveryAId}/en-route`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({});
    expectEnvelope(res, 403, "FORBIDDEN");
  });

  it("reports a delivery issue idempotently and locks without changing status (§8.1.13)", async () => {
    const q = await quote();
    const created = await createDelivery(tokensA.accessToken, q.quoteToken, randomUUID());
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    const key = randomUUID();
    const report = {
      type: "CUSTOMER_UNREACHABLE",
      description: "Customer did not answer at the pickup point",
    };
    const submit = () => http()
      .post(`/api/v1/deliveries/${id}/report-issue`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", key)
      .send(report);

    const first = await submit();
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({
      deliveryId: id,
      type: report.type,
      issue: report.description,
      status: "OPEN",
    });
    const replay = await submit();
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(first.body.data.id);

    const detail = await http()
      .get(`/api/v1/deliveries/${id}`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.status).toBe("CONFIRMED");
    expect(detail.body.data.problemFlag).toBe(true);

    const resolveKey = randomUUID();
    const resolve = () => http()
      .post(`/api/v1/admin/incidents/${first.body.data.id}/resolve`)
      .set("Authorization", `Bearer ${tokensAdmin.accessToken}`)
      .set("Idempotency-Key", resolveKey)
      .send({ outcome: "cancel", note: "Customer could not be reached" });
    const resolved = await resolve();
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.incident.status).toBe("RESOLVED");
    expect(resolved.body.data.incident.outcome).toBe("cancel");
    expect(resolved.body.data.delivery.status).toBe("CANCELLED");
    expect(resolved.body.data.delivery.problemFlag).toBe(false);
    const replayResolution = await resolve();
    expect(replayResolution.status).toBe(200);
    expect(replayResolution.body.data.incident.id).toBe(first.body.data.id);
  });
});

describe("cancellation (§18.3)", () => {
  it("requires a reason", async () => {
    const q = await quote();
    const created = await createDelivery(tokensA.accessToken, q.quoteToken, randomUUID());
    expect(created.status).toBe(201);
    deliveryCancelId = created.body.data.id;

    const res = await http()
      .post(`/api/v1/deliveries/${deliveryCancelId}/cancel`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({});
    expectEnvelope(res, 400, "VALIDATION_ERROR");
  });

  it("only the owner may cancel: 403 FORBIDDEN for others (§10.2)", async () => {
    const res = await http()
      .post(`/api/v1/deliveries/${deliveryCancelId}/cancel`)
      .set("Authorization", `Bearer ${tokensB.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ reason: "not mine to cancel" });
    expectEnvelope(res, 403, "FORBIDDEN");
  });

  it("owner cancels pre-pickup; the key replays; terminal rows reject with 409 (§10.3)", async () => {
    const key = randomUUID();
    const body = { reason: "plans changed" };
    const ok = await http()
      .post(`/api/v1/deliveries/${deliveryCancelId}/cancel`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", key)
      .send(body);
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe("CANCELLED");

    const replay = await http()
      .post(`/api/v1/deliveries/${deliveryCancelId}/cancel`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", key)
      .send(body);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(ok.body);

    const terminal = await http()
      .post(`/api/v1/deliveries/${deliveryCancelId}/cancel`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ reason: "again" });
    expectEnvelope(terminal, 409, "TERMINAL");
  });

  it("admin assign on the cancelled row hits 409 INVALID_TRANSITION (§18.6)", async () => {
    const res = await http()
      .post(`/api/v1/admin/deliveries/${deliveryCancelId}/assign`)
      .set("Authorization", `Bearer ${tokensAdmin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ driverId: driverCId });
    expectEnvelope(res, 409, "INVALID_TRANSITION");
  });
});

describe("admin assign + driver chain + completion (§10, §18.4, §18.6)", () => {
  it("admin assign rejects unknown/pending drivers with 400/409", async () => {
    const q = await quote();
    const created = await createDelivery(tokensA.accessToken, q.quoteToken, randomUUID());
    expect(created.status).toBe(201);
    deliveryChainId = created.body.data.id;
    deliveryChainCode = created.body.data.code;

    const unknown = await http()
      .post(`/api/v1/admin/deliveries/${deliveryChainId}/assign`)
      .set("Authorization", `Bearer ${tokensAdmin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ driverId: randomUUID() });
    expectEnvelope(unknown, 400, "VALIDATION_ERROR");

    const pending = await http()
      .post(`/api/v1/admin/deliveries/${deliveryChainId}/assign`)
      .set("Authorization", `Bearer ${tokensAdmin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ driverId: driverCId });
    expectEnvelope(pending, 409, "DRIVER_NOT_ELIGIBLE");
  });

  it("assigns an eligible driver idempotently and writes the §9.2 audit row", async () => {
    const assign = await http()
      .post(`/api/v1/admin/deliveries/${deliveryChainId}/assign`)
      .set("Authorization", `Bearer ${tokensAdmin.accessToken}`)
      .set("Idempotency-Key", assignKey)
      .send({ driverId: tokensDriverA.userId });
    expect(assign.status).toBe(201);
    expect(assign.body.data.status).toBe("DRIVER_ASSIGNED");

    const replay = await http()
      .post(`/api/v1/admin/deliveries/${deliveryChainId}/assign`)
      .set("Authorization", `Bearer ${tokensAdmin.accessToken}`)
      .set("Idempotency-Key", assignKey)
      .send({ driverId: tokensDriverA.userId });
    expect(replay.body).toEqual(assign.body);

    const assignments = await setup.driverAssignment.count({
      where: { deliveryId: deliveryChainId, status: "ACCEPTED" },
    });
    expect(assignments).toBe(1);

    const audit = await setup.auditEvent.findFirst({
      where: { entity: "Delivery", entityId: deliveryChainId, action: "DELIVERY_ASSIGN" },
    });
    expect(audit).not.toBeNull();
    expect(audit?.actorRole).toBe("ADMIN");
  });

  it("re-assign hits 409 INVALID_TRANSITION; a busy driver hits 409 DRIVER_BUSY", async () => {
    const again = await http()
      .post(`/api/v1/admin/deliveries/${deliveryChainId}/assign`)
      .set("Authorization", `Bearer ${tokensAdmin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ driverId: tokensDriverA.userId });
    expectEnvelope(again, 409, "INVALID_TRANSITION");

    const q = await quote();
    const other = await createDelivery(tokensA.accessToken, q.quoteToken, randomUUID());
    const busy = await http()
      .post(`/api/v1/admin/deliveries/${other.body.data.id}/assign`)
      .set("Authorization", `Bearer ${tokensAdmin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ driverId: tokensDriverA.userId });
    expectEnvelope(busy, 409, "DRIVER_BUSY");
  });

  it("rejects a non-assigned driver on the chain with 403 DRIVER_NOT_ASSIGNED (§10.3)", async () => {
    const res = await http()
      .post(`/api/v1/deliveries/${deliveryChainId}/en-route`)
      .set("Authorization", `Bearer ${tokensDriverB.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({});
    expectEnvelope(res, 403, "DRIVER_NOT_ASSIGNED");
  });

  it("assigned driver walks the §10.1 chain to DELIVERED with a private uploaded proof photo (MUST §5.1)", async () => {
    for (const step of ["en-route", "arrived", "pickup", "in-transit", "arrived-dropoff"]) {
      const res = await http()
        .post(`/api/v1/deliveries/${deliveryChainId}/${step}`)
        .set("Authorization", `Bearer ${tokensDriverA.accessToken}`)
        .set("Idempotency-Key", randomUUID())
        .send({});
      expect(res.status, `${step} → ${JSON.stringify(res.body)}`).toBe(200);
    }

    const noProof = await http()
      .post(`/api/v1/deliveries/${deliveryChainId}/deliver`)
      .set("Authorization", `Bearer ${tokensDriverA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({});
    expectEnvelope(noProof, 400, "VALIDATION_ERROR");

    const proofBytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#c50" } })
      .jpeg()
      .toBuffer();
    const upload = await http()
      .post(`/api/v1/media/proof/${deliveryChainId}`)
      .set("Authorization", `Bearer ${tokensDriverA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .attach("photo", proofBytes, { filename: "proof.jpg", contentType: "image/jpeg" });
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    const proofPhotoUrl = upload.body.data.proofPhotoUrl as string;
    expect(proofPhotoUrl).toMatch(new RegExp(`^/api/v1/media/proof/${deliveryChainId}/[0-9a-f-]+$`));

    const untrustedReference = await http()
      .post(`/api/v1/deliveries/${deliveryChainId}/deliver`)
      .set("Authorization", `Bearer ${tokensDriverA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ proofPhotoUrl: "https://cdn.example.com/proof.jpg" });
    expectEnvelope(untrustedReference, 409, "INVALID_PROOF_PHOTO");

    const delivered = await http()
      .post(`/api/v1/deliveries/${deliveryChainId}/deliver`)
      .set("Authorization", `Bearer ${tokensDriverA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ proofPhotoUrl });
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    expect(delivered.body.data.status).toBe("DELIVERED");

    const proofId = proofPhotoUrl.split("/").at(-1);
    const proofRead = await http()
      .get(`/api/v1/media/proof/${deliveryChainId}/${proofId}`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`);
    expect(proofRead.status).toBe(200);
    expect(proofRead.headers["content-type"]).toContain("image/jpeg");
    expect(proofRead.body).toEqual(expect.any(Buffer));

    const privateRead = await http()
      .get(`/api/v1/media/proof/${deliveryChainId}/${proofId}`)
      .set("Authorization", `Bearer ${tokensB.accessToken}`);
    expect(privateRead.status).toBe(404);
  });

  it("owner confirms receipt → COMPLETED; events record the full history", async () => {
    const res = await http()
      .post(`/api/v1/deliveries/${deliveryChainId}/confirm`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("COMPLETED");

    const events = await http()
      .get(`/api/v1/deliveries/${deliveryChainId}/events`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`);
    expect(events.status).toBe(200);
    const types = events.body.data.map((e: { type: string }) => e.type);
    for (const expected of [
      "DELIVERY_CONFIRMED",
      "DRIVER_ASSIGNED",
      "DELIVERED",
      "DELIVERY_COMPLETED",
    ]) {
      expect(types).toContain(expected);
    }

    // Terminal: any further driver action is a 409 (§10.3).
    const late = await http()
      .post(`/api/v1/deliveries/${deliveryChainId}/en-route`)
      .set("Authorization", `Bearer ${tokensDriverA.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({});
    expectEnvelope(late, 409, "TERMINAL");
  });
});

describe("driver earnings (§8.1.15, §12.3/§24 A5)", () => {
  it("rejects customers, validates the bounded range, and reports the A5 share for the served delivery", async () => {
    const forbidden = await http()
      .get("/api/v1/driver/earnings")
      .set("Authorization", `Bearer ${tokensA.accessToken}`);
    expectEnvelope(forbidden, 403, "FORBIDDEN");

    const badRange = await http()
      .get("/api/v1/driver/earnings?from=2026-11-04T00:00:00.000Z&to=2026-01-01T00:00:00.000Z")
      .set("Authorization", `Bearer ${tokensDriverA.accessToken}`);
    expectEnvelope(badRange, 400, "VALIDATION_ERROR");

    const from = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const to = new Date().toISOString();
    const res = await http()
      .get(`/api/v1/driver/earnings?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .set("Authorization", `Bearer ${tokensDriverA.accessToken}`);
    expect(res.status).toBe(200);
    const data = res.body.data as {
      rule: { driverSharePct: number; attemptFeeCents: number };
      totals: {
        completedCount: number;
        driverTotalCents: number;
        pendingSettlement: boolean;
      };
      deliveries: Array<{
        deliveryId: string;
        finalPriceCents: number;
        driverShareCents: number;
        basis: string;
        status: string;
      }>;
    };
    // Seeded owner-approved rules (round 9) — never hard-coded.
    expect(data.rule.driverSharePct).toBe(70);
    expect(data.rule.attemptFeeCents).toBe(5_000);
    expect(data.totals.pendingSettlement).toBe(true);

    const line = data.deliveries.find((d) => d.deliveryId === deliveryChainId);
    expect(line).toBeDefined();
    expect(line!.status).toBe("COMPLETED");
    expect(line!.basis).toBe("SHARE");
    expect(line!.driverShareCents).toBe(Math.floor((line!.finalPriceCents * data.rule.driverSharePct) / 100));
    expect(data.totals.completedCount).toBeGreaterThanOrEqual(1);
    expect(data.totals.driverTotalCents).toBeGreaterThanOrEqual(line!.driverShareCents);
  });
});

describe("current profile (§18.2)", () => {
  it("returns the §18.2 shape for the caller", async () => {
    const res = await http()
      .get("/api/v1/me")
      .set("Authorization", `Bearer ${tokensA.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe("CUSTOMER");
    expect(res.body.data.phone).toBe(PHONE_A);
  });

  it("returns driver review and document state for the application flow", async () => {
    const res = await http().get("/api/v1/me").set("Authorization", `Bearer ${tokensDriverC.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.driverStatus).toBe("PENDING");
    expect(res.body.data.docsStatus).toBe("PENDING");
    expect(res.body.data.isOnline).toBe(false);
  });

  it("validates required driver documents and submits the pending application idempotently", async () => {
    const zone = await setup.serviceZone.findFirstOrThrow({ where: { name: "E2E Test Zone" } });
    const phone = PHONE_DRIVER_REG;
    const code = await otp.issue(phone, "DRIVER_REGISTRATION");
    const registration = await http().post("/api/v1/auth/driver/otp/verify").send({ phone, code });
    expect(registration.status).toBe(201);
    const tokens = registration.body.data as Tokens;
    const user = await setup.user.findUniqueOrThrow({ where: { phone } });

    const body = {
      name: "Applicant Driver",
      city: "Addis Ababa",
      vehicleType: "motorcycle",
      vehiclePlate: "AA-12345",
      preferredZoneId: zone.id,
      consent: true,
    };
    const missing = await http()
      .post("/api/v1/driver/application")
      .set("Authorization", `Bearer ${tokens.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send(body);
    expectEnvelope(missing, 400, "VALIDATION_ERROR");
    expect(missing.body.error.message).toContain("Upload an ID");
    expect(await setup.driverProfile.findUnique({ where: { userId: user.id } })).toBeNull();

    const documentBytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#c50" } })
      .jpeg()
      .toBuffer();
    const uploadedDocuments: string[] = [];
    for (const kind of ["id_card", "drivers_license", "vehicle_registration"]) {
      const uploaded = await http()
        .post("/api/v1/media/documents")
        .set("Authorization", `Bearer ${tokens.accessToken}`)
        .set("Idempotency-Key", randomUUID())
        .field("kind", kind)
        .attach("document", documentBytes, { filename: `${kind}.jpg`, contentType: "image/jpeg" });
      expect(uploaded.status, `${kind}: ${JSON.stringify(uploaded.body)}`).toBe(201);
      expect(uploaded.body.data).toMatchObject({ kind, status: "PENDING" });
      uploadedDocuments.push(uploaded.body.data.id as string);
    }
    const ready = await http()
      .get("/api/v1/driver/application")
      .set("Authorization", `Bearer ${tokens.accessToken}`);
    expect(ready.status).toBe(200);
    expect(ready.body.data.documents.map((document: { kind: string }) => document.kind)).toEqual(
      expect.arrayContaining(["id_card", "drivers_license", "vehicle_registration"]),
    );
    expect(await setup.driverProfile.findUnique({ where: { userId: user.id } })).toBeNull();
    const privateDocument = await http()
      .get(`/api/v1/media/documents/${uploadedDocuments[0]}`)
      .set("Authorization", `Bearer ${tokens.accessToken}`);
    expect(privateDocument.status).toBe(200);
    expect(privateDocument.headers["content-type"]).toContain("image/jpeg");
    const otherUserDocument = await http()
      .get(`/api/v1/media/documents/${uploadedDocuments[0]}`)
      .set("Authorization", `Bearer ${tokensA.accessToken}`);
    expectEnvelope(otherUserDocument, 404, "NOT_FOUND");

    const key = randomUUID();
    const submitted = await http()
      .post("/api/v1/driver/application")
      .set("Authorization", `Bearer ${tokens.accessToken}`)
      .set("Idempotency-Key", key)
      .send(body);
    expect(submitted.status).toBe(201);
    expect(submitted.body.data).toMatchObject({ name: body.name, city: body.city, vehicleType: body.vehicleType, vehiclePlate: body.vehiclePlate, preferredZoneId: zone.id, status: "PENDING", docsStatus: "SUBMITTED" });

    const replay = await http()
      .post("/api/v1/driver/application")
      .set("Authorization", `Bearer ${tokens.accessToken}`)
      .set("Idempotency-Key", key)
      .send(body);
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(submitted.body);
    const profile = await setup.driverProfile.findUniqueOrThrow({ where: { userId: user.id } });
    expect(profile.status).toBe("PENDING");
    expect(profile.docsStatus).toBe("SUBMITTED");
    expect(profile.city).toBe("Addis Ababa");
  });

  it("updates name only; phone changes are rejected (§15.3)", async () => {
    const ok = await http()
      .patch("/api/v1/me")
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .send({ name: "E2E Customer" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.name).toBe("E2E Customer");

    const phone = await http()
      .patch("/api/v1/me")
      .set("Authorization", `Bearer ${tokensA.accessToken}`)
      .send({ phone: "+251900000000" });
    expectEnvelope(phone, 400, "VALIDATION_ERROR");
    expect(phone.body.error.message).toContain("admin-assisted");
  });

  it("rejects admin profile edits (seeded admins, §24 C2)", async () => {
    const res = await http()
      .patch("/api/v1/me")
      .set("Authorization", `Bearer ${tokensAdmin.accessToken}`)
      .send({ name: "Not Allowed" });
    expectEnvelope(res, 400, "VALIDATION_ERROR");
  });
});
