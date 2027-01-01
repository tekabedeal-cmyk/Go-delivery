import type {
  Delivery,
  DeliveryEvent,
  EarningsSummary,
  Me,
  Offer,
  RequestOptions,
} from "../api/client";

const now = () => new Date().toISOString();

/**
 * Test-only service boundary. The driver begins at Tulu Dimtu Main Toll Plaza
 * (Square); Go Foodie is the restaurant pickup anchor.
 */
export const TULU_DIMTU_TEST_START = {
  lat: 8.86273,
  lng: 38.82661,
  address: "Tulu Dimtu Main Toll Plaza (Square), Addis Ababa",
} as const;

export const GO_FOODIE_TEST_LOCATION = {
  lat: 8.8709479,
  lng: 38.8111549,
  address: "Go Foodie Café & Restaurant, Kaliti, Addis Ababa",
} as const;
export const GO_FOODIE_TEST_RADIUS_KM = 5;

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const radians = Math.PI / 180;
  const latDelta = (b.lat - a.lat) * radians;
  const lngDelta = (b.lng - a.lng) * radians;
  const value = Math.sin(latDelta / 2) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(lngDelta / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(value));
}

function assertWithinPhaseOneTestRadius(delivery: Delivery): Delivery {
  const fromGoFoodie = haversineKm(GO_FOODIE_TEST_LOCATION, delivery.dropoff.point);
  const fromTuluDimtu = haversineKm(TULU_DIMTU_TEST_START, delivery.dropoff.point);
  if (fromGoFoodie > GO_FOODIE_TEST_RADIUS_KM || fromTuluDimtu > GO_FOODIE_TEST_RADIUS_KM) {
    throw new Error(
      `${delivery.code} falls outside the ${GO_FOODIE_TEST_RADIUS_KM} km Go Foodie test radius`,
    );
  }
  return delivery;
}

let profile: Me = {
  id: "local-driver-preview",
  role: "DRIVER",
  name: "Demo Rider",
  phone: "+251900000000",
  email: null,
  status: "ACTIVE",
  driverStatus: "APPROVED",
  isOnline: false,
  docsStatus: "APPROVED",
};

const activeDelivery: Delivery = assertWithinPhaseOneTestRadius({
  id: "demo-active-001",
  code: "GF-DEMO-1042",
  status: "DRIVER_ASSIGNED",
  problemFlag: false,
  categoryId: "food",
  itemDescription: "Go Foodie special pizza · handle with care",
  notes: "Collect from the Go Foodie kitchen. Keep the pizza box level.",
  quotedPrice: 18600,
  finalPrice: 18600,
  distanceKm: 3.28,
  pickup: {
    address: "Go Foodie Café & Restaurant, Kaliti, Addis Ababa",
    contactName: "Go Foodie kitchen",
    contactPhone: "+251 91••• 6640",
    point: { lat: GO_FOODIE_TEST_LOCATION.lat, lng: GO_FOODIE_TEST_LOCATION.lng },
  },
  dropoff: {
    address: "Koye Feche Condominium, Addis Ababa",
    contactName: "Sara T.",
    contactPhone: "+251 91••• 8182",
    point: { lat: 8.90322, lng: 38.82479 },
  },
  proofPhotoUrl: null,
  placedAt: new Date(Date.now() - 23 * 60_000).toISOString(),
  confirmedAt: new Date(Date.now() - 22 * 60_000).toISOString(),
  deliveredAt: null,
  cancelledAt: null,
  cancellationReason: null,
});

const completedDelivery: Delivery = assertWithinPhaseOneTestRadius({
  ...activeDelivery,
  id: "demo-completed-001",
  code: "GF-DEMO-1038",
  status: "COMPLETED",
  itemDescription: "Go Foodie chicken wraps and fresh juice",
  finalPrice: 15200,
  distanceKm: 2.51,
  dropoff: {
    ...activeDelivery.dropoff,
    address: "Bole Atlas, Addis Ababa",
    point: { lat: 8.8815, lng: 38.8405 },
  },
  placedAt: new Date(Date.now() - 26 * 60 * 60_000).toISOString(),
  confirmedAt: new Date(Date.now() - 26 * 60 * 60_000 + 60_000).toISOString(),
  deliveredAt: new Date(Date.now() - 25 * 60 * 60_000).toISOString(),
});

const failedDelivery: Delivery = assertWithinPhaseOneTestRadius({
  ...completedDelivery,
  id: "demo-failed-001",
  code: "GF-DEMO-1031",
  status: "FAILED",
  itemDescription: "Go Foodie special ful breakfast order",
  finalPrice: 12000,
  distanceKm: 3.65,
  dropoff: {
    ...activeDelivery.dropoff,
    address: "Kirkos, Addis Ababa",
    point: { lat: 8.858, lng: 38.79 },
  },
  placedAt: new Date(Date.now() - 5 * 24 * 60 * 60_000).toISOString(),
  deliveredAt: null,
});

const deliveries = [activeDelivery, completedDelivery, failedDelivery];
const events = new Map<string, DeliveryEvent[]>([
  [activeDelivery.id, [
    event("DELIVERY_CONFIRMED", "CONFIRMED"),
    event("DRIVER_ASSIGNED", "DRIVER_ASSIGNED"),
  ]],
  [completedDelivery.id, [
    event("DELIVERY_CONFIRMED", "CONFIRMED", 26 * 60),
    event("DRIVER_ASSIGNED", "DRIVER_ASSIGNED", 25 * 60 + 50),
    event("DELIVERED", "DELIVERED", 25 * 60 + 5),
    event("DELIVERY_COMPLETED", "COMPLETED", 25 * 60),
  ]],
  [failedDelivery.id, [event("DELIVERY_FAILED", "FAILED", 5 * 24 * 60)]],
]);

function event(type: string, toStatus: Delivery["status"], minutesAgo = 0): DeliveryEvent {
  return {
    id: `event-${type}-${minutesAgo}`,
    type,
    fromStatus: null,
    toStatus,
    actorRole: "DRIVER",
    metadata: null,
    createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  };
}

function earnings(): EarningsSummary {
  const lines = [
    { deliveryId: completedDelivery.id, code: completedDelivery.code, status: "COMPLETED" as const, placedAt: completedDelivery.placedAt, finalPriceCents: 15200, driverShareCents: 10640, basis: "SHARE" as const },
    { deliveryId: failedDelivery.id, code: failedDelivery.code, status: "FAILED" as const, placedAt: failedDelivery.placedAt, finalPriceCents: 12000, driverShareCents: 5000, basis: "ATTEMPT_FEE" as const },
  ];
  return {
    from: new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString(),
    to: now(),
    rule: { driverSharePct: 70, attemptFeeCents: 5000 },
    totals: { completedCount: 1, failedAttemptsCount: 1, cancelledCount: 0, finalPriceTotalCents: 27200, driverTotalCents: 15640, pendingSettlement: true },
    deliveries: lines,
  };
}

const phaseStatus: Record<string, { status: Delivery["status"]; event: string }> = {
  "en-route": { status: "DRIVER_EN_ROUTE", event: "DRIVER_EN_ROUTE" },
  arrived: { status: "ARRIVED_AT_PICKUP", event: "ARRIVED_AT_PICKUP" },
  pickup: { status: "PICKED_UP", event: "PICKED_UP" },
  "in-transit": { status: "IN_TRANSIT", event: "IN_TRANSIT" },
  "arrived-dropoff": { status: "ARRIVED_AT_DROPOFF", event: "ARRIVED_AT_DROPOFF" },
  deliver: { status: "DELIVERED", event: "DELIVERED" },
};

/** Local preview transport. It is reached only from the development demo flag. */
export async function demoRequest<T>(path: string, options: RequestOptions): Promise<T> {
  const method = options.method ?? "GET";
  const cleanPath = path.split("?")[0] ?? path;

  if (cleanPath === "/me" && method === "GET") return { data: profile } as T;
  if (cleanPath === "/me" && method === "PATCH") {
    profile = { ...profile, name: (options.body as { name?: string } | undefined)?.name ?? profile.name };
    return { data: profile } as T;
  }
  if (cleanPath === "/driver/availability") {
    profile = { ...profile, isOnline: Boolean((options.body as { online?: boolean } | undefined)?.online) };
    return { data: { isOnline: profile.isOnline } } as T;
  }
  if (cleanPath === "/driver/offers") return { data: [] as Offer[] } as T;
  if (cleanPath === "/deliveries") return { data: deliveries } as T;
  if (cleanPath === "/driver/earnings") return { data: earnings() } as T;
  if (cleanPath === "/driver/application/zones") return { data: [{ id: "bole", name: "Bole" }, { id: "akaki", name: "Akaki Kality" }] } as T;
  if (cleanPath === "/driver/application" && method === "GET") {
    return { data: { application: { name: profile.name ?? "Demo Rider", city: "Addis Ababa", vehicleType: "motorcycle", vehiclePlate: "3-AD-10420", preferredZoneId: "bole", status: "APPROVED", docsStatus: "APPROVED" }, documents: [{ kind: "id_card", status: "APPROVED" }, { kind: "drivers_license", status: "APPROVED" }, { kind: "vehicle_registration", status: "APPROVED" }] } } as T;
  }
  if (cleanPath.startsWith("/media/")) return { data: { proofPhotoUrl: "demo://proof-photo", id: "demo-document", kind: "document", status: "APPROVED" } } as T;

  const deliveryMatch = cleanPath.match(/^\/deliveries\/([^/]+)(?:\/(events|en-route|arrived|pickup|in-transit|arrived-dropoff|deliver|report-issue))?$/);
  if (deliveryMatch) {
    const delivery = deliveries.find((item) => item.id === deliveryMatch[1]);
    const action = deliveryMatch[2];
    if (!delivery) throw new Error("Demo delivery not found");
    if (!action) return { data: delivery } as T;
    if (action === "events") return { data: events.get(delivery.id) ?? [] } as T;
    if (action === "report-issue") {
      delivery.problemFlag = true;
      return { data: { id: "demo-incident", deliveryId: delivery.id, type: "OTHER", issue: "Demo report", status: "OPEN", photoUrl: null, openedByUserId: profile.id } } as T;
    }
    const transition = phaseStatus[action];
    if (transition) {
      delivery.status = transition.status;
      if (transition.status === "DELIVERED") {
        delivery.proofPhotoUrl = "demo://proof-photo";
        delivery.deliveredAt = now();
      }
      const timeline = events.get(delivery.id) ?? [];
      events.set(delivery.id, [...timeline, event(transition.event, transition.status)]);
      return { data: delivery } as T;
    }
  }

  return { data: { ok: true } } as T;
}
