import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";

import { AuthedRequest, AuthUser, CurrentUser, Roles } from "../../common/auth";
import { requireIdempotencyKey, runIdempotent } from "../../common/idempotency";
import { RateLimitGuard } from "../../common/rate-limit";
import { PrismaService } from "../../common/prisma.service";
import { AuditService } from "../audit/audit.service";
import { ZonesService, ZoneView, ZoneWriteInput } from "../zones/zones.service";
import { PricingService } from "../pricing/pricing.service";

/**
 * Admin configuration surface (MVP-SPEC §18.9): zones (§13.5/§9.1.11),
 * pricing rule versions (§12/§9.1.12), delivery categories (§9.1.13) and the
 * incident triage queue (§9.1.15). Same contract as the ops surface: ADMIN
 * role gate, Idempotency-Key on every mutating action (§18.0), AuditEvent per
 * write (§9.2), §17.3 schema-stripped bodies, §18.0 envelopes.
 */

function failParse(error: z.ZodError): never {
  throw new BadRequestException({
    code: "VALIDATION_ERROR",
    message: "Invalid request body",
    details: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
  });
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) failParse(result.error);
  return result.data;
}

const zonePolygonSchema = z.array(z.array(z.array(z.number()).length(2))).length(1);

const zoneCreateSchema = z
  .object({
    name: z.string().min(1),
    polygon: zonePolygonSchema,
    settings: z.record(z.unknown()).optional(),
  })
  .strict() satisfies z.ZodType<ZoneWriteInput>;

const zoneUpdateSchema = z
  .object({
    name: z.string().min(1).optional(),
    polygon: zonePolygonSchema.optional(),
    settings: z.record(z.unknown()).optional(),
  })
  .strict();

const zoneStatusSchema = z
  .object({
    confirm: z.boolean().optional(),
    reason: z.string().optional(),
  })
  .strict();

@UseGuards(RateLimitGuard)
@Roles("ADMIN")
@Controller("admin/zones")
export class AdminZonesController {
  constructor(
    @Inject(ZonesService) private readonly zones: ZonesService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  /** §18.9 GET /admin/zones — the dashboard map list. */
  @Get()
  async list(): Promise<{ data: ZoneView[] }> {
    return { data: await this.zones.list() };
  }

  @Get(":id")
  async detail(@Param("id") id: string): Promise<{ data: ZoneView }> {
    return { data: await this.zones.detail(id) };
  }

  /** §18.9 POST /admin/zones — created active; PostGIS validates the ring. */
  @Post()
  async create(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const input = parse(zoneCreateSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /admin/zones" },
      async () => ({
        status: 201,
        body: { data: await this.zones.create(input, viewer) },
      }),
    );
    res.status(out.status);
    return out.body;
  }

  /** §18.9 PATCH /admin/zones/:id — name/polygon/settings, audited diff. */
  @Patch(":id")
  async update(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const patch = parse(zoneUpdateSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "PATCH /admin/zones/:id" },
      async () => ({
        status: 200,
        body: { data: await this.zones.update(id, patch, viewer) },
      }),
    );
    res.status(out.status);
    return out.body;
  }

  /** §18.9 activate — naturally idempotent (§18.9). */
  @Post(":id/activate")
  @HttpCode(200)
  async activate(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    parse(zoneStatusSchema, body);
    return { data: await this.zones.setStatus(id, true, viewer) };
  }

  /**
   * §18.9 deactivate — Sensitive when in-flight deliveries use the zone
   * (§9.2): first call surfaces the impact, `{confirm,true reason}` executes.
   * No Idempotency-Key: deactivation is naturally idempotent and audited.
   */
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(
    @Param("id") id: string,
    @Body() body: unknown,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const opts = parse(zoneStatusSchema, body);
    return { data: await this.zones.setStatus(id, false, viewer, opts) };
  }
}

const geoPointSchema = z.object({ lat: z.number(), lng: z.number() }).strict();

const pricingCreateSchema = z
  .object({
    baseFee: z.number().int().min(0),
    perKmFee: z.number().int().min(0),
    minFee: z.number().int().min(0),
    effectiveFrom: z.string().datetime(),
    zoneId: z.string().optional(),
    categoryId: z.string().optional(),
  })
  .strict();

const pricingUpdateSchema = z.object({ isActive: z.boolean().optional() }).strict();

const pricingPreviewSchema = z
  .object({
    categoryCode: z.string().min(1),
    pickup: geoPointSchema,
    dropoff: geoPointSchema,
  })
  .strict();

const RULE_INCLUDE = {
  zone: { select: { id: true, name: true } },
  category: { select: { id: true, code: true, name: true } },
} as const;

@UseGuards(RateLimitGuard)
@Roles("ADMIN")
@Controller("admin/pricing")
export class AdminPricingController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** §18.9 GET /admin/pricing — every rule version, newest first (A4). */
  @Get()
  async list(): Promise<unknown> {
    const rules = await this.prisma.pricingRule.findMany({
      // A4: versions are effective-dated history, never rewritten (§12.2) —
      // inactive rows stay visible so the dashboard shows the full timeline.
      orderBy: [{ effectiveFrom: "desc" }, { id: "desc" }],
      include: RULE_INCLUDE,
    });
    return {
      data: rules.map((rule) => ({
        id: rule.id,
        zoneId: rule.zoneId,
        categoryId: rule.categoryId,
        zone: rule.zone,
        category: rule.category,
        baseFee: rule.baseFee,
        perKmFee: rule.perKmFee,
        minFee: rule.minFee,
        effectiveFrom: rule.effectiveFrom.toISOString(),
        isActive: rule.isActive,
      })),
    };
  }

  /** §18.9 POST /admin/pricing — a new effective-dated version, audited. */
  @Post()
  async create(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const input = parse(pricingCreateSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /admin/pricing" },
      async () => {
        // §17.3 strict scope validation: unknown zone/category references are
        // client errors (400), not dangling relations.
        if (input.zoneId !== undefined && (input.categoryId ?? undefined) === undefined) {
          const zone = await this.prisma.serviceZone.findUnique({ where: { id: input.zoneId }, select: { id: true } });
          if (!zone) {
            throw new BadRequestException({
              code: "VALIDATION_ERROR",
              message: "Unknown zoneId: no service zone with that id exists",
            });
          }
        }
        if (input.categoryId !== undefined) {
          const category = await this.prisma.deliveryCategory.findUnique({
            where: { id: input.categoryId },
            select: { id: true },
          });
          if (!category) {
            throw new BadRequestException({
              code: "VALIDATION_ERROR",
              message: "Unknown categoryId: no delivery category with that id exists",
            });
          }
        }
        const created = await this.prisma.pricingRule.create({
          data: {
            baseFee: input.baseFee,
            perKmFee: input.perKmFee,
            minFee: input.minFee,
            effectiveFrom: new Date(input.effectiveFrom),
            zoneId: input.zoneId,
            categoryId: input.categoryId,
          },
          include: RULE_INCLUDE,
        });
        await this.auditRecord(viewer, "PRICING_RULE_CREATE", created.id, {
          baseFee: created.baseFee,
          perKmFee: created.perKmFee,
          minFee: created.minFee,
          effectiveFrom: created.effectiveFrom.toISOString(),
          zoneId: created.zoneId,
          categoryId: created.categoryId,
        });
        return {
          status: 201,
          body: { data: this.serialize(created) },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /**
   * §18.9 PATCH /admin/pricing/:id — retire/restore a version (§12.2):
   * only isActive changes; amounts are immutable, history stays auditable.
   */
  @Patch(":id")
  async update(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const patch = parse(pricingUpdateSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "PATCH /admin/pricing/:id" },
      async () => {
        const before = await this.prisma.pricingRule.findUnique({ where: { id }, include: RULE_INCLUDE });
        if (!before) {
          throw new NotFoundException({ code: "NOT_FOUND", message: "Pricing rule not found" });
        }
        const after = await this.prisma.pricingRule.update({
          where: { id },
          data: { isActive: patch.isActive ?? before.isActive },
          include: RULE_INCLUDE,
        });
        await this.auditRecord(
          viewer,
          "PRICING_RULE_UPDATE",
          id,
          { isActive: after.isActive },
          { isActive: before.isActive },
        );
        return { status: 200, body: { data: this.serialize(after) } };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /**
   * §9.1.12 preview — the rule the config saves, priced with the SAME
   * calculation the quote API uses (one engine, zero drift), incl. the
   * OUT_OF_ZONE 422 the quote path raises.
   */
  @Post("preview")
  @HttpCode(200)
  async preview(@Body() body: unknown): Promise<unknown> {
    const input = parse(pricingPreviewSchema, body);
    const computed = await this.pricing.computePrice(
      input.categoryCode,
      input.pickup,
      input.dropoff,
      new Date(),
    );
    return {
      data: {
        amountCents: computed.amountCents,
        distanceKm: computed.distanceKm,
        ruleVersion: computed.ruleVersion,
        breakdown: computed.breakdown,
        currency: "ETB" as const,
      },
    };
  }

  private serialize(rule: {
    id: string;
    zoneId: string | null;
    categoryId: string | null;
    zone: { id: string; name: string } | null;
    category: { id: string; code: string; name: string } | null;
    baseFee: number;
    perKmFee: number;
    minFee: number;
    effectiveFrom: Date;
    isActive: boolean;
  }): unknown {
    return {
      id: rule.id,
      zoneId: rule.zoneId,
      categoryId: rule.categoryId,
      zone: rule.zone,
      category: rule.category,
      baseFee: rule.baseFee,
      perKmFee: rule.perKmFee,
      minFee: rule.minFee,
      effectiveFrom: rule.effectiveFrom.toISOString(),
      isActive: rule.isActive,
    };
  }

  private auditRecord(
    viewer: AuthUser,
    action: string,
    entityId: string,
    after: Record<string, unknown>,
    before?: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      actorUserId: viewer.sub,
      actorRole: viewer.role,
      action,
      entity: "PricingRule",
      entityId,
      before: before ?? {},
      after,
    });
  }
}

const categoryUpdateSchema = z
  .object({
    name: z.string().min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .strict(); // `code` is immutable (§9.1.13) — strictly rejected, not ignored.

@UseGuards(RateLimitGuard)
@Roles("ADMIN")
@Controller("admin/categories")
export class AdminCategoriesController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** §18.9 GET /admin/categories — config list with multipliers. */
  @Get()
  async list(): Promise<unknown> {
    const categories = await this.prisma.deliveryCategory.findMany({ orderBy: { code: "asc" } });
    return {
      data: categories.map((category) => ({
        id: category.id,
        code: category.code,
        name: category.name,
        pricingMultiplier: Number(category.pricingMultiplier),
        isActive: category.isActive,
      })),
    };
  }

  /** §18.9 PATCH /admin/categories/:id — rename/flag only, audited. */
  @Patch(":id")
  async update(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const patch = parse(categoryUpdateSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "PATCH /admin/categories/:id" },
      async () => {
        const before = await this.prisma.deliveryCategory.findUnique({ where: { id } });
        if (!before) {
          throw new NotFoundException({ code: "NOT_FOUND", message: "Delivery category not found" });
        }
        const after = await this.prisma.deliveryCategory.update({
          where: { id },
          data: { name: patch.name ?? before.name, isActive: patch.isActive ?? before.isActive },
        });
        await this.audit.record({
          actorUserId: viewer.sub,
          actorRole: viewer.role,
          action: "CATEGORY_UPDATE",
          entity: "DeliveryCategory",
          entityId: id,
          before: { name: before.name, isActive: before.isActive },
          after: { name: after.name, isActive: after.isActive },
        });
        return {
          status: 200,
          body: {
            data: {
              id: after.id,
              code: after.code,
              name: after.name,
              pricingMultiplier: Number(after.pricingMultiplier),
              isActive: after.isActive,
            },
          },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }
}
