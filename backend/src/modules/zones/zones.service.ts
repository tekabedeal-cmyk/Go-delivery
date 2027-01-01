import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";

import { Prisma } from "@prisma/client";

import { PrismaService } from "../../common/prisma.service";
import { uuidV7 } from "../../common/uuid";
import { AuditService } from "../audit/audit.service";

/**
 * Service-zone administration (MVP-SPEC §13.5, §18.9, §9.1.11): zones are
 * DB-driven configuration, never hard-coded — they define where Go Foodie
 * operates (§13.2 containment) and scope pricing (§13.3).
 *
 * Geometry lives in an `Unsupported(PostGIS)` column, so every write is raw
 * SQL and validation happens **in the database**, not in JS: `ST_IsValid`
 * (non-self-intersecting rings), plus the §13.3 MVP default that two active
 * zones may not overlap (`ST_Intersects` against every other active zone).
 * There is no delete in MVP — deactivate only, so historical delivery
 * references stay intact (§9.1.11). Every mutation writes an AuditEvent with
 * the before→after geometry/status; deactivating a zone that still has
 * active deliveries is Sensitive: typed confirmation + reason (§9.2).
 */

/** GeoJSON Polygon coordinates: [outerRing], ring = [[lng, lat], ...]. */
export type ZonePolygon = number[][][];

export interface ZoneWriteInput {
  name: string;
  polygon: ZonePolygon;
  settings?: Record<string, unknown>;
}

export interface ZoneView {
  id: string;
  name: string;
  isActive: boolean;
  settings: Record<string, unknown>;
  polygon: ZonePolygon;
  /** Deliveries currently in flight in this zone (§9.1.11 Sensitive check). */
  activeDeliveries: number;
}

interface ZoneRow {
  id: string;
  name: string;
  isActive: boolean;
  settingsJson: unknown;
  geojson: string;
  activeDeliveries: number | bigint;
}

function ringToWkt(ring: number[][]): string {
  return ring.map(([lng, lat]) => `${lng} ${lat}`).join(", ");
}

export function polygonToWkt(polygon: ZonePolygon): string {
  // WKT Polygon syntax is POLYGON((ring), (hole), ...) — PostGIS rejects the
  // single-paren form with a raw parse error at the first vertex.
  return `POLYGON(${polygon.map((ring) => `(${ringToWkt(ring)})`).join(", ")})`;
}

/** Structural checks PostGIS cannot usefully report on (shape, ranges). */
export function validatePolygonInput(polygon: ZonePolygon): void {
  if (!Array.isArray(polygon) || polygon.length !== 1) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: "Polygon must be a GeoJSON Polygon with a single outer ring",
    });
  }
  const ring = polygon[0] ?? [];
  const closed = ring.length > 1 && samePoint(ring[0]!, ring[ring.length - 1]!);
  const points = closed ? ring.slice(0, -1) : ring;
  if (points.length < 3) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: "A polygon ring needs at least 3 distinct vertices",
    });
  }
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 2) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Each vertex is [lng, lat]" });
    }
    const [lng, lat] = point;
    if (typeof lng !== "number" || typeof lat !== "number" || !Number.isFinite(lng) || !Number.isFinite(lat)) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Vertices must be finite numbers" });
    }
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: `Vertex [${lng}, ${lat}] is outside the valid WGS84 range`,
      });
    }
  }
}

/** Accepts `{type:"Polygon",coordinates}` or a bare coordinate array. */
function parseGeoJsonPolygon(geojson: string): ZonePolygon {
  const parsed: unknown = JSON.parse(geojson);
  if (Array.isArray(parsed)) return parsed as ZonePolygon;
  const coordinates = (parsed as { coordinates?: unknown }).coordinates;
  if (!Array.isArray(coordinates)) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: "Stored zone geometry is not a GeoJSON Polygon",
    });
  }
  return coordinates as ZonePolygon;
}

function samePoint(a: number[] | undefined, b: number[] | undefined): boolean {
  return !!a && !!b && a[0] === b[0] && a[1] === b[1];
}

/** Accepts an open or closed ring and returns it closed, as PostGIS expects. */
function closeRing(ring: number[][]): number[][] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first && last && !samePoint(first, last) ? [...ring, first] : ring;
}

@Injectable()
export class ZonesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private readonly select = Prisma.sql`
    SELECT z.id, z.name, z."isActive", z."settingsJson",
           ST_AsGeoJSON(z.polygon) AS geojson,
           (SELECT COUNT(*) FROM "Delivery" d
             WHERE d."pickupZoneId" = z.id
               AND d.status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED')) AS "activeDeliveries"
    FROM "ServiceZone" z`;

  private async rows(where: Prisma.Sql): Promise<ZoneView[]> {
    const rows = await this.prisma.$queryRaw<ZoneRow[]>(Prisma.sql`${this.select} ${where}`);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      isActive: row.isActive,
      settings: (row.settingsJson ?? {}) as Record<string, unknown>,
      // ST_AsGeoJSON returns a full geometry object; the map editor and the
      // PATCH round-trip only want the Polygon coordinate array.
      polygon: parseGeoJsonPolygon(row.geojson),
      activeDeliveries: Number(row.activeDeliveries),
    }));
  }

  async list(): Promise<ZoneView[]> {
    return this.rows(Prisma.sql`ORDER BY z.name ASC`);
  }

  async detail(id: string): Promise<ZoneView> {
    const [zone] = await this.rows(Prisma.sql`WHERE z.id = ${id}`);
    if (!zone) throw new NotFoundException({ code: "NOT_FOUND", message: "Zone not found" });
    return zone;
  }

  /** §13.1/§13.3: database-side validity + overlap against other active zones. */
  private async validateGeometry(wkt: string, excludeId: string): Promise<void> {
    const rows = await this.prisma.$queryRaw<
      Array<{ valid: boolean; reason: string | null; overlaps: boolean }>
    >`
      SELECT ST_IsValid(g) AS valid, ST_IsValidReason(g) AS reason,
             EXISTS (
               SELECT 1 FROM "ServiceZone" z
               WHERE z."isActive" = true AND z.id <> ${excludeId} AND ST_Intersects(z.polygon, g)
             ) AS overlaps
      FROM (SELECT ST_SetSRID(ST_GeomFromText(${wkt}), 4326) AS g) AS source`;
    const row = rows[0];
    if (!row?.valid) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: `Polygon is not valid geometry: ${row?.reason ?? "unknown reason"}`,
      });
    }
    if (row.overlaps) {
      throw new ConflictException({
        code: "ZONE_OVERLAP",
        message: "Polygon overlaps another active zone (§13.3: MVP zones must not overlap)",
      });
    }
  }

  private async nameTaken(name: string, excludeId: string): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "ServiceZone" WHERE lower(name) = lower(${name}) AND id <> ${excludeId}`;
    return rows.length > 0;
  }

  /** §18.9 POST /admin/zones — new zone starts active (§9.1.11). */
  async create(
    input: ZoneWriteInput,
    viewer: { sub: string; role: string },
  ): Promise<ZoneView> {
    const name = input.name.trim();
    if (name.length < 2) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Zone name is required" });
    }
    // Name first: a duplicate-name attempt must report CONFLICT, not a
    // geometry error — the ring is identical to the zone already stored.
    if (await this.nameTaken(name, "")) {
      throw new ConflictException({ code: "CONFLICT", message: "A zone with that name already exists (§9.1.11)" });
    }
    validatePolygonInput(input.polygon);
    const ring = closeRing(input.polygon[0]!);
    const wkt = polygonToWkt([ring]);
    await this.validateGeometry(wkt, "");

    const id = uuidV7();
    const settings = JSON.stringify(input.settings ?? {});
    await this.prisma.$executeRaw`
      INSERT INTO "ServiceZone" (id, name, polygon, "isActive", "settingsJson")
      VALUES (${id}, ${name}, ST_SetSRID(ST_GeomFromText(${wkt}), 4326), true, ${settings}::jsonb)`;

    const zone = await this.detail(id);
    await this.audit.record({
      actorUserId: viewer.sub,
      actorRole: viewer.role,
      action: "ZONE_CREATE",
      entity: "ServiceZone",
      entityId: id,
      after: { name: zone.name, isActive: zone.isActive, polygon: zone.polygon },
    });
    return zone;
  }

  /** §18.9 PATCH /admin/zones/:id — name / polygon / settings, audited. */
  async update(
    id: string,
    patch: { name?: string; polygon?: ZonePolygon; settings?: Record<string, unknown> },
    viewer: { sub: string; role: string },
  ): Promise<ZoneView> {
    const before = await this.detail(id);
    const name = patch.name?.trim() ?? before.name;
    if (name.length < 2) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Zone name is required" });
    }
    const polygon = patch.polygon ?? before.polygon;
    validatePolygonInput(polygon);
    const wkt = polygonToWkt([closeRing(polygon[0]!)]);
    await this.validateGeometry(wkt, id);
    if (name.toLowerCase() !== before.name.toLowerCase() && (await this.nameTaken(name, id))) {
      throw new ConflictException({ code: "CONFLICT", message: "A zone with that name already exists (§9.1.11)" });
    }

    const settings = JSON.stringify(patch.settings ?? before.settings);
    await this.prisma.$executeRaw`
      UPDATE "ServiceZone"
      SET name = ${name}, polygon = ST_SetSRID(ST_GeomFromText(${wkt}), 4326), "settingsJson" = ${settings}::jsonb
      WHERE id = ${id}`;

    const after = await this.detail(id);
    await this.audit.record({
      actorUserId: viewer.sub,
      actorRole: viewer.role,
      action: "ZONE_UPDATE",
      entity: "ServiceZone",
      entityId: id,
      before: { name: before.name, polygon: before.polygon, isActive: before.isActive },
      after: { name: after.name, polygon: after.polygon, isActive: after.isActive },
    });
    return after;
  }

  /**
   * §18.9 activate|deactivate — naturally idempotent. Deactivating a zone
   * with in-flight deliveries is Sensitive (§9.2): it needs an explicit
   * confirmation flag *and* a typed reason; in-flight deliveries are
   * unaffected (§13.4), only new quotes/creations are blocked.
   */
  async setStatus(
    id: string,
    active: boolean,
    viewer: { sub: string; role: string },
    opts: { confirm?: boolean; reason?: string } = {},
  ): Promise<ZoneView> {
    const before = await this.detail(id);
    if (!active && before.activeDeliveries > 0) {
      if (!opts.confirm) {
        throw new ConflictException({
          code: "ZONE_IN_USE",
          message: `${before.activeDeliveries} in-flight deliver${before.activeDeliveries === 1 ? "y uses" : "ies use"} this zone — confirm to deactivate (§9.1.11)`,
          details: { activeDeliveries: before.activeDeliveries },
        });
      }
      if (!opts.reason || opts.reason.trim().length < 3) {
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: "Deactivating a zone with in-flight deliveries requires a typed reason (§9.2)",
        });
      }
    }
    if (before.isActive === active) return before; // naturally idempotent (§18.9)

    await this.prisma.$executeRaw`UPDATE "ServiceZone" SET "isActive" = ${active} WHERE id = ${id}`;
    const after = await this.detail(id);
    await this.audit.record({
      actorUserId: viewer.sub,
      actorRole: viewer.role,
      action: active ? "ZONE_ACTIVATE" : "ZONE_DEACTIVATE",
      entity: "ServiceZone",
      entityId: id,
      before: { isActive: before.isActive, name: before.name },
      after: { isActive: after.isActive, name: after.name },
      reason: opts.reason?.trim() ?? null,
    });
    return after;
  }
}
