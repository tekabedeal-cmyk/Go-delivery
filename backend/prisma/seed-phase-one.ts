/**
 * Local Go Foodie integration fixture: a real restaurant delivery assigned
 * to the local test driver. It is idempotent.
 */
import { AssignmentSource, AssignmentStatus, DeliveryStatus, PrismaClient, UserRole, DriverStatus } from "@prisma/client";

const prisma = new PrismaClient();
const CODE = "GF-DEMO-ORDER";
const DRIVER_PHONE = "+251911000002";
const CUSTOMER_PHONE = "+251939008353";

const pickup = {
  address: "Go Foodie Café & Restaurant, Kaliti, Addis Ababa",
  contactName: "Go Foodie kitchen",
  contactPhone: "+251911000001",
  point: { lat: 8.8743124, lng: 38.8188597 },
};
const dropoff = {
  address: "Koye Feche Condominium, Addis Ababa",
  contactName: "Phase One customer",
  contactPhone: CUSTOMER_PHONE,
  point: { lat: 8.90322, lng: 38.82479 },
};

async function main(): Promise<void> {
  const category = await prisma.deliveryCategory.findUnique({ where: { code: "food" } });
  if (!category) throw new Error("Food category is missing. Run pnpm prisma:seed first.");

  const customer = await prisma.user.upsert({
    where: { phone: CUSTOMER_PHONE },
    update: { role: UserRole.CUSTOMER, status: "ACTIVE" },
    create: {
      phone: CUSTOMER_PHONE,
      role: UserRole.CUSTOMER,
      customerProfile: { create: { name: "Phase One Customer" } },
    },
  });
  await prisma.customerProfile.upsert({
    where: { userId: customer.id },
    update: { name: "Phase One Customer" },
    create: { userId: customer.id, name: "Phase One Customer" },
  });

  const driver = await prisma.user.upsert({
    where: { phone: DRIVER_PHONE },
    update: { role: UserRole.DRIVER, status: "ACTIVE" },
    create: {
      phone: DRIVER_PHONE,
      role: UserRole.DRIVER,
      driverProfile: {
        create: {
          name: "Go Foodie Demo Rider",
          vehicleType: "motorcycle",
          vehiclePlate: "3-AD-10420",
          status: DriverStatus.APPROVED,
          docsStatus: "APPROVED",
          city: "Addis Ababa",
        },
      },
    },
  });
  await prisma.driverProfile.upsert({
    where: { userId: driver.id },
    update: { name: "Go Foodie Demo Rider", vehicleType: "motorcycle", vehiclePlate: "3-GF-10420", status: DriverStatus.APPROVED, docsStatus: "APPROVED", city: "Addis Ababa" },
    create: { userId: driver.id, name: "Go Foodie Demo Rider", vehicleType: "motorcycle", vehiclePlate: "3-GF-10420", status: DriverStatus.APPROVED, docsStatus: "APPROVED", city: "Addis Ababa" },
  });

  const delivery = await prisma.delivery.upsert({
    where: { code: CODE },
    update: {
      status: DeliveryStatus.DRIVER_ASSIGNED,
      pickupSnapshot: pickup,
      dropoffSnapshot: dropoff,
      itemDescription: "Go Foodie special pizza · handle with care",
      notes: "Collect from the Go Foodie kitchen. Keep the pizza box level.",
      quotedPrice: 15904,
      finalPrice: 15904,
      distanceKm: 3.28,
      customerId: customer.id,
      categoryId: category.id,
      confirmedAt: new Date(),
    },
    create: {
      code: CODE,
      customerId: customer.id,
      categoryId: category.id,
      status: DeliveryStatus.DRIVER_ASSIGNED,
      pickupSnapshot: pickup,
      dropoffSnapshot: dropoff,
      itemDescription: "Go Foodie special pizza · handle with care",
      notes: "Collect from the Go Foodie kitchen. Keep the pizza box level.",
      quotedPrice: 15904,
      finalPrice: 15904,
      distanceKm: 3.28,
      confirmedAt: new Date(),
    },
  });
  await prisma.driverAssignment.deleteMany({ where: { deliveryId: delivery.id } });
  await prisma.driverAssignment.create({
    data: { deliveryId: delivery.id, driverId: driver.id, status: AssignmentStatus.ACCEPTED, source: AssignmentSource.ADMIN, respondedAt: new Date() },
  });
  const eventCount = await prisma.deliveryEvent.count({ where: { deliveryId: delivery.id } });
  if (eventCount === 0) {
    await prisma.deliveryEvent.createMany({
      data: [
        { deliveryId: delivery.id, type: "DELIVERY_CONFIRMED", fromStatus: DeliveryStatus.REQUESTED, toStatus: DeliveryStatus.CONFIRMED, actorRole: "SYSTEM" },
        { deliveryId: delivery.id, type: "DRIVER_ASSIGNED", fromStatus: DeliveryStatus.CONFIRMED, toStatus: DeliveryStatus.DRIVER_ASSIGNED, actorUserId: driver.id, actorRole: "ADMIN" },
      ],
    });
  }
  console.log(`Phase One fixture ready: ${CODE} assigned to ${driver.id}`);
}

void main().finally(() => prisma.$disconnect());
