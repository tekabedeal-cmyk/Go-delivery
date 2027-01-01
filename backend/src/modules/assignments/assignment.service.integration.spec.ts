import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ConflictException, ForbiddenException, BadRequestException } from "@nestjs/common";

import { PrismaService } from "../../common/prisma.service";
import { DeliveryStateService } from "../deliveries/delivery-state.service";
import { MediaStorageService } from "../media/media-storage.service";
import { AssignmentService } from "./assignment.service";

/**
 * §22/§11 integration tests (engine + seeded Postgres together):
 * eligibility filtering (§11.1), B22 ranking (online-toggle coarse fix →
 * Haversine ascending → longest-idle tiebreak), the exclusive 60s/3-driver
 * offer loop (§24 B1/B2 seeds), decline/expiry advancing down the list,
 * the immediate admin watchdog on exhaustion or no-eligible (§24 B3, never
 * silent failure §11.1), and the §18.4 availability endpoint contract.
 * Requires the local compose Postgres (infrastructure/docker-compose.yml).
 *
 * The 1s sweep interval of any booted Nest app elsewhere may also expire
 * rows, so state-settling assertions poll instead of assuming this suite's
 * sweepExpired() was the one that flipped a row.
 */

process.env.DATABASE_URL ??=
  "postgresql://gofoodie:change-me@localhost:5433/gofoodie?schema=public";

const prisma = new PrismaService();
const media = { assertProofPhotoExists: async () => undefined } as unknown as MediaStorageService;
const state = new DeliveryStateService(prisma, media);
const service = new AssignmentService(prisma);

const stamp = (Date.now() % 10_000_000).toString();
const CUSTOMER_PHONE = `+25191${stamp}81`;
const ADMIN_PHONE = `+25191${stamp}82`;
const driverPhones: string[] = [];
const suiteDriverIds: string[] = [];

let customerId = "";
let adminId = "";
let categoryId = "";
let seq = 0;

/** Poll until `check` passes (concurrent sweepers may settle state). */
async function waitFor(check: () => Promise<boolean>, ms = 4_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("condition not met in time");
}

async function makeDriver(
  name: string,
  opts: { online?: boolean; status?: "APPROVED" | "PENDING" } = {},
): Promise<string> {
  const phone = `+25192${stamp}${driverPhones.length}${seq++}`;
  driverPhones.push(phone);
  const user = await prisma.user.create({
    data: { phone, role: "DRIVER" },
  });
  await prisma.driverProfile.create({
    data: {
      userId: user.id,
      name,
      vehicleType: "motorcycle",
      vehiclePlate: `AS-${stamp}-${seq}`,
      status: opts.status ?? "APPROVED",
      isOnline: opts.online ?? true,
    },
  });
  suiteDriverIds.push(user.id);
  return user.id;
}

/**
 * The suite's driver pool accumulates across tests against one shared DB,
 * so every offer-targeting assertion first takes all suite drivers offline
 * except the ones that test reasons about — otherwise ranking assertions
 * become order-dependent on which earlier test created the nearest fix.
 */
async function quiesce(except: string[] = []): Promise<void> {
  await prisma.driverProfile.updateMany({
    where: { userId: { in: suiteDriverIds.filter((id) => !except.includes(id)) } },
    data: { isOnline: false },
  });
}

/** Delivery resting at CONFIRMED with a pickup point near Addis Ababa. */
async function makeDelivery(pickup: { lat: number; lng: number }): Promise<string> {
  seq += 1;
  const delivery = await prisma.delivery.create({
    data: {
      code: `AS-${stamp}-${seq}`,
      customerId,
      categoryId,
      status: "CONFIRMED",
      pickupSnapshot: {
        address: "test pickup",
        contactName: "Test Contact",
        contactPhone: "+251911000001",
        point: pickup,
      },
      dropoffSnapshot: { address: "test dropoff" },
      itemDescription: "test package",
      quotedPrice: 20_600,
      finalPrice: 20_600,
      distanceKm: 4,
    },
  });
  return delivery.id;
}

beforeAll(async () => {
  const category = await prisma.deliveryCategory.findFirstOrThrow();
  categoryId = category.id;
  const customer = await prisma.user.upsert({
    where: { phone: CUSTOMER_PHONE },
    update: {},
    create: { phone: CUSTOMER_PHONE, role: "CUSTOMER" },
  });
  customerId = customer.id;
  const admin = await prisma.user.upsert({
    where: { phone: ADMIN_PHONE },
    update: {},
    create: { phone: ADMIN_PHONE, role: "ADMIN" },
  });
  adminId = admin.id;
});

afterAll(async () => {
  // Remove only rows this suite created (test isolation, not production data).
  const phones = [CUSTOMER_PHONE, ADMIN_PHONE, ...driverPhones];
  const users = await prisma.user.findMany({
    where: { phone: { in: phones } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);
  const mine = await prisma.delivery.findMany({
    where: { customerId, code: { startsWith: `AS-${stamp}-` } },
    select: { id: true },
  });
  const deliveryIds = mine.map((d) => d.id);
  if (deliveryIds.length > 0) {
    await prisma.notification.deleteMany({ where: { deliveryId: { in: deliveryIds } } });
    await prisma.deliveryEvent.deleteMany({ where: { deliveryId: { in: deliveryIds } } });
    await prisma.driverAssignment.deleteMany({ where: { deliveryId: { in: deliveryIds } } });
    await prisma.supportTicket.deleteMany({ where: { deliveryId: { in: deliveryIds } } });
    await prisma.delivery.deleteMany({ where: { id: { in: deliveryIds } } });
  }
  if (userIds.length > 0) {
    await prisma.driverLocation.deleteMany({ where: { driverId: { in: userIds } } });
    await prisma.driverProfile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.serviceZone.deleteMany({ where: { name: { startsWith: "AS Zone" } } });
  await prisma.$disconnect();
});

describe("§11.1 eligibility (server-side, offer time)", () => {
  it("offers the nearest eligible driver; offline/pending/busy are excluded", async () => {
    const pickup = { lat: 9.02, lng: 38.75 };
    const near = await makeDriver("AS near");
    const far = await makeDriver("AS far");
    await makeDriver("AS offline", { online: false });
    await makeDriver("AS pending", { status: "PENDING" });
    const busy = await makeDriver("AS busy");
    // Busy driver holds an active job elsewhere (B8 one-active-job rule).
    const otherDelivery = await makeDelivery(pickup);
    await prisma.driverAssignment.create({
      data: { deliveryId: otherDelivery, driverId: busy, status: "ACCEPTED", source: "ADMIN" },
    });

    await service.recordOnlineFix(near, { lat: 9.021, lng: 38.751 }); // ~0.16 km
    await service.recordOnlineFix(far, { lat: 9.05, lng: 38.78 }); // ~3.7 km
    await quiesce([near, far]);

    const id = await makeDelivery(pickup);
    await service.dispatch(id);

    const offers = await prisma.driverAssignment.findMany({ where: { deliveryId: id } });
    expect(offers).toHaveLength(1);
    expect(offers[0]?.driverId).toBe(near);
    expect(offers[0]?.status).toBe("OFFERED");
    expect(offers[0]?.source).toBe("AUTO");
    expect(offers[0]?.expiresAt).not.toBeNull();

    const events = await prisma.deliveryEvent.findMany({ where: { deliveryId: id } });
    expect(events.map((e) => e.type)).toContain("OFFER_CREATED");
    // Delivery rests at CONFIRMED until a driver accepts (§10.2).
    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { id } });
    expect(delivery.status).toBe("CONFIRMED");

    // §16.1: driver + admin in-app notifications; customer stays quiet (§16).
    const notes = await prisma.notification.findMany({ where: { deliveryId: id } });
    expect(notes.some((n) => n.userId === near && n.eventType === "ASSIGNMENT_OFFER_CREATED")).toBe(true);
    expect(notes.some((n) => n.userId === adminId && n.eventType === "ASSIGNMENT_OFFER_CREATED")).toBe(true);
    expect(notes.some((n) => n.userId === customerId)).toBe(false);
  });

  it("excludes drivers already offered this delivery (§11.2 step 3)", async () => {
    const pickup = { lat: 9.06, lng: 38.79 };
    const d1 = await makeDriver("AS repeat-1");
    const d2 = await makeDriver("AS repeat-2");
    await service.recordOnlineFix(d1, { lat: 9.0601, lng: 38.7901 });
    await service.recordOnlineFix(d2, { lat: 9.0602, lng: 38.7902 });
    await quiesce([d1, d2]);

    const id = await makeDelivery(pickup);
    await service.dispatch(id);
    const first = await prisma.driverAssignment.findFirstOrThrow({ where: { deliveryId: id } });
    expect(first.driverId).toBe(d1);

    // d1 declines → the loop must advance to d2, never back to d1.
    await prisma.driverAssignment.update({
      where: { id: first.id },
      data: { status: "DECLINED", respondedAt: new Date() },
    });
    await service.dispatch(id);

    const offers = await prisma.driverAssignment.findMany({
      where: { deliveryId: id },
      orderBy: { offeredAt: "asc" },
    });
    expect(offers).toHaveLength(2);
    expect(offers[1]?.driverId).toBe(d2);
    expect(offers[1]?.status).toBe("OFFERED");
  });

  it("excludes drivers with an open incident on a delivery they are attached to (B12 approximation)", async () => {
    const pickup = { lat: 9.07, lng: 38.8 };
    const flagged = await makeDriver("AS flagged");
    await service.recordOnlineFix(flagged, { lat: 9.0701, lng: 38.8001 });
    await quiesce([flagged]);

    // Flagged driver is attached to another delivery that has an OPEN ticket.
    const incidentDelivery = await makeDelivery(pickup);
    await prisma.driverAssignment.create({
      data: { deliveryId: incidentDelivery, driverId: flagged, status: "ACCEPTED", source: "ADMIN" },
    });
    await prisma.supportTicket.create({
      data: {
        deliveryId: incidentDelivery,
        openedByUserId: customerId,
        type: "unreachable",
        issue: "customer unreachable",
      },
    });

    const id = await makeDelivery(pickup);
    await service.dispatch(id);

    const offers = await prisma.driverAssignment.findMany({ where: { deliveryId: id } });
    expect(offers.some((o) => o.driverId === flagged)).toBe(false);
  });

  it("respects zone match: a non-matching preferred zone is ineligible", async () => {
    const pickup = { lat: 9.08, lng: 38.81 };
    // Two zones with distinct names (ServiceZone.polygon is PostGIS-only
    // through Prisma, so insert via raw SQL like the app spec does).
    const wkt = "POLYGON((38.6 8.9,38.9 8.9,38.9 9.1,38.6 9.1,38.6 8.9))";
    await prisma.$executeRaw`
      INSERT INTO "ServiceZone" (id, name, polygon, "isActive")
      VALUES (gen_random_uuid()::text, ${`AS Zone A ${stamp}`}, ST_GeomFromText(${wkt}::text, 4326), true)`;
    await prisma.$executeRaw`
      INSERT INTO "ServiceZone" (id, name, polygon, "isActive")
      VALUES (gen_random_uuid()::text, ${`AS Zone B ${stamp}`}, ST_GeomFromText(${wkt}::text, 4326), true)`;
    const zoneA = await prisma.serviceZone.findFirstOrThrow({ where: { name: `AS Zone A ${stamp}` } });
    const zoneB = await prisma.serviceZone.findFirstOrThrow({ where: { name: `AS Zone B ${stamp}` } });

    const match = await makeDriver("AS zone-match");
    const mismatch = await makeDriver("AS zone-mismatch");
    await prisma.driverProfile.update({
      where: { userId: match },
      data: { preferredZoneId: zoneA.id },
    });
    await prisma.driverProfile.update({
      where: { userId: mismatch },
      data: { preferredZoneId: zoneB.id },
    });
    await service.recordOnlineFix(match, { lat: 9.0801, lng: 38.8101 });
    await service.recordOnlineFix(mismatch, { lat: 9.08001, lng: 38.81001 }); // closer!
    await quiesce([match, mismatch]);

    const id = await prisma.delivery.update({
      where: { id: await makeDelivery(pickup) },
      data: { pickupZoneId: zoneA.id },
      select: { id: true },
    }).then((d) => d.id);
    await service.dispatch(id);

    const offers = await prisma.driverAssignment.findMany({ where: { deliveryId: id } });
    expect(offers).toHaveLength(1);
    expect(offers[0]?.driverId).toBe(match);
  });
});

describe("§11.1 ranking (B22 coarse fix → Haversine → longest idle)", () => {
  it("ranks unfixed drivers after all fixed drivers (never uses stale/track rows)", async () => {
    const pickup = { lat: 9.03, lng: 38.755 };
    const fixedFar = await makeDriver("AS fixed-far");
    const unfixedClose = await makeDriver("AS unfixed");
    await quiesce([fixedFar, unfixedClose]);
    await service.recordOnlineFix(fixedFar, { lat: 9.06, lng: 38.78 });
    // TRACK rows (active-delivery intake) must never be used for idle ranking.
    await prisma.$executeRaw`
      INSERT INTO "DriverLocation" (id, "driverId", point, source)
      VALUES (gen_random_uuid()::text, ${unfixedClose}, ST_SetSRID(ST_MakePoint(38.7501, 9.0301), 4326), 'TRACK')`;

    const id = await makeDelivery(pickup);
    await service.dispatch(id);

    const offers = await prisma.driverAssignment.findMany({ where: { deliveryId: id } });
    expect(offers).toHaveLength(1);
    expect(offers[0]?.driverId).toBe(fixedFar);
  });

  it("breaks distance ties by longest idle (never-completed counts as longest)", async () => {
    const pickup = { lat: 9.035, lng: 38.758 };
    const impatient = await makeDriver("AS impatient");
    const patient = await makeDriver("AS patient");
    await quiesce([impatient, patient]);
    // Identical fixes → identical Haversine distance.
    await service.recordOnlineFix(impatient, { lat: 9.0351, lng: 38.7581 });
    await service.recordOnlineFix(patient, { lat: 9.0351, lng: 38.7581 });
    // Impatient driver completed a delivery just now; patient never completed.
    const done = await prisma.delivery.create({
      data: {
        code: `AS-${stamp}-done`,
        customerId,
        categoryId,
        status: "COMPLETED",
        pickupSnapshot: { address: "done pickup" },
        dropoffSnapshot: { address: "done dropoff" },
        itemDescription: "done package",
        quotedPrice: 20_600,
        finalPrice: 20_600,
        deliveredAt: new Date(),
      },
    });
    await prisma.driverAssignment.create({
      data: { deliveryId: done.id, driverId: impatient, status: "ACCEPTED", source: "ADMIN" },
    });

    const id = await makeDelivery(pickup);
    await service.dispatch(id);

    const offers = await prisma.driverAssignment.findMany({ where: { deliveryId: id } });
    expect(offers).toHaveLength(1);
    expect(offers[0]?.driverId).toBe(patient);
  });
});

describe("§11.2 offer loop + §24 B3 watchdog", () => {
  it("expiry advances the loop: EXPIRED row + audit + next offer", async () => {
    const pickup = { lat: 9.04, lng: 38.76 };
    const d1 = await makeDriver("AS expire-1");
    const d2 = await makeDriver("AS expire-2");
    await service.recordOnlineFix(d1, { lat: 9.0401, lng: 38.7601 });
    await service.recordOnlineFix(d2, { lat: 9.0402, lng: 38.7602 });
    await quiesce([d1, d2]);

    const id = await makeDelivery(pickup);
    await service.dispatch(id);
    const first = await prisma.driverAssignment.findFirstOrThrow({
      where: { deliveryId: id, driverId: d1 },
    });
    // Age the offer past its server-side timer (§11.1) — any concurrent
    // sweeper may flip it; assertions wait for the settled state.
    await prisma.driverAssignment.update({
      where: { id: first.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    await service.sweepExpired();

    await waitFor(async () => {
      const rows = await prisma.driverAssignment.findMany({
        where: { deliveryId: id },
        orderBy: { offeredAt: "asc" },
      });
      return rows.length === 2 && rows[0]?.status === "EXPIRED" && rows[1]?.driverId === d2;
    });
    const events = await prisma.deliveryEvent.findMany({ where: { deliveryId: id } });
    expect(events.map((e) => e.type)).toContain("OFFER_EXPIRED");
    // Per-offer expiry notification only — no customer spam (§16 quietness).
    const notes = await prisma.notification.findMany({ where: { deliveryId: id } });
    expect(notes.some((n) => n.userId === d1 && n.eventType === "ASSIGNMENT_OFFER_EXPIRED")).toBe(true);
    expect(notes.some((n) => n.userId === customerId)).toBe(false);
  });

  it("fires the watchdog immediately at the 3-distinct-driver cap; delivery stays CONFIRMED", async () => {
    const pickup = { lat: 9.045, lng: 38.765 };
    const id = await makeDelivery(pickup);
    // Three distinct drivers were AUTO-offered and declined (§24 B2 seed = 3).
    for (const _ of [1, 2, 3]) {
      const driver = await makeDriver("AS capped");
      await prisma.driverAssignment.create({
        data: {
          deliveryId: id,
          driverId: driver,
          status: "DECLINED",
          source: "AUTO",
          respondedAt: new Date(),
        },
      });
    }
    await service.dispatch(id);

    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { id } });
    expect(delivery.status).toBe("CONFIRMED"); // never auto-fails silently (§11.1)
    const events = await prisma.deliveryEvent.findMany({ where: { deliveryId: id } });
    const watchdog = events.find((e) => e.type === "ASSIGNMENT_WATCHDOG");
    expect(watchdog).toBeDefined();
    expect((watchdog?.metadataJson as { reason?: string }).reason).toBe("CAP_EXHAUSTED");
    // No fourth offer was opened.
    const offers = await prisma.driverAssignment.count({ where: { deliveryId: id, status: "OFFERED" } });
    expect(offers).toBe(0);
    // §16.1: urgent admin alert fired immediately.
    await waitFor(async () => {
      const notes = await prisma.notification.findMany({
        where: { deliveryId: id, eventType: "ASSIGNMENT_WATCHDOG" },
      });
      return notes.some((n) => n.userId === adminId);
    });
  });

  it("watchdog is terminal for the automatic loop: later dispatch is a no-op", async () => {
    const pickup = { lat: 9.046, lng: 38.766 };
    const id = await makeDelivery(pickup);
    await prisma.deliveryEvent.create({
      data: {
        deliveryId: id,
        type: "ASSIGNMENT_WATCHDOG",
        fromStatus: "CONFIRMED",
        toStatus: null,
        actorRole: "SYSTEM",
        metadataJson: { reason: "CAP_EXHAUSTED" },
      },
    });
    await service.dispatch(id);
    const offers = await prisma.driverAssignment.count({ where: { deliveryId: id } });
    expect(offers).toBe(0);
    const watchdogs = await prisma.deliveryEvent.count({
      where: { deliveryId: id, type: "ASSIGNMENT_WATCHDOG" },
    });
    expect(watchdogs).toBe(1); // never fires twice for the same delivery
  });

  it("fires NO_ELIGIBLE immediately when no online approved driver exists", async () => {
    const pickup = { lat: 9.047, lng: 38.767 };
    await quiesce(); // every suite driver offline → genuinely no candidate
    const id = await makeDelivery(pickup);
    await service.dispatch(id);
    const events = await prisma.deliveryEvent.findMany({ where: { deliveryId: id } });
    const watchdog = events.find((e) => e.type === "ASSIGNMENT_WATCHDOG");
    expect((watchdog?.metadataJson as { reason?: string }).reason).toBe("NO_ELIGIBLE");
  });

  it("stops offering once a driver accepts (§11.2 step 6 ACCEPT → done)", async () => {
    const pickup = { lat: 9.05, lng: 38.77 };
    const driver = await makeDriver("AS accepter");
    await quiesce([driver]);
    await service.recordOnlineFix(driver, { lat: 9.0501, lng: 38.7701 });

    const id = await makeDelivery(pickup);
    await service.dispatch(id);
    const offer = await prisma.driverAssignment.findFirstOrThrow({
      where: { deliveryId: id, driverId: driver },
    });
    const result = await state.acceptOffer(offer.id, driver);
    expect(result.status).toBe("DRIVER_ASSIGNED");

    // A later dispatch (e.g. from a stale sweep) must not open new offers.
    await service.dispatch(id);
    const offers = await prisma.driverAssignment.count({ where: { deliveryId: id } });
    expect(offers).toBe(1);
  });

  it("admin manual assignment bypasses the offer phase (round-4 direction)", async () => {
    const pickup = { lat: 9.055, lng: 38.775 };
    const driver = await makeDriver("AS manual");
    const id = await makeDelivery(pickup);
    await state.adminAssign(id, driver, adminId);
    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { id } });
    expect(delivery.status).toBe("DRIVER_ASSIGNED");
    const offer = await prisma.driverAssignment.findFirstOrThrow({ where: { deliveryId: id } });
    expect(offer.status).toBe("ACCEPTED");
    expect(offer.source).toBe("ADMIN");
    expect(offer.expiresAt).toBeNull(); // commits have no pending-offer phase
  });
});

describe("§18.4 POST /driver/availability (service contract)", () => {
  it("going online requires an APPROVED profile (403)", async () => {
    const pending = await makeDriver("AS avail-pending", { status: "PENDING", online: false });
    await expect(
      service.setAvailability(pending, true, { lat: 9.0, lng: 38.7 }),
    ).rejects.toThrow(ForbiddenException);
  });

  it("going online without a coarse position is rejected (400, B22/§8.1.4 GPS)", async () => {
    const driver = await makeDriver("AS avail-nopos", { online: false });
    await expect(service.setAvailability(driver, true)).rejects.toThrow(BadRequestException);
  });

  it("going online records the ONLINE_FIX and flips isOnline (idempotent)", async () => {
    const driver = await makeDriver("AS avail-on", { online: false });
    const first = await service.setAvailability(driver, true, { lat: 9.022, lng: 38.752 });
    expect(first.isOnline).toBe(true);
    const again = await service.setAvailability(driver, true, { lat: 9.0221, lng: 38.7521 });
    expect(again.isOnline).toBe(true);

    const profile = await prisma.driverProfile.findUniqueOrThrow({ where: { userId: driver } });
    expect(profile.isOnline).toBe(true);
    const fixes = await prisma.$queryRaw<{ n: string }[]>`
      SELECT count(*)::text AS n FROM "DriverLocation"
      WHERE "driverId" = ${driver} AND source = 'ONLINE_FIX'`;
    expect(Number(fixes[0]?.n)).toBe(2); // one fix per toggle (latest wins in ranking)
  });

  it("an active job pins availability (409, §8.1.4/B8)", async () => {
    const pickup = { lat: 9.09, lng: 38.82 };
    const driver = await makeDriver("AS avail-busy", { online: true });
    const id = await makeDelivery(pickup);
    await prisma.driverAssignment.create({
      data: { deliveryId: id, driverId: driver, status: "ACCEPTED", source: "ADMIN" },
    });
    await expect(service.setAvailability(driver, false)).rejects.toThrow(ConflictException);
    await expect(service.setAvailability(driver, true, { lat: 9.0, lng: 38.7 })).rejects.toThrow(
      ConflictException,
    );
  });

  it("going offline is idempotent and records nothing (§14.2 no idle tracking)", async () => {
    const driver = await makeDriver("AS avail-off", { online: true });
    const before = await prisma.driverLocation.count({ where: { driverId: driver } });
    const first = await service.setAvailability(driver, false);
    expect(first.isOnline).toBe(false);
    const again = await service.setAvailability(driver, false);
    expect(again.isOnline).toBe(false);
    const after = await prisma.driverLocation.count({ where: { driverId: driver } });
    expect(after).toBe(before); // offline toggle never writes a position
  });
});
