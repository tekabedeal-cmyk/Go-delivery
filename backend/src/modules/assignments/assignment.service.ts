import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";

import { PrismaService } from "../../common/prisma.service";

type Tx = Prisma.TransactionClient;

/**
 * §11 assignment engine — takes a delivery resting at CONFIRMED and runs the
 * owner-approved sequential exclusive-offer loop:
 *
 *   eligibility (§11.1: APPROVED + online + zone match + free + no unresolved
 *   incident) → ranking (B22 coarse fix at online-toggle → Haversine ascending,
 *   longest-idle tiebreak) → one open offer at a time with the server-side
 *   timer (assignment.offerTimeoutSec seed 60s, §24 B1) → decline/expiry
 *   advances down the list, capped at assignment.maxAttemptsPerCycle distinct
 *   drivers (seed 3, §24 B2) → on exhaustion, or when no eligible driver
 *   exists, the delivery STAYS CONFIRMED and an urgent admin watchdog fires
 *   immediately (§24 B3 — never silent failure, §11.1/§20.1).
 *
 * B22 (round 10): idle ranking may use ONLY the single coarse fix captured at
 * online-toggle (DriverLocation.source = ONLINE_FIX) — never last-known rows,
 * never continuous idle tracking (§14.2). Drivers without a fix still qualify
 * by zone match and rank after all fixed drivers.
 *
 * Notifications are written AFTER each commit (§16.2) as IN_APP rows (the
 * durable source of truth — push fan-out arrives with the notification
 * service). Customers are never notified about offer churn (§16 quietness).
 * dispatch()/sweepExpired() never throw: callers run them after a successful
 * commit, and a failed engine step must not fail the caller's success.
 */

const TERMINAL = ["COMPLETED", "CANCELLED", "FAILED"] as const;
const SWEEP_INTERVAL_MS = 1_000;
const OFFER_TIMEOUT_DEFAULT_SEC = 60;
const MAX_ATTEMPTS_DEFAULT = 3;

/** §16.1 event labels (in-app Notification.eventType). */
const N_OFFER = "ASSIGNMENT_OFFER_CREATED";
const N_EXPIRED = "ASSIGNMENT_OFFER_EXPIRED";
const N_WATCHDOG = "ASSIGNMENT_WATCHDOG";

/** Haversine km — MVP straight-line ranking only (§11.1; pricing uses pickup→dropoff). */
function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(s));
}

/**
 * UUIDv7 (approved F7) for raw INSERTs that bypass the Prisma client —
 * DriverLocation.point is an Unsupported(PostGIS) column, so Prisma cannot
 * insert it and its @default(uuid(7)) never runs.
 */
function uuidV7(now = Date.now()): string {
  const b = randomBytes(16);
  let ts = BigInt(now);
  for (let i = 5; i >= 0; i--) {
    b[i] = Number(ts & 0xffn);
    ts >>= 8n;
  }
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70; // version 7
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

interface RankedDriver {
  driverId: string;
  distanceKm: number | null;
  idleSince: number; // epoch ms of last completion; 0 = never (longest idle)
}

@Injectable()
export class AssignmentService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger("Assignment");
  private timer?: NodeJS.Timeout;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Server-side offer timer (§11.1): expiry is data (expiresAt); this sweep
   *  materializes EXPIRED rows and advances the loop. Never throws. */
  onModuleInit(): void {
    this.timer = setInterval(() => void this.sweepExpired(), SWEEP_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Advance the offer loop for one delivery (§11.2). Serialized per delivery
   * by a row lock so a concurrent decline-sweep and create-dispatch can never
   * open two offers (exclusive, §11.1). Never throws.
   */
  async dispatch(deliveryId: string): Promise<void> {
    try {
      // Side effects staged in a holder object (property reads are not
      // narrowed by initializer flow the way a captured `let` is), written
      // after the tx commits (§16.2).
      const staged: {
        expiredDriverIds: string[];
        offerDriverId: string | null;
        offerCode: string;
        offerExpiresAt: string;
        watchdog: { reason: string; code: string } | null;
      } = {
        expiredDriverIds: [],
        offerDriverId: null,
        offerCode: "",
        offerExpiresAt: "",
        watchdog: null,
      };

      await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Delivery" WHERE id = ${deliveryId} FOR UPDATE`;
        if (locked.length === 0) return;
        const delivery = await tx.delivery.findUnique({ where: { id: deliveryId } });
        if (!delivery || delivery.status !== "CONFIRMED") return;

        // Watchdog already fired → §11.1 keeps the delivery waiting for
        // manual admin assignment; MVP starts no new automatic cycle.
        const fired = await tx.deliveryEvent.findFirst({
          where: { deliveryId, type: N_WATCHDOG },
        });
        if (fired) return;

        // Materialize this delivery's stale offer inline (§11.1 timer) so a
        // just-expired row can never block or win the loop.
        const now = new Date();
        const stale = await tx.driverAssignment.findMany({
          where: { deliveryId, status: "OFFERED", expiresAt: { lt: now } },
        });
        if (stale.length > 0) {
          await tx.driverAssignment.updateMany({
            where: { id: { in: stale.map((s) => s.id) }, status: "OFFERED" },
            data: { status: "EXPIRED", respondedAt: now },
          });
          for (const s of stale) {
            await tx.deliveryEvent.create({
              data: {
                deliveryId,
                type: "OFFER_EXPIRED",
                fromStatus: delivery.status,
                toStatus: null,
                actorRole: "SYSTEM",
                metadataJson: { assignmentId: s.id },
              },
            });
          }
          staged.expiredDriverIds = stale.map((s) => s.driverId);
        }

        // Exclusive: one live offer at a time; accepted = loop done.
        const open = await tx.driverAssignment.findFirst({
          where: { deliveryId, status: "OFFERED" },
        });
        if (open) return;
        const accepted = await tx.driverAssignment.findFirst({
          where: { deliveryId, status: "ACCEPTED" },
        });
        if (accepted) return;

        // Named fireWatchdog (NOT `watchdog` — that name belongs to the
        // post-commit staging variable below).
        const fireWatchdog = async (reason: string): Promise<void> => {
          await tx.deliveryEvent.create({
            data: {
              deliveryId,
              type: N_WATCHDOG,
              fromStatus: delivery.status,
              toStatus: null,
              actorRole: "SYSTEM",
              metadataJson: { reason },
            },
          });
          staged.watchdog = { reason, code: delivery.code };
        };

        // §24 B2 count-based cap: distinct drivers ever AUTO-offered this
        // delivery. Exhausted → immediate watchdog (§24 B3), stays CONFIRMED.
        const priorAuto = await tx.driverAssignment.groupBy({
          by: ["driverId"],
          where: { deliveryId, source: "AUTO" },
        });
        const cap = await this.maxAttempts();
        if (priorAuto.length >= cap) {
          await fireWatchdog("CAP_EXHAUSTED");
          return;
        }

        // ---- Eligibility (§11.1) ----
        const zoneFilter = delivery.pickupZoneId
          ? { OR: [{ preferredZoneId: delivery.pickupZoneId }, { preferredZoneId: null }] }
          : {};
        const candidates = await tx.driverProfile.findMany({
          where: { status: "APPROVED", isOnline: true, user: { status: "ACTIVE" }, ...zoneFilter },
          select: { userId: true },
        });
        const ids = candidates.map((c) => c.userId);
        if (ids.length === 0) {
          await fireWatchdog("NO_ELIGIBLE");
          return;
        }
        // One active job per driver (B8 MVP default).
        const busy = await tx.driverAssignment.findMany({
          where: { driverId: { in: ids }, status: "ACCEPTED", delivery: { status: { notIn: [...TERMINAL] } } },
          select: { driverId: true },
        });
        const busySet = new Set(busy.map((b) => b.driverId));
        // §11.2 step 3: never re-offer this delivery to the same driver.
        const prior = await tx.driverAssignment.findMany({
          where: { deliveryId },
          select: { driverId: true },
        });
        const priorSet = new Set(prior.map((p) => p.driverId));
        // §11.1 "no unresolved incident on the driver": MVP approximation —
        // an OPEN delivery-linked ticket on a delivery this driver is attached
        // to (SupportTicket has no driverId column yet; tightened with B12).
        const theirs = await tx.driverAssignment.findMany({
          where: { driverId: { in: ids } },
          select: { driverId: true, deliveryId: true },
        });
        const theirDeliveryIds = [...new Set(theirs.map((t) => t.deliveryId))];
        const openTickets = theirDeliveryIds.length
          ? await tx.supportTicket.findMany({
              where: { status: "OPEN", deliveryId: { in: theirDeliveryIds } },
              select: { deliveryId: true },
            })
          : [];
        const incidentOn = new Set(openTickets.map((t) => t.deliveryId));
        const blocked = new Set(
          theirs.filter((t) => incidentOn.has(t.deliveryId)).map((t) => t.driverId),
        );
        const eligible = ids.filter(
          (id) => !busySet.has(id) && !priorSet.has(id) && !blocked.has(id),
        );
        if (eligible.length === 0) {
          await fireWatchdog("NO_ELIGIBLE");
          return;
        }

        // ---- Ranking (§11.1 + B22): coarse fix → Haversine asc, idle tiebreak ----
        const fixes = await tx.$queryRaw<{ driverId: string; lat: number; lng: number }[]>`
          SELECT DISTINCT ON ("driverId") "driverId",
                 ST_Y("point") AS lat, ST_X("point") AS lng
          FROM "DriverLocation"
          WHERE "source" = 'ONLINE_FIX' AND "driverId" IN (${Prisma.join(eligible)})
          ORDER BY "driverId", "recordedAt" DESC`;
        const fixMap = new Map(fixes.map((f) => [f.driverId, f]));
        const completions = await tx.driverAssignment.findMany({
          where: { driverId: { in: eligible }, delivery: { status: "COMPLETED" } },
          select: { driverId: true, delivery: { select: { deliveredAt: true } } },
        });
        const lastDone = new Map<string, number>();
        for (const c of completions) {
          const t = c.delivery.deliveredAt?.getTime() ?? 0;
          if (t > (lastDone.get(c.driverId) ?? 0)) lastDone.set(c.driverId, t);
        }
        const snap = delivery.pickupSnapshot as {
          point?: { lat?: unknown; lng?: unknown };
        };
        const point =
          typeof snap?.point?.lat === "number" && typeof snap?.point?.lng === "number"
            ? { lat: snap.point.lat as number, lng: snap.point.lng as number }
            : null;
        const ranked: RankedDriver[] = eligible.map((driverId) => {
          const f = fixMap.get(driverId);
          return {
            driverId,
            distanceKm: f && point ? haversineKm(f.lat, f.lng, point.lat, point.lng) : null,
            idleSince: lastDone.get(driverId) ?? 0,
          };
        });
        ranked.sort((a, b) => {
          if ((a.distanceKm === null) !== (b.distanceKm === null)) {
            return a.distanceKm === null ? 1 : -1; // unfixed drivers rank last
          }
          if (
            a.distanceKm !== null &&
            b.distanceKm !== null &&
            a.distanceKm !== b.distanceKm
          ) {
            return a.distanceKm - b.distanceKm;
          }
          return a.idleSince - b.idleSince; // longest idle first (never = first)
        });

        // ---- Exclusive offer (§11.2 step 5) ----
        const pick = ranked[0];
        if (!pick) return; // eligible.length > 0 guarantees a pick; belt+braces
        const timeoutSec = await this.offerTimeoutSec();
        const expiresAt = new Date(Date.now() + timeoutSec * 1000);
        const attempt = priorAuto.length + 1;
        const assignment = await tx.driverAssignment.create({
          data: { deliveryId, driverId: pick.driverId, status: "OFFERED", source: "AUTO", expiresAt },
        });
        await tx.deliveryEvent.create({
          data: {
            deliveryId,
            type: "OFFER_CREATED",
            fromStatus: delivery.status,
            toStatus: null,
            actorRole: "SYSTEM",
            // assignmentId → DriverAssignment carries the driver link; the
            // event stays free of driver identity (customer-visible history).
            metadataJson: { assignmentId: assignment.id, attempt },
          },
        });
        staged.offerDriverId = pick.driverId;
        staged.offerCode = delivery.code;
        staged.offerExpiresAt = expiresAt.toISOString();
      });

      // ---- Post-commit side effects (§16.2) ----
      if (staged.expiredDriverIds.length > 0) {
        await this.notify(staged.expiredDriverIds, N_EXPIRED, deliveryId, { deliveryId });
      }
      if (staged.offerDriverId) {
        await this.notify([staged.offerDriverId], N_OFFER, deliveryId, {
          deliveryId,
          deliveryCode: staged.offerCode,
          expiresAt: staged.offerExpiresAt,
        });
        await this.notify(await this.adminIds(), N_OFFER, deliveryId, {
          deliveryId,
          deliveryCode: staged.offerCode,
        });
      }
      if (staged.watchdog) {
        // §16.1: urgent admin alert when attempts are exhausted / no driver.
        await this.notify(await this.adminIds(), N_WATCHDOG, deliveryId, {
          deliveryId,
          deliveryCode: staged.watchdog.code,
          reason: staged.watchdog.reason,
        });
      }
    } catch (e) {
      this.logger.warn(`dispatch failed for ${deliveryId}: ${(e as Error).message}`);
    }
  }

  /**
   * Server-side expiry sweep (§11.1): flips stale OFFERED rows to EXPIRED
   * with a conditional write (one winner per row), audits each expiry, then
   * advances that delivery's loop. Never throws.
   */
  async sweepExpired(): Promise<void> {
    try {
      const now = new Date();
      const stale = await this.prisma.driverAssignment.findMany({
        where: { status: "OFFERED", expiresAt: { lt: now } },
        select: { id: true, deliveryId: true, driverId: true },
      });
      for (const row of stale) {
        const { count } = await this.prisma.driverAssignment.updateMany({
          where: { id: row.id, status: "OFFERED" },
          data: { status: "EXPIRED", respondedAt: now },
        });
        if (count === 0) continue; // accept/decline won the race
        const delivery = await this.prisma.delivery.findUnique({
          where: { id: row.deliveryId },
          select: { status: true },
        });
        await this.prisma.deliveryEvent.create({
          data: {
            deliveryId: row.deliveryId,
            type: "OFFER_EXPIRED",
            fromStatus: delivery?.status ?? "CONFIRMED",
            toStatus: null,
            actorRole: "SYSTEM",
            metadataJson: { assignmentId: row.id },
          },
        });
        // Post-commit (§16.2): per-offer driver alert only — no customer spam.
        await this.notify([row.driverId], N_EXPIRED, row.deliveryId, {
          deliveryId: row.deliveryId,
        });
        await this.dispatch(row.deliveryId);
      }
    } catch (e) {
      this.logger.warn(`sweep failed: ${(e as Error).message}`);
    }
  }

  /**
   * §18.4 POST /driver/availability — the ONLY writer of
   * DriverProfile.isOnline (§8.1.4: online is explicit, never inferred).
   * Going online: APPROVED required (403), a coarse position required (the
   * B22 fix — GPS permission is required to go online, §8.1.4), and blocked
   * while holding an active job (409, one-active-job B8); the fix and the
   * online flip commit together. Going offline stops location intake
   * (§14.2 — nothing is recorded while idle). Naturally idempotent (§18.4).
   */
  async setAvailability(
    driverId: string,
    online: boolean,
    position?: { lat: number; lng: number },
  ): Promise<{ isOnline: boolean }> {
    const profile = await this.prisma.driverProfile.findUnique({ where: { userId: driverId } });
    if (!profile) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "No driver profile on this account",
      });
    }
    // §8.1.4/B8: an active job pins availability until it turns terminal.
    const active = await this.prisma.driverAssignment.findFirst({
      where: { driverId, status: "ACCEPTED", delivery: { status: { notIn: [...TERMINAL] } } },
    });
    if (active) {
      throw new ConflictException({
        code: "DRIVER_BUSY",
        message: "Availability is locked while holding an active job (§8.1.4, B8)",
      });
    }
    if (online) {
      if (profile.status !== "APPROVED") {
        throw new ForbiddenException({
          code: "DRIVER_NOT_ELIGIBLE",
          message: "Only APPROVED drivers may go online (§11.1)",
        });
      }
      if (!position) {
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: "A coarse position is required to go online (§8.1.4 GPS, §24 B22)",
        });
      }
      await this.prisma.$transaction(async (tx) => {
        await this.recordOnlineFix(driverId, position, tx);
        await tx.driverProfile.update({ where: { userId: driverId }, data: { isOnline: true } });
      });
      return { isOnline: true };
    }
    await this.prisma.driverProfile.update({ where: { userId: driverId }, data: { isOnline: false } });
    return { isOnline: false };
  }

  /**
   * B22 (round 10): the single coarse fix captured at online-toggle — the
   * ONLY position the engine ranks idle drivers by (§14.2 preserved: nothing
   * else is ever recorded while a driver is idle). Raw INSERT because
   * DriverLocation.point is an Unsupported(PostGIS) column.
   */
  async recordOnlineFix(
    driverId: string,
    position: { lat: number; lng: number },
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    await db.$executeRaw`
      INSERT INTO "DriverLocation" (id, "driverId", point, source)
      VALUES (${uuidV7()}, ${driverId}, ST_SetSRID(ST_MakePoint(${position.lng}, ${position.lat}), 4326), 'ONLINE_FIX')`;
  }

  private async offerTimeoutSec(): Promise<number> {
    const row = await this.prisma.appSetting.findUnique({
      where: { key: "assignment.offerTimeoutSec" },
    });
    const v = row?.valueJson;
    return typeof v === "number" && Number.isFinite(v) && v > 0
      ? Math.floor(v)
      : OFFER_TIMEOUT_DEFAULT_SEC;
  }

  private async maxAttempts(): Promise<number> {
    const row = await this.prisma.appSetting.findUnique({
      where: { key: "assignment.maxAttemptsPerCycle" },
    });
    const v = row?.valueJson;
    return typeof v === "number" && Number.isFinite(v) && v >= 1
      ? Math.floor(v)
      : MAX_ATTEMPTS_DEFAULT;
  }

  private async adminIds(): Promise<string[]> {
    const admins = await this.prisma.user.findMany({
      where: { role: "ADMIN", status: "ACTIVE" },
      select: { id: true },
    });
    return admins.map((a) => a.id);
  }

  private async notify(
    userIds: string[],
    eventType: string,
    deliveryId: string,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    if (userIds.length === 0) return;
    await this.prisma.notification.createMany({
      data: userIds.map((userId) => ({
        userId,
        channel: "IN_APP" as const,
        eventType,
        payloadJson: payload,
        deliveryId,
      })),
    });
  }
}
