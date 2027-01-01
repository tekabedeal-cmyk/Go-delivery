import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ConflictException, ForbiddenException } from "@nestjs/common";
import { DeliveryStatus } from "@prisma/client";

import { PrismaService } from "../../common/prisma.service";
import { MediaStorageService } from "../media/media-storage.service";
import { DeliveryStateService } from "./delivery-state.service";

/**
 * §22 integration tests (state machine + seeded Postgres together):
 * atomic status+event writes, rejections with no side effects, the
 * concurrent-accept race (§10.4: exactly one wins), and the COD
 * `codAmount` attestation (§12.4 — no payment rows).
 * Requires the local compose Postgres (infrastructure/docker-compose.yml).
 */

// Fallback matches .env.example; PrismaClient normally loads backend/.env itself.
process.env.DATABASE_URL ??=
  "postgresql://gofoodie:change-me@localhost:5433/gofoodie?schema=public";

const prisma = new PrismaService();
const media = { assertProofPhotoExists: async () => undefined } as unknown as MediaStorageService;
const service = new DeliveryStateService(prisma, media);

const CUSTOMER_PHONE = "+251911000001";
const DRIVER_PHONE = "+251911000002";
const ADMIN_PHONE = "+251911000003";

let customerId = "";
let driverId = "";
let adminId = "";
let categoryId = "";

beforeAll(async () => {
  const category = await prisma.deliveryCategory.findFirstOrThrow();
  categoryId = category.id;
  const customer = await prisma.user.upsert({
    where: { phone: CUSTOMER_PHONE },
    update: {},
    create: { phone: CUSTOMER_PHONE, role: "CUSTOMER" },
  });
  customerId = customer.id;
  const driver = await prisma.user.upsert({
    where: { phone: DRIVER_PHONE },
    update: {},
    create: { phone: DRIVER_PHONE, role: "DRIVER" },
  });
  driverId = driver.id;
  const admin = await prisma.user.upsert({
    where: { phone: ADMIN_PHONE },
    update: {},
    create: { phone: ADMIN_PHONE, role: "ADMIN" },
  });
  adminId = admin.id;
  await prisma.driverProfile.upsert({
    where: { userId: driverId },
    update: {},
    create: {
      userId: driverId,
      name: "Integration Test Driver",
      vehicleType: "motorcycle",
      vehiclePlate: "IT-01",
      status: "APPROVED",
    },
  });
});

afterAll(async () => {
  // Remove only rows this suite created (test isolation, not production data).
  const customer = await prisma.user.findUnique({ where: { phone: CUSTOMER_PHONE } });
  if (customer) {
    const deliveries = await prisma.delivery.findMany({
      where: { customerId: customer.id },
      select: { id: true },
    });
    const ids = deliveries.map((d) => d.id);
    if (ids.length > 0) {
      await prisma.deliveryEvent.deleteMany({ where: { deliveryId: { in: ids } } });
      await prisma.driverAssignment.deleteMany({ where: { deliveryId: { in: ids } } });
      await prisma.delivery.deleteMany({ where: { id: { in: ids } } });
    }
  }
  await prisma.$disconnect();
});

let seq = 0;
async function makeDelivery(status: DeliveryStatus): Promise<string> {
  seq += 1;
  const delivery = await prisma.delivery.create({
    data: {
      code: `IT-${Date.now()}-${seq}`,
      customerId,
      categoryId,
      status,
      pickupSnapshot: { address: "test pickup" },
      dropoffSnapshot: { address: "test dropoff" },
      itemDescription: "test package",
      quotedPrice: 20_600,
      finalPrice: 20_600,
      distanceKm: 4,
    },
  });
  return delivery.id;
}

async function acceptAssignment(deliveryId: string): Promise<void> {
  await prisma.driverAssignment.create({
    data: { deliveryId, driverId, status: "ACCEPTED", source: "AUTO" },
  });
}

async function offerAssignment(deliveryId: string): Promise<void> {
  await prisma.driverAssignment.create({
    data: { deliveryId, driverId, status: "OFFERED", source: "AUTO" },
  });
}

describe("DeliveryStateService against the DB (§10.4 single writer)", () => {
  it("applies status + exactly one DeliveryEvent in one transaction", async () => {
    const id = await makeDelivery("CONFIRMED");
    await acceptAssignment(id);

    const result = await service.transition(id, {
      to: "DRIVER_ASSIGNED",
      actorRole: "DRIVER",
      actorUserId: driverId,
    });
    expect(result.status).toBe("DRIVER_ASSIGNED");

    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { id } });
    expect(delivery.status).toBe("DRIVER_ASSIGNED");
    const events = await prisma.deliveryEvent.findMany({ where: { deliveryId: id } });
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("DRIVER_ASSIGNED");
    expect(events[0]?.actorRole).toBe("DRIVER");
  });

  it("rejection (403 wrong driver) writes nothing", async () => {
    const id = await makeDelivery("CONFIRMED");
    await acceptAssignment(id);

    await expect(
      service.transition(id, {
        to: "DRIVER_ASSIGNED",
        actorRole: "DRIVER",
        actorUserId: "not-the-driver",
      }),
    ).rejects.toThrow(ForbiddenException);

    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { id } });
    expect(delivery.status).toBe("CONFIRMED");
    const events = await prisma.deliveryEvent.count({ where: { deliveryId: id } });
    expect(events).toBe(0);
  });

  it("two concurrent accepts → exactly one wins, one event (§10.4 race)", async () => {
    const id = await makeDelivery("CONFIRMED");
    await offerAssignment(id);

    const attempts = await Promise.allSettled([
      service.transition(id, { to: "DRIVER_ASSIGNED", actorRole: "DRIVER", actorUserId: driverId }),
      service.transition(id, { to: "DRIVER_ASSIGNED", actorRole: "ADMIN", actorUserId: adminId }),
    ]);

    const winners = attempts.filter((a) => a.status === "fulfilled");
    const losers = attempts.filter((a): a is PromiseRejectedResult => a.status === "rejected");
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0]?.reason).toBeInstanceOf(ConflictException);

    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { id } });
    expect(delivery.status).toBe("DRIVER_ASSIGNED");
    const events = await prisma.deliveryEvent.count({ where: { deliveryId: id } });
    expect(events).toBe(1);
  });

  it("full happy path to DELIVERED: deliveredAt set + codAmount metadata (§12.4)", async () => {
    const id = await makeDelivery("CONFIRMED");
    await service.transition(id, {
      to: "DRIVER_ASSIGNED",
      actorRole: "ADMIN",
      actorUserId: adminId,
    });
    await acceptAssignment(id);

    const chain = [
      "DRIVER_EN_ROUTE",
      "ARRIVED_AT_PICKUP",
      "PICKED_UP",
      "IN_TRANSIT",
      "ARRIVED_AT_DROPOFF",
    ] as DeliveryStatus[];
    for (const to of chain) {
      await service.transition(id, { to, actorRole: "DRIVER", actorUserId: driverId });
    }
    const delivered = await service.transition(id, {
      to: "DELIVERED",
      actorRole: "DRIVER",
      actorUserId: driverId,
      proofPhotoUrl: "s3://proof/it.jpg",
    });
    expect(delivered.status).toBe("DELIVERED");

    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { id } });
    expect(delivery.deliveredAt).not.toBeNull();
    expect(delivery.status).toBe("DELIVERED");

    const events = await prisma.deliveryEvent.findMany({ where: { deliveryId: id } });
    // admin commit + 5 chain steps + delivered = 7, exactly one per transition
    expect(events).toHaveLength(7);
    const deliverEvent = events.find((e) => e.type === "DELIVERED");
    const metadata = deliverEvent?.metadataJson as { codAmount?: number; currency?: string };
    expect(metadata.codAmount).toBe(20_600);
    expect(metadata.currency).toBe("ETB");
    // COD is an event attestation only — no payment rows exist (§12.4)
    const anyPaymentTable = await prisma
      .$queryRaw<Array<{ n: string }>>`SELECT to_regclass('public."Payment"')::text AS n`;
    expect(anyPaymentTable[0]?.n).toBeNull();
  });

  it("stale write is rejected after the status moved (STATE_CHANGED)", async () => {
    const id = await makeDelivery("CONFIRMED");
    await offerAssignment(id);
    await service.transition(id, {
      to: "DRIVER_ASSIGNED",
      actorRole: "DRIVER",
      actorUserId: driverId,
    });
    // Replaying the same transition now reads DRIVER_ASSIGNED → no-op 409.
    await expect(
      service.transition(id, { to: "DRIVER_ASSIGNED", actorRole: "DRIVER", actorUserId: driverId }),
    ).rejects.toThrow(ConflictException);
    const events = await prisma.deliveryEvent.count({ where: { deliveryId: id } });
    expect(events).toBe(1);
  });
});
