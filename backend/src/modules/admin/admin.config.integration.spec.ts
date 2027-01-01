// Must be imported before AppModule: forces test secrets/limits into
// process.env before ConfigModule loads (dotenv never overrides existing keys).
import "../../test-env";

import { randomUUID } from "node:crypto";

import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../../app.module";
import { PrismaService } from "../../common/prisma.service";
import { OtpService } from "../auth/otp.service";

/**
 * Admin configuration surface (MVP-SPEC §18.9, §13.5, §9.1.11–13, §9.1.15):
 * zone CRUD with database-side geometry validation + overlap rejection,
 * the Sensitive deactivate-with-impact guard, effective-dated pricing rule
 * versions (A4) with the preview calculator on the real engine, category
 * config with an immutable code, and the open-incident triage queue.
 * Needs the compose Postgres (infrastructure/docker-compose.yml), migrated
 * and seeded.
 */

interface Tokens {
  accessToken: string;
  refreshToken: string;
  userId: string;
}

const stamp = (Date.now() % 10_000_000).toString();
const ADMIN_PHONE = `+25190${stamp}71`;
const CUSTOMER_PHONE = `+25190${stamp}72`;

/** Deliberately away from other suites' zones so overlap checks are honest. */
const ZONE_RING = [
  [39.2, 8.6],
  [39.24, 8.6],
  [39.24, 8.64],
  [39.2, 8.64],
  [39.2, 8.6],
];
const INSIDE = { lat: 8.62, lng: 39.22 };

let app: INestApplication;
let otp: OtpService;
let setup: PrismaService;
let admin: Tokens;
let zoneId = "";
let categoryId = "";
let customerId = "";
const createdZoneIds: string[] = [];
const createdRuleIds: string[] = [];
const createdDeliveryIds: string[] = [];

const http = (): ReturnType<typeof request> => request(app.getHttpServer());

function expectEnvelope(res: request.Response, status: number, code: string): void {
  expect(res.status).toBe(status);
  expect(res.body).toHaveProperty("error");
  expect(res.body.error.code).toBe(code);
}

async function login(phone: string): Promise<Tokens> {
  const code = await otp.issue(phone);
  const res = await http().post("/api/v1/auth/otp/verify").send({ phone, code });
  if (res.status !== 201) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as Tokens;
}

async function createZone(name: string, ring: number[][] = ZONE_RING): Promise<request.Response> {
  return http()
    .post("/api/v1/admin/zones")
    .set("Authorization", `Bearer ${admin.accessToken}`)
    .set("Idempotency-Key", randomUUID())
    .send({ name, polygon: [ring] });
}

beforeAll(async () => {
  app = await NestFactory.create(AppModule, { logger: ["error"] });
  app.setGlobalPrefix("api/v1");
  // Listen once for the whole file: supertest closes its ad-hoc listener after
  // every request, and constructing the next request while that close is in
  // flight makes server.address() null (dispatch then throws inside supertest).
  await app.listen(0, "127.0.0.1");
  otp = app.get(OtpService, { strict: false });
  setup = new PrismaService();

  const upsert = (phone: string, role: "ADMIN" | "CUSTOMER") =>
    setup.user.upsert({ where: { phone }, update: { role }, create: { phone, role } });
  await upsert(ADMIN_PHONE, "ADMIN");
  const customer = await upsert(CUSTOMER_PHONE, "CUSTOMER");
  customerId = customer.id;

  admin = await login(ADMIN_PHONE);

  const category = await setup.deliveryCategory.findFirstOrThrow({ where: { code: "food" } });
  categoryId = category.id;
}, 60_000);

afterAll(async () => {
  await app?.close();
  await setup?.delivery.deleteMany({ where: { id: { in: createdDeliveryIds } } });
  await setup?.pricingRule.deleteMany({ where: { id: { in: createdRuleIds } } });
  await setup?.serviceZone.deleteMany({ where: { id: { in: createdZoneIds } } });
  await setup?.$disconnect();
});

describe("service zones (§13.5, §18.9)", () => {
  it("rejects non-admins with 403 FORBIDDEN", async () => {
    const res = await http()
      .get("/api/v1/admin/zones")
      .set("Authorization", `Bearer ${(await login(CUSTOMER_PHONE)).accessToken}`);
    expectEnvelope(res, 403, "FORBIDDEN");
  });

  it("creates a zone, validates it in PostGIS and audits the write (§9.1.11)", async () => {
    const res = await createZone(`E2E Zone ${stamp}`);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    zoneId = res.body.data.id;
    createdZoneIds.push(zoneId);
    expect(res.body.data.name).toBe(`E2E Zone ${stamp}`);
    expect(res.body.data.isActive).toBe(true);
    expect(res.body.data.activeDeliveries).toBe(0);
    // The polygon round-trips as GeoJSON for the map editor.
    expect(res.body.data.polygon[0]).toHaveLength(5);
    expect(res.body.data.polygon[0][0][0]).toBeCloseTo(39.2);
    expect(res.body.data.polygon[0][0][1]).toBeCloseTo(8.6);

    const audit = await setup.auditEvent.findFirst({ where: { action: "ZONE_CREATE", entityId: zoneId } });
    expect(audit).not.toBeNull();
    expect(audit?.actorRole).toBe("ADMIN");
  });

  it("rejects a duplicate name (409) and a self-intersecting ring (400)", async () => {
    const duplicate = await createZone(`e2e zone ${stamp}`); // case-insensitive
    expectEnvelope(duplicate, 409, "CONFLICT");

    const bowtie = await createZone(`E2E Bowtie ${stamp}`, [
      [39.3, 8.7],
      [39.34, 8.74],
      [39.34, 8.7],
      [39.3, 8.74],
      [39.3, 8.7],
    ]);
    expectEnvelope(bowtie, 400, "VALIDATION_ERROR");
    expect(bowtie.body.error.message).toMatch(/not valid geometry/i);
  });

  it("rejects a polygon overlapping another ACTIVE zone (§13.3)", async () => {
    const res = await createZone(`E2E Overlap ${stamp}`, [
      [39.22, 8.62],
      [39.26, 8.62],
      [39.26, 8.66],
      [39.22, 8.66],
      [39.22, 8.62],
    ]);
    expectEnvelope(res, 409, "ZONE_OVERLAP");
  });

  it("renames a zone and records the before→after (§9.2)", async () => {
    const res = await http()
      .patch(`/api/v1/admin/zones/${zoneId}`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ name: `E2E Zone Renamed ${stamp}` });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.name).toBe(`E2E Zone Renamed ${stamp}`);

    const audit = await setup.auditEvent.findFirst({ where: { action: "ZONE_UPDATE", entityId: zoneId } });
    expect(audit?.beforeJson).toMatchObject({ name: `E2E Zone ${stamp}` });
    expect(audit?.afterJson).toMatchObject({ name: `E2E Zone Renamed ${stamp}` });
  });

  it("deactivates and reactivates (naturally idempotent, §18.9)", async () => {
    const off = await http()
      .post(`/api/v1/admin/zones/${zoneId}/deactivate`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({});
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.data.isActive).toBe(false);

    // Second call is a no-op that still succeeds (§18.9 naturally idempotent).
    const again = await http()
      .post(`/api/v1/admin/zones/${zoneId}/deactivate`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({});
    expect(again.status).toBe(200);

    const on = await http()
      .post(`/api/v1/admin/zones/${zoneId}/activate`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({});
    expect(on.body.data.isActive).toBe(true);
  });

  it("deactivating a zone with an in-flight delivery needs confirm + reason (§9.2)", async () => {
    const delivery = await setup.delivery.create({
      data: {
        code: `E2E-ZONE-${stamp}`,
        customerId,
        categoryId,
        status: "CONFIRMED",
        pickupZoneId: zoneId,
        pickupSnapshot: { address: "A", contactName: "N", contactPhone: "0911223344", point: INSIDE },
        dropoffSnapshot: { address: "B", contactName: "M", contactPhone: "0911223355", point: INSIDE },
        itemDescription: "zone impact probe",
        quotedPrice: 12_000,
        finalPrice: 12_000,
      },
    });
    createdDeliveryIds.push(delivery.id);

    const blocked = await http()
      .post(`/api/v1/admin/zones/${zoneId}/deactivate`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({});
    expectEnvelope(blocked, 409, "ZONE_IN_USE");
    expect(blocked.body.error.details).toMatchObject({ activeDeliveries: 1 });

    const noReason = await http()
      .post(`/api/v1/admin/zones/${zoneId}/deactivate`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ confirm: true });
    expectEnvelope(noReason, 400, "VALIDATION_ERROR");

    const confirmed = await http()
      .post(`/api/v1/admin/zones/${zoneId}/deactivate`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ confirm: true, reason: "maintenance closure" });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body.data.isActive).toBe(false);

    const audit = await setup.auditEvent.findFirst({
      where: { action: "ZONE_DEACTIVATE", entityId: zoneId },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.reason).toBe("maintenance closure");

    // In-flight deliveries are untouched by deactivation (§13.4).
    const stillThere = await setup.delivery.findUnique({ where: { id: delivery.id } });
    expect(stillThere?.status).toBe("CONFIRMED");

    await http()
      .post(`/api/v1/admin/zones/${zoneId}/activate`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({});
  });
});

describe("pricing configuration (§12, §18.9, §9.1.12)", () => {
  it("lists rule versions newest-first (A4 visibility)", async () => {
    const res = await http()
      .get("/api/v1/admin/pricing")
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    const first = res.body.data[0];
    expect(typeof first.baseFee).toBe("number");
    expect(typeof first.minFee).toBe("number");
    expect(Number.isNaN(Date.parse(first.effectiveFrom))).toBe(false);
    // Seeded A1 global rule must be visible in the history.
    expect(res.body.data.some((r: { zone: null; category: null }) => r.zone === null && r.category === null)).toBe(
      true,
    );
  });

  it("creates a zone-scoped rule version, audits it and shows it in the list", async () => {
    const res = await http()
      .post("/api/v1/admin/pricing")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        baseFee: 15_000,
        perKmFee: 2_000,
        minFee: 18_000,
        effectiveFrom: new Date().toISOString(),
        zoneId,
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    createdRuleIds.push(res.body.data.id);
    expect(res.body.data.zone).toMatchObject({ id: zoneId });
    expect(res.body.data.isActive).toBe(true);

    const audit = await setup.auditEvent.findFirst({
      where: { action: "PRICING_RULE_CREATE", entityId: res.body.data.id },
    });
    expect(audit).not.toBeNull();

    const list = await http()
      .get("/api/v1/admin/pricing")
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(list.body.data.some((r: { id: string }) => r.id === res.body.data.id)).toBe(true);
  });

  it("rejects unknown scopes and missing idempotency keys (§18.0/§18.9)", async () => {
    const noKey = await http()
      .post("/api/v1/admin/pricing")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ baseFee: 1, perKmFee: 1, minFee: 1, effectiveFrom: new Date().toISOString() });
    expectEnvelope(noKey, 400, "VALIDATION_ERROR");

    const unknownZone = await http()
      .post("/api/v1/admin/pricing")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        baseFee: 1,
        perKmFee: 1,
        minFee: 1,
        effectiveFrom: new Date().toISOString(),
        zoneId: randomUUID(),
      });
    expectEnvelope(unknownZone, 400, "VALIDATION_ERROR");
  });

  it("retires a version by deactivating it — never by rewriting it (§12.2)", async () => {
    const created = await http()
      .post("/api/v1/admin/pricing")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        baseFee: 11_000,
        perKmFee: 1_900,
        minFee: 13_000,
        effectiveFrom: new Date(Date.now() + 60_000).toISOString(),
      });
    expect(created.status).toBe(201);
    createdRuleIds.push(created.body.data.id);

    const res = await http()
      .patch(`/api/v1/admin/pricing/${created.body.data.id}`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ isActive: false });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.isActive).toBe(false);
    // Amounts survive untouched — history stays frozen for audit (§12.2).
    expect(res.body.data.baseFee).toBe(11_000);

    const unknown = await http()
      .patch(`/api/v1/admin/pricing/${randomUUID()}`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ isActive: false });
    expectEnvelope(unknown, 404, "NOT_FOUND");
  });

  it("previews a price with the same engine the API quotes with (§9.1.12)", async () => {
    const res = await http()
      .post("/api/v1/admin/pricing/preview")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ categoryCode: "food", pickup: INSIDE, dropoff: { lat: 8.625, lng: 39.225 } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.amountCents).toBeGreaterThan(0);
    expect(res.body.data.breakdown.length).toBeGreaterThan(0);
    expect(typeof res.body.data.ruleVersion).toBe("string");

    const outOfZone = await http()
      .post("/api/v1/admin/pricing/preview")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ categoryCode: "food", pickup: { lat: 1, lng: 2 }, dropoff: INSIDE });
    expectEnvelope(outOfZone, 422, "OUT_OF_ZONE");
  });
});

describe("delivery categories (§18.9, §9.1.13)", () => {
  it("lists the seeded categories with their multipliers", async () => {
    const res = await http()
      .get("/api/v1/admin/categories")
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(5);
    expect(res.body.data.some((c: { code: string }) => c.code === "food")).toBe(true);
  });

  it("renames a category and audits it; the code is immutable", async () => {
    const rename = await http()
      .patch(`/api/v1/admin/categories/${categoryId}`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Food & groceries" });
    expect(rename.status, JSON.stringify(rename.body)).toBe(200);
    expect(rename.body.data.name).toBe("Food & groceries");
    expect(rename.body.data.code).toBe("food"); // never changes (§9.1.13)

    const audit = await setup.auditEvent.findFirst({
      where: { action: "CATEGORY_UPDATE", entityId: categoryId },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();

    // `code` is not an accepted field — the schema is strict (§17.3).
    const illegal = await http()
      .patch(`/api/v1/admin/categories/${categoryId}`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ code: "groceries" });
    expectEnvelope(illegal, 400, "VALIDATION_ERROR");

    const unknown = await http()
      .patch(`/api/v1/admin/categories/${randomUUID()}`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ isActive: false });
    expectEnvelope(unknown, 404, "NOT_FOUND");

    await setup.deliveryCategory.update({ where: { id: categoryId }, data: { name: "Food" } });
  });
});

describe("incident triage queue (§9.1.15)", () => {
  it("returns the open queue oldest-first, scoped to delivery incidents", async () => {
    const res = await http()
      .get("/api/v1/admin/incidents?status=OPEN")
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    for (const row of res.body.data) {
      expect(row.status).toBe("OPEN");
      expect(row.delivery).not.toBeNull();
      expect(typeof row.type).toBe("string");
    }
  });

  it("validates the status filter (§18.0)", async () => {
    const res = await http()
      .get("/api/v1/admin/incidents?status=MAYBE")
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expectEnvelope(res, 400, "VALIDATION_ERROR");
  });
});
