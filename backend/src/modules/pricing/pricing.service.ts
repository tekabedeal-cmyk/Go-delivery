import { ConflictException, Inject, Injectable, UnprocessableEntityException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { PricingRule, Prisma } from "@prisma/client";

import { PrismaService } from "../../common/prisma.service";

/**
 * Server-authoritative pricing (MVP-SPEC §12): 5-component model over
 * admin-editable PricingRule rows — base + distance + category multiplier,
 * min-fee floor (A1), night surcharge 25% 21:00–06:00 Addis (A2). Distance =
 * Haversine (§12.1 MVP; OSRM later). Zone eligibility (§13.2) via PostGIS
 * ST_Contains against active ServiceZone polygons — no hard-coded zones.
 * Quotes are stateless signed tokens with short expiry (§24 F3); the client
 * never sends prices and the server recomputes + re-verifies on creation
 * within the A3 re-quote tolerance (±10% or ±25 ETB, whichever greater).
 */

const QUOTE_TTL_S = 15 * 60;
const TOLERANCE_ABS_CENTS = 2_500; // A3: ±25 ETB
const TOLERANCE_REL = 0.1; // A3: ±10%
const NIGHT_SURCHARGE_BPS_DEFAULT = 2_500; // A2: 25%

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface PriceComputation {
  amountCents: number;
  distanceKm: number;
  pickupZoneId: string;
  ruleVersion: string;
  breakdown: Array<{ label: string; amountCents: number }>;
}

export interface QuoteTokenPayload {
  v: 1;
  categoryCode: string;
  pickup: GeoPoint;
  dropoff: GeoPoint;
  distanceKm: number;
  amountCents: number;
  pickupZoneId: string;
  ruleVersion: string;
}

interface ZoneRow {
  id: string;
}

@Injectable()
export class PricingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  /** Haversine distance in km (§12.1 MVP approximation). */
  static haversineKm(a: GeoPoint, b: GeoPoint): number {
    const R = 6371;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLng = ((b.lng - a.lng) * Math.PI) / 180;
    const s =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  /** Active zone containing the point, or null (§13.2). */
  async zoneForPoint(point: GeoPoint): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<ZoneRow[]>`
      SELECT id FROM "ServiceZone"
      WHERE "isActive" = true
        AND ST_Contains(polygon, ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326))
      LIMIT 1`;
    return rows[0]?.id ?? null;
  }

  private async nightSurchargeBps(): Promise<number> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: "pricing.nightSurchargeBps" } });
    const value = row?.valueJson;
    return typeof value === "number" && value >= 0 ? value : NIGHT_SURCHARGE_BPS_DEFAULT;
  }

  /** True when Addis local time (UTC+3, no DST) is inside 21:00–06:00 (A2). */
  private static isNightHour(utcHour: number): boolean {
    const local = (utcHour + 3) % 24;
    return local >= 21 || local < 6;
  }

  /**
   * Recomputes the price for a route from the current DB state. Both the
   * quote endpoint and delivery creation go through this one function, so a
   * quote can never disagree with what creation charges.
   */
  async computePrice(
    categoryCode: string,
    pickup: GeoPoint,
    dropoff: GeoPoint,
    now: Date,
  ): Promise<PriceComputation> {
    const category = await this.prisma.deliveryCategory.findUnique({ where: { code: categoryCode } });
    if (!category || !category.isActive) {
      throw new ConflictException({
        code: "VALIDATION_ERROR",
        message: `Unknown or inactive delivery category: ${categoryCode} (§4)`,
      });
    }

    const pickupZoneId = await this.zoneForPoint(pickup);
    if (!pickupZoneId) {
      throw new UnprocessableEntityException({
        code: "OUT_OF_ZONE",
        message: "Pickup is outside all active service zones (§13.4)",
        details: { point: "pickup" },
      });
    }
    const dropoffZoneId = await this.zoneForPoint(dropoff);
    if (!dropoffZoneId) {
      throw new UnprocessableEntityException({
        code: "OUT_OF_ZONE",
        message: "Drop-off is outside all active service zones (§13.4)",
        details: { point: "dropoff" },
      });
    }

    const distanceKm = Math.round(PricingService.haversineKm(pickup, dropoff) * 1000) / 1000;

    const candidates = await this.prisma.pricingRule.findMany({
      where: {
        isActive: true,
        effectiveFrom: { lte: now },
        OR: [{ categoryId: null }, { categoryId: category.id }],
        AND: [{ OR: [{ zoneId: null }, { zoneId: pickupZoneId }] }],
      },
    });
    // Most specific wins (zone+category > zone|category > global), then newest.
    const rule = candidates.sort((a, b) => {
      const score = (r: PricingRule): number =>
        (r.categoryId ? 1 : 0) + (r.zoneId ? 1 : 0);
      return score(b) - score(a) || b.effectiveFrom.getTime() - a.effectiveFrom.getTime();
    })[0];
    if (!rule) {
      throw new ConflictException({ code: "SERVICE_UNAVAILABLE", message: "No pricing rule configured (§12.1)" });
    }

    const base = rule.baseFee;
    const distance = Math.round(rule.perKmFee * distanceKm);
    const subtotal = base + distance;
    const multiplier = Number(category.pricingMultiplier);
    const categoryAdj = Math.round(subtotal * (multiplier - 1));
    let afterCategory = subtotal + categoryAdj;
    const minAdjustment = afterCategory < rule.minFee ? rule.minFee - afterCategory : 0;
    const afterMin = afterCategory + minAdjustment;

    const bps = await this.nightSurchargeBps();
    const night = bps > 0 && PricingService.isNightHour(now.getUTCHours());
    const nightSurcharge = night ? Math.round((afterMin * bps) / 10_000) : 0;

    const breakdown: Array<{ label: string; amountCents: number }> = [
      { label: "base fee", amountCents: base },
      { label: `distance (${distanceKm} km)`, amountCents: distance },
    ];
    if (categoryAdj !== 0) breakdown.push({ label: `category ×${multiplier}`, amountCents: categoryAdj });
    if (minAdjustment > 0) breakdown.push({ label: "minimum fee adjustment", amountCents: minAdjustment });
    if (nightSurcharge > 0) breakdown.push({ label: "night surcharge (25%, 21:00–06:00)", amountCents: nightSurcharge });

    return {
      amountCents: afterMin + nightSurcharge,
      distanceKm,
      pickupZoneId,
      ruleVersion: rule.effectiveFrom.toISOString(),
      breakdown,
    };
  }

  private quoteSecret(): string {
    return this.config.get<string>("QUOTE_SECRET") ?? this.config.get<string>("JWT_ACCESS_SECRET") ?? "";
  }

  /** Binding quote: computed now, signed statelessly (F3), short expiry. */
  async quote(
    categoryCode: string,
    pickup: GeoPoint,
    dropoff: GeoPoint,
  ): Promise<{
    quoteToken: string;
    amountCents: number;
    distanceKm: number;
    breakdown: Array<{ label: string; amountCents: number }>;
    expiresAt: string;
    currency: "ETB";
  }> {
    const now = new Date();
    const computed = await this.computePrice(categoryCode, pickup, dropoff, now);
    const payload: QuoteTokenPayload = {
      v: 1,
      categoryCode,
      pickup,
      dropoff,
      distanceKm: computed.distanceKm,
      amountCents: computed.amountCents,
      pickupZoneId: computed.pickupZoneId,
      ruleVersion: computed.ruleVersion,
    };
    const quoteToken = await this.jwt.signAsync(payload, {
      secret: this.quoteSecret(),
      expiresIn: QUOTE_TTL_S,
    });
    return {
      quoteToken,
      amountCents: computed.amountCents,
      distanceKm: computed.distanceKm,
      breakdown: computed.breakdown,
      expiresAt: new Date(now.getTime() + QUOTE_TTL_S * 1000).toISOString(),
      currency: "ETB",
    };
  }

  /**
   * Verifies a presented quote at creation: signature + expiry + it was
   * issued for this exact category and route. Expired/mismatched → 409
   * STALE_QUOTE (client re-quotes, §12.2/A3).
   */
  async verifyQuoteToken(
    quoteToken: string,
    expected: { categoryCode: string; pickup: GeoPoint; dropoff: GeoPoint },
  ): Promise<QuoteTokenPayload> {
    let payload: QuoteTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<QuoteTokenPayload>(quoteToken, {
        secret: this.quoteSecret(),
      });
    } catch {
      throw new ConflictException({
        code: "STALE_QUOTE",
        message: "Quote is invalid or expired; request a new quote (§12.2, A3)",
      });
    }
    const close = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
    const sameRoute =
      payload.v === 1 &&
      payload.categoryCode === expected.categoryCode &&
      close(payload.pickup.lat, expected.pickup.lat) &&
      close(payload.pickup.lng, expected.pickup.lng) &&
      close(payload.dropoff.lat, expected.dropoff.lat) &&
      close(payload.dropoff.lng, expected.dropoff.lng);
    if (!sameRoute) {
      throw new ConflictException({
        code: "STALE_QUOTE",
        message: "Quote was issued for a different route or category; request a new quote (§12.2)",
      });
    }
    return payload;
  }

  /** A3 re-quote tolerance: ±10% or ±25 ETB, whichever is greater. */
  static withinTolerance(quotedCents: number, recomputedCents: number): boolean {
    const tolerance = Math.max(Math.round(quotedCents * TOLERANCE_REL), TOLERANCE_ABS_CENTS);
    return Math.abs(recomputedCents - quotedCents) <= tolerance;
  }
}
