/**
 * Live end-to-end smoke run (MVP-SPEC §18): boots the REAL AppModule on
 * 127.0.0.1:3100 and drives it over HTTP using the customer app's own code:
 *
 *   - apps/customer/src/api/client.ts            (otp, quote, create, tracking)
 *   - apps/customer/src/wizard/wizard-state.ts   (the exact reducer + effects)
 *   - apps/customer/src/tracking/tracking-view-model.ts (what the screen renders)
 *   - apps/driver/src/api/client.ts               (otp, availability, offers, §10.1 chain)
 *   - apps/driver/src/jobs/job-view-model.ts      (§8.3 one-next-action the screen renders)
 *   - apps/driver/src/jobs/offer-model.ts         (§8.1.5 server-driven countdown)
 *
 * The only in-process shortcut is OtpService.issue(): codes are hashed per
 * row (§15.1), so a separate process cannot read them back. Everything else
 * goes over real HTTP through fetch.
 *
 * Phase 6 walks the full §10.1 lifecycle through the REAL driver endpoints
 * (availability → offer → accept → chain → deliver → customer confirm) using
 * the driver app's own client and asserting its §8.3 view-model at every
 * state, plus the decline path (§8.2 / §11.2 re-offer).
 *
 * Recommended run (widened rate limits — this script makes ~25 std-tier
 * calls from 127.0.0.1 in one pass; rate limiting itself is unit-tested):
 *   RATE_LIMIT_STD_MAX=1000 npx tsx scripts/smoke-client.ts
 *
 * Run:  cd backend && npx tsx scripts/smoke-client.ts
 * Exit: 0 = all checks passed, 1 = at least one failure.
 */
import { NestFactory } from "@nestjs/core";

import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/common/prisma.service";
import { OtpService } from "../src/modules/auth/otp.service";

import { ApiError } from "../../apps/customer/src/api/client";
import {
  cancelDelivery,
  confirmReceipt,
  createDelivery,
  getDelivery,
  getDeliveryEvents,
  getQuote,
  listDeliveries,
  newIdempotencyKey,
  requestOtp,
  verifyOtp,
} from "../../apps/customer/src/api/client";
import {
  initialWizardState,
  loadCategories,
  requestQuote,
  submitDelivery,
  validateStep,
  wizardReducer,
  type WizardAction,
  type WizardState,
} from "../../apps/customer/src/wizard/wizard-state";
import { buildTrackingViewModel, shouldContinuePolling } from "../../apps/customer/src/tracking/tracking-view-model";
import {
  ApiError as DriverApiError,
  acceptOffer,
  advanceDelivery,
  declineOffer,
  getMe as driverGetMe,
  listOffers as driverListOffers,
  requestOtp as driverRequestOtp,
  setAvailability,
  verifyOtp as driverVerifyOtp,
} from "../../apps/driver/src/api/client";
import type { DriverPhase, Offer as DriverOffer } from "../../apps/driver/src/api/client";
import { jobView } from "../../apps/driver/src/jobs/job-view-model";
import { offerCountdown } from "../../apps/driver/src/jobs/offer-model";

const PORT = 3100;
const BASE = `http://127.0.0.1:${PORT}`;

let failures = 0;
let checks = 0;

function check(name: string, cond: boolean, extra = ""): void {
  checks += 1;
  if (cond) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function expectApiError(
  name: string,
  fn: () => Promise<unknown>,
  wantStatus?: number,
): Promise<void> {
  try {
    await fn();
    check(name, false, "expected ApiError, but call succeeded");
  } catch (err) {
    // Both apps ship their own (structurally identical) ApiError class.
    if (err instanceof ApiError || err instanceof DriverApiError) {
      const status = err.status;
      check(
        name,
        wantStatus === undefined || status === wantStatus,
        `status ${status}, code ${err.code}`,
      );
    } else {
      check(name, false, `not an ApiError: ${String(err)}`);
    }
  }
}

async function main(): Promise<void> {
  // ---- Phase 1: boot the real server --------------------------------------
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn"] });
  app.setGlobalPrefix("api/v1");
  await app.listen(PORT, "127.0.0.1");
  const otp = app.get(OtpService, { strict: false });
  const prisma = app.get(PrismaService, { strict: false });
  console.log(`Booted real API on ${BASE}`);

  // Zones are admin-drawn, never seeded (§9.1.11) — box around the smoke
  // pickup/dropoff so pricing ST_Contains passes (§13.2).
  const wkt = "POLYGON((38.6 8.9,38.9 8.9,38.9 9.1,38.6 9.1,38.6 8.9))";
  await prisma.$executeRaw`
    INSERT INTO "ServiceZone" (id, name, polygon, "isActive")
    VALUES (gen_random_uuid()::text, 'SMOKE Test Zone', ST_GeomFromText(${wkt}::text, 4326), true)
    ON CONFLICT (name) DO UPDATE SET "isActive" = true`;

  const stamp = String(Date.now() % 10_000_000).padStart(7, "0");
  const PHONE_A = `+2519${stamp}1`;
  const PHONE_B = `+2519${stamp}2`;
  const PICKUP_POINT = { lat: 9.02, lng: 38.75 };
  const DROPOFF_POINT = { lat: 9.03, lng: 38.76 };

  // ---- Phase 2: auth through the client ------------------------------------
  console.log("\n[auth §15]");
  const otpRes = await requestOtp(PHONE_A, { baseUrl: BASE });
  check("requestOtp → uniform SENT envelope", otpRes.data.status !== undefined);

  const code = await otp.issue(PHONE_A);
  await expectApiError(
    "wrong OTP → ApiError INVALID_OTP",
    () => verifyOtp(PHONE_A, code === "999999" ? "999998" : "999999", { baseUrl: BASE }),
    401,
  );

  const tokensA = await verifyOtp(PHONE_A, code, { baseUrl: BASE });
  check(
    "verify OTP → TokenPair (C1-shaped)",
    Boolean(tokensA.data.accessToken && tokensA.data.refreshToken && tokensA.data.userId),
  );

  // ---- Phase 3: wizard flow with the real reducer + effects ----------------
  console.log("\n[wizard §7 steps 6–11]");
  let state: WizardState = initialWizardState();
  const dispatch = (action: WizardAction): void => {
    state = wizardReducer(state, action);
  };

  await loadCategories(dispatch, { baseUrl: BASE });
  check("loadCategories → seeded categories", state.categories.length >= 1);
  check(
    "category 'food' available",
    state.categories.some((c) => c.code === "food"),
  );

  dispatch({ type: "PATCH_CATEGORY", categoryCode: "food" });
  check("step 6 gate: category picked", validateStep(state, 6).ok);

  dispatch({
    type: "PATCH_ENDPOINT",
    endpoint: "pickup",
    patch: {
      address: "Bole, Addis Ababa",
      contactName: "Smoke Test A",
      contactPhone: "0911223344",
      point: PICKUP_POINT,
    },
  });
  check("step 7 gate: valid pickup", validateStep(state, 7).ok);

  // negative gate: bad phone must fail validation
  const badState: WizardState = {
    ...state,
    draft: {
      ...state.draft,
      pickup: { ...state.draft.pickup, contactPhone: "12345" },
    },
  };
  check("step 7 gate rejects a bad phone", !validateStep(badState, 7).ok);

  dispatch({
    type: "PATCH_ENDPOINT",
    endpoint: "dropoff",
    patch: {
      address: "Piassa, Addis Ababa",
      contactName: "Smoke Test B",
      contactPhone: "+251911445566",
      point: DROPOFF_POINT,
    },
  });
  check("step 8 gate: valid dropoff", validateStep(state, 8).ok);

  dispatch({ type: "PATCH_ITEM", itemDescription: "Smoke parcel" });
  dispatch({ type: "PATCH_NOTES", notes: "live smoke run" });
  check("step 9 gate: item described", validateStep(state, 9).ok);
  check("step 10 blocked before quote", !validateStep(state, 10).ok);

  const cancelQuote = requestQuote(state, dispatch, { baseUrl: BASE });
  await sleep(1600);
  cancelQuote();
  check("server quote received", state.quote !== null);
  if (state.quote) {
    check("quote is server-owned (ETB, cents, breakdown)", state.quote.currency === "ETB" && state.quote.amountCents > 0 && state.quote.breakdown.length > 0);
    check("quote meets A1 minimum (≥ 12000 cents)", state.quote.amountCents >= 12_000, String(state.quote.amountCents));
    check("signed quote token present", state.quote.quoteToken.length > 10);
  }
  check("step 10 gate: quote present", validateStep(state, 10).ok);

  const preState = state;
  const delivery = await submitDelivery(state, dispatch, { accessToken: tokensA.data.accessToken }, { baseUrl: BASE });
  check("submitDelivery → delivery created", delivery !== null);
  if (!delivery) throw new Error("create failed — cannot continue");

  check("created status is CONFIRMED (§18.5 auto-confirm)", delivery.status === "CONFIRMED");
  check("delivery carries a human code", typeof delivery.code === "string" && delivery.code.length > 0);
  check("endpoint snapshots persisted", delivery.pickup.address.includes("Bole") && delivery.dropoff.address.includes("Piassa"));
  check("wizard phase → created", state.phase.kind === "created");

  // §18.0: replaying the SAME logical attempt (same key + payload) must not
  // duplicate. preState keeps the original idempotency key.
  const replay = await submitDelivery(preState, dispatch, { accessToken: tokensA.data.accessToken }, { baseUrl: BASE });
  check(
    "idempotent replay → same delivery id (§18.0)",
    replay !== null && replay.id === delivery.id,
    `first=${delivery.id} replay=${replay?.id ?? "null"}`,
  );

  // ---- Phase 4: tracking through the view-model ----------------------------
  console.log("\n[tracking §21 / §7.2]");
  const detail = await getDelivery(delivery.id, { baseUrl: BASE, accessToken: tokensA.data.accessToken });
  check("getDelivery → matches created delivery", detail.data.id === delivery.id);

  const eventsRes = await getDeliveryEvents(delivery.id, { baseUrl: BASE, accessToken: tokensA.data.accessToken });
  check("events timeline non-empty (§6 auditability)", eventsRes.data.length >= 1);

  const listRes = await listDeliveries({ baseUrl: BASE, accessToken: tokensA.data.accessToken, page: 1, limit: 10 });
  check(
    "listDeliveries contains the new delivery",
    Array.isArray(listRes.data) && listRes.data.some((d) => d.id === delivery.id),
  );

  let vm = buildTrackingViewModel({
    delivery: detail.data,
    events: eventsRes.data,
    lastFetchError: null,
    hasLoaded: true,
    lastUpdated: new Date().toISOString(),
  });
  check("view-model status = CONFIRMED", vm.status === "CONFIRMED", vm.status);
  check("view-model label matches server status", vm.label.length > 0);
  check("pre-pickup → cancel allowed (§7.2)", vm.canCancel === true);
  check("not delivered → no receipt confirmation", vm.canConfirmReceipt === false);
  check("healthy load → not blocked, no banner", vm.blocked === false && vm.banner === null);

  // offline class: transport failure with prior load → stale banner + queue flag
  const offlineVm = buildTrackingViewModel({
    delivery: detail.data,
    events: eventsRes.data,
    lastFetchError: new TypeError("Network request failed"),
    hasLoaded: true,
    lastUpdated: new Date().toISOString(),
  });
  check("offline class: stale banner + queued retry, not blocked",
    offlineVm.blocked === false && offlineVm.shouldQueueRetry === true && offlineVm.banner !== null);

  // ---- Phase 5: authorization scoping + mutations --------------------------
  console.log("\n[authorization + mutations]");
  await requestOtp(PHONE_B, { baseUrl: BASE });
  const codeB = await otp.issue(PHONE_B);
  const tokensB = await verifyOtp(PHONE_B, codeB, { baseUrl: BASE });
  check("second customer registered", tokensB.data.userId !== tokensA.data.userId);

  await expectApiError(
    "non-participant getDelivery → 404 (§18.5 scoping)",
    () => getDelivery(delivery.id, { baseUrl: BASE, accessToken: tokensB.data.accessToken }),
    404,
  );

  const cancelled = await cancelDelivery(delivery.id, "Smoke test cancel", {
    baseUrl: BASE,
    accessToken: tokensA.data.accessToken,
    idempotencyKey: newIdempotencyKey(),
  });
  check("cancel pre-pickup → CANCELLED with reason", cancelled.data.status === "CANCELLED" && cancelled.data.cancellationReason === "Smoke test cancel");

  const afterCancel = await getDeliveryEvents(delivery.id, { baseUrl: BASE, accessToken: tokensA.data.accessToken });
  check("cancel written to event timeline", afterCancel.data.some((e) => e.toStatus === "CANCELLED"));

  vm = buildTrackingViewModel({
    delivery: cancelled.data,
    events: afterCancel.data,
    lastFetchError: null,
    hasLoaded: true,
    lastUpdated: new Date().toISOString(),
  });
  check("cancelled → label + no cancel button", vm.status === "CANCELLED" && vm.canCancel === false);

  await expectApiError(
    "confirm receipt off-DELIVERED → 4xx (§7.1.17)",
    () => confirmReceipt(delivery.id, {
      baseUrl: BASE,
      accessToken: tokensA.data.accessToken,
      idempotencyKey: newIdempotencyKey(),
    }),
  );

  // ---- Phase 6: full §10.1 lifecycle through the real driver endpoints ----
  console.log("\n[lifecycle §11.1 offer loop → §10.1 chain → §7.1.17 confirm]");

  // Driver-side calls go through the DRIVER app's own client (Phase 3) —
  // same code the screens use — with its view-models asserted alongside.
  const vmOf = async (id: string): Promise<ReturnType<typeof buildTrackingViewModel>> => {
    const det = await getDelivery(id, { baseUrl: BASE, accessToken: tokensA.data.accessToken });
    return buildTrackingViewModel({
      delivery: det.data,
      events: [],
      lastFetchError: null,
      hasLoaded: true,
      lastUpdated: new Date().toISOString(),
    });
  };

  // Driver: seeded as APPROVED, logs in through the driver client, goes
  // online with a GPS fix (§8.1.4/B22 — the only position it may rank by).
  const PHONE_D = `+2519${stamp}3`;
  const driverUser = await prisma.user.upsert({
    where: { phone: PHONE_D },
    update: { role: "DRIVER" },
    create: { phone: PHONE_D, role: "DRIVER" },
  });
  await prisma.driverProfile.upsert({
    where: { userId: driverUser.id },
    update: { status: "APPROVED", isOnline: false },
    create: {
      userId: driverUser.id,
      name: "Smoke Driver",
      vehicleType: "motorcycle",
      vehiclePlate: `SMOKE-${driverUser.id.slice(-4)}`,
      status: "APPROVED",
    },
  });
  await driverRequestOtp(PHONE_D, { baseUrl: BASE });
  const codeD = await otp.issue(PHONE_D);
  const tokensD = await driverVerifyOtp(PHONE_D, codeD, { baseUrl: BASE });
  check("driver registered + logged in", tokensD.data.userId === driverUser.id);

  // §8.1.2: the gate the driver screens route on.
  const meBefore = await driverGetMe({ baseUrl: BASE, accessToken: tokensD.data.accessToken });
  check(
    "driver /me → role DRIVER + gate fields (§8.1.2)",
    meBefore.data.role === "DRIVER" &&
      meBefore.data.driverStatus === "APPROVED" &&
      meBefore.data.isOnline === false,
    JSON.stringify(meBefore.data),
  );

  await setAvailability(true, PICKUP_POINT, {
    baseUrl: BASE,
    accessToken: tokensD.data.accessToken,
  });
  const meOnline = await driverGetMe({ baseUrl: BASE, accessToken: tokensD.data.accessToken });
  check(
    "driver online with GPS fix → visible on /me (§8.1.4/B22)",
    meOnline.data.isOnline === true,
    JSON.stringify(meOnline.data),
  );
  // The offer goes exclusively to the top-ranked ONLINE driver (§11.1), so
  // stale rows left online by a previous run of this script (or another
  // suite) must not steal it — this run owns the online-driver precondition.
  await prisma.driverProfile.updateMany({
    where: { userId: { not: driverUser.id }, isOnline: true },
    data: { isOnline: false },
  });

  // New delivery: create dispatches the offer loop post-commit (§11.2).
  const q2 = await getQuote(
    { categoryCode: "food", pickup: PICKUP_POINT, dropoff: DROPOFF_POINT },
    { baseUrl: BASE },
  );
  const d2 = await createDelivery(
    {
      categoryCode: "food",
      pickup: {
        address: "Bole, Addis Ababa",
        contactName: "Smoke Test A",
        contactPhone: "0911223344",
        lat: PICKUP_POINT.lat,
        lng: PICKUP_POINT.lng,
      },
      dropoff: {
        address: "Piassa, Addis Ababa",
        contactName: "Smoke Test B",
        contactPhone: "+251911445566",
        lat: DROPOFF_POINT.lat,
        lng: DROPOFF_POINT.lng,
      },
      itemDescription: "Smoke lifecycle parcel",
      quoteToken: q2.data.quoteToken,
    },
    {
      baseUrl: BASE,
      accessToken: tokensA.data.accessToken,
      idempotencyKey: newIdempotencyKey(),
    },
  );
  check("second delivery → CONFIRMED (offer loop dispatched on create)", d2.data.status === "CONFIRMED");

  let offer: DriverOffer | null = null;
  for (let i = 0; i < 10 && !offer; i++) {
    const rows = (await driverListOffers({ baseUrl: BASE, accessToken: tokensD.data.accessToken }))
      .data;
    offer = rows.find((o) => o.delivery.code === d2.data.code) ?? null;
    if (!offer) await sleep(200);
  }
  check("engine offered the job to the online driver (§11.1/B22)", offer !== null);
  if (!offer) throw new Error("no offer surfaced — cannot continue lifecycle");
  const offered = offer;

  // §8.1.5: everything the offer sheet renders plus the server-owned timer
  // (the client never hard-codes 60s — it counts down what the row says).
  const offerTimer = offerCountdown(offered.expiresAt, Date.now());
  check(
    "offer sheet payload + server countdown (§8.1.5)",
    offered.delivery.pickup.address.length > 0 &&
      offered.delivery.dropoff.address.length > 0 &&
      typeof offered.delivery.finalPrice === "number" &&
      typeof offered.delivery.distanceKm === "number" &&
      offered.delivery.category?.code === "food" &&
      offered.delivery.pickup.contactPhone.includes("***") &&
      offered.delivery.dropoff.contactPhone.includes("***") &&
      offerTimer.expired === false &&
      (offerTimer.secondsLeft ?? 0) > 0,
    JSON.stringify({ delivery: offered.delivery, offerTimer }),
  );

  const acceptKey = newIdempotencyKey();
  const accepted = await acceptOffer(offered.id, {
    baseUrl: BASE,
    accessToken: tokensD.data.accessToken,
    idempotencyKey: acceptKey,
  });
  check(
    "driver accept → DRIVER_ASSIGNED",
    accepted.data.status === "DRIVER_ASSIGNED",
    JSON.stringify(accepted.data),
  );
  const replayAccept = await acceptOffer(offered.id, {
    baseUrl: BASE,
    accessToken: tokensD.data.accessToken,
    idempotencyKey: acceptKey,
  });
  check(
    "accept replay (same key) → original response (§18.4 first-accept-wins)",
    replayAccept.data.id === accepted.data.id && replayAccept.data.status === "DRIVER_ASSIGNED",
    JSON.stringify(replayAccept.data),
  );

  vm = await vmOf(d2.data.id);
  check(
    "assigned → label 'Driver assigned' + cancel still allowed (§7.2)",
    vm.status === "DRIVER_ASSIGNED" && vm.label === "Driver assigned" && vm.canCancel === true,
    `${vm.status}/${vm.label}/cancel=${vm.canCancel}`,
  );

  // The §10.1 chain — each step asserted from the DRIVER app's own §8.3
  // view-model (the exact label/action the screen offers right now) before
  // firing it through the driver client, then from what the CUSTOMER sees
  // after the server confirms.
  const chain: Array<
    [DriverPhase, string, boolean, string, string, "pickup" | "dropoff" | null]
  > = [
    ["en-route", "DRIVER_EN_ROUTE", true, "Driver is on the way to pickup", "Navigate to pickup", "pickup"],
    ["arrived", "ARRIVED_AT_PICKUP", true, "Driver has arrived at pickup", "I've arrived", null],
    ["pickup", "PICKED_UP", false, "Picked up", "Confirm pickup", null],
    ["in-transit", "IN_TRANSIT", false, "On the way to the drop-off", "Navigate to drop-off", "dropoff"],
    ["arrived-dropoff", "ARRIVED_AT_DROPOFF", false, "Driver has arrived at the drop-off", "Arrived at drop-off", null],
  ];
  for (const [step, want, wantCancel, wantLabel, driverLabel, wantMaps] of chain) {
    const before = await getDelivery(d2.data.id, {
      baseUrl: BASE,
      accessToken: tokensA.data.accessToken,
    });
    const view = jobView(before.data);
    check(
      `driver §8.3 action at ${before.data.status} → "${driverLabel}"`,
      view.label === driverLabel &&
        view.phase === step &&
        view.opensMaps === wantMaps &&
        view.kind !== "locked",
      `${view.kind}/${view.label}/${view.phase}/${String(view.opensMaps)}`,
    );

    const r = await advanceDelivery(d2.data.id, step, {
      baseUrl: BASE,
      accessToken: tokensD.data.accessToken,
      idempotencyKey: newIdempotencyKey(),
    });
    check(`driver ${step} → ${want}`, r.data.status === want, JSON.stringify(r.data));
    vm = await vmOf(d2.data.id);
    check(
      `customer sees ${want} (label + cancel=${wantCancel})`,
      vm.status === want && vm.label === wantLabel && vm.canCancel === wantCancel,
      `${vm.status}/${vm.label}/cancel=${vm.canCancel}`,
    );
  }

  // Proof photo MUST (§5.1): the §8.3 action at ARRIVED_AT_DROPOFF is the
  // one screen that refuses to fire without a captured photo.
  const arrivedView = jobView({ status: "ARRIVED_AT_DROPOFF", problemFlag: false });
  check(
    "driver §8.3 at ARRIVED_AT_DROPOFF → 'Confirm delivery' + photo required",
    arrivedView.label === "Confirm delivery" &&
      arrivedView.requiresProofPhoto === true &&
      arrivedView.phase === "deliver",
    `${arrivedView.label}/${String(arrivedView.requiresProofPhoto)}`,
  );

  await expectApiError(
    "deliver without proof → 400 (MUST §5.1)",
    () =>
      advanceDelivery(d2.data.id, "deliver", {
        baseUrl: BASE,
        accessToken: tokensD.data.accessToken,
        idempotencyKey: newIdempotencyKey(),
      }),
    400,
  );

  const deliveredR = await advanceDelivery(d2.data.id, "deliver", {
    baseUrl: BASE,
    accessToken: tokensD.data.accessToken,
    idempotencyKey: newIdempotencyKey(),
    proofPhotoUrl: "https://cdn.example.com/proof.jpg",
  });
  check(
    "deliver with proof → DELIVERED",
    deliveredR.data.status === "DELIVERED",
    JSON.stringify(deliveredR.data),
  );
  check(
    "driver §8.3 at DELIVERED → done (back to home)",
    jobView(deliveredR.data).kind === "done",
    jobView(deliveredR.data).kind,
  );

  vm = await vmOf(d2.data.id);
  check(
    "DELIVERED → receipt confirmation enabled (§7.2)",
    vm.status === "DELIVERED" && vm.label === "Delivered" && vm.canConfirmReceipt === true && vm.canCancel === false,
    `${vm.status}/${vm.label}/confirm=${vm.canConfirmReceipt}`,
  );

  const completed = await confirmReceipt(d2.data.id, {
    baseUrl: BASE,
    accessToken: tokensA.data.accessToken,
    idempotencyKey: newIdempotencyKey(),
  });
  check("customer confirm receipt → COMPLETED (§7.1.17)", completed.data.status === "COMPLETED");

  const finalEvents = await getDeliveryEvents(d2.data.id, {
    baseUrl: BASE,
    accessToken: tokensA.data.accessToken,
  });
  const eventTypes = finalEvents.data.map((e) => e.type);
  check(
    "event history carries the full §10.1 audit trail",
    ["DELIVERY_CONFIRMED", "DRIVER_ASSIGNED", "DELIVERED", "DELIVERY_COMPLETED"].every((t) =>
      eventTypes.includes(t),
    ),
    eventTypes.join(","),
  );

  const d2final = await getDelivery(d2.data.id, { baseUrl: BASE, accessToken: tokensA.data.accessToken });
  vm = buildTrackingViewModel({
    delivery: d2final.data,
    events: finalEvents.data,
    lastFetchError: null,
    hasLoaded: true,
    lastUpdated: new Date().toISOString(),
  });
  check(
    "COMPLETED → terminal: no actions, polling stops",
    vm.status === "COMPLETED" &&
      vm.label === "Completed" &&
      vm.canCancel === false &&
      vm.canConfirmReceipt === false &&
      shouldContinuePolling(d2final.data, 0) === false,
    `${vm.status}/${vm.label}`,
  );

  await expectApiError(
    "post-terminal driver action → 409 (§10.3)",
    () =>
      advanceDelivery(d2.data.id, "en-route", {
        baseUrl: BASE,
        accessToken: tokensD.data.accessToken,
        idempotencyKey: newIdempotencyKey(),
      }),
    409,
  );

  // ---- §8.2 / §11.2 decline path (the offer's other half) -----------------
  const q3 = await getQuote(
    { categoryCode: "food", pickup: PICKUP_POINT, dropoff: DROPOFF_POINT },
    { baseUrl: BASE },
  );
  const d3 = await createDelivery(
    {
      categoryCode: "food",
      pickup: {
        address: "Bole, Addis Ababa",
        contactName: "Smoke Test A",
        contactPhone: "0911223344",
        lat: PICKUP_POINT.lat,
        lng: PICKUP_POINT.lng,
      },
      dropoff: {
        address: "Piassa, Addis Ababa",
        contactName: "Smoke Test B",
        contactPhone: "+251911445566",
        lat: DROPOFF_POINT.lat,
        lng: DROPOFF_POINT.lng,
      },
      itemDescription: "Smoke decline parcel",
      quoteToken: q3.data.quoteToken,
    },
    {
      baseUrl: BASE,
      accessToken: tokensA.data.accessToken,
      idempotencyKey: newIdempotencyKey(),
    },
  );
  check("third delivery → CONFIRMED (offer loop dispatched)", d3.data.status === "CONFIRMED");

  let offer3: DriverOffer | null = null;
  for (let i = 0; i < 10 && !offer3; i++) {
    const rows = (await driverListOffers({ baseUrl: BASE, accessToken: tokensD.data.accessToken }))
      .data;
    offer3 = rows.find((o) => o.delivery.code === d3.data.code) ?? null;
    if (!offer3) await sleep(200);
  }
  check("third delivery offered to the same online driver", offer3 !== null);
  if (!offer3) throw new Error("no offer surfaced for the decline segment");

  const declined = await declineOffer(offer3.id, "Too far", {
    baseUrl: BASE,
    accessToken: tokensD.data.accessToken,
  });
  check("driver reject → 200 {ok:true} (§18.4)", declined.data.ok === true);

  const afterDecline = await getDelivery(d3.data.id, {
    baseUrl: BASE,
    accessToken: tokensA.data.accessToken,
  });
  check(
    "decline leaves the delivery CONFIRMED (pending offer never changes status, §10.2 edge)",
    afterDecline.data.status === "CONFIRMED",
    afterDecline.data.status,
  );
  const offersAfterDecline = await driverListOffers({
    baseUrl: BASE,
    accessToken: tokensD.data.accessToken,
  });
  check(
    "declined offer closed for this driver (no longer listed)",
    !offersAfterDecline.data.some((o) => o.id === offer3!.id),
    JSON.stringify(offersAfterDecline.data.map((o) => o.id)),
  );

  // ---- summary -------------------------------------------------------------
  console.log(`\n${checks - failures}/${checks} checks passed${failures ? ` — ${failures} FAILED` : ""}`);
  await app.close();
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error("SMOKE RUN CRASHED:", err);
  process.exit(1);
});
