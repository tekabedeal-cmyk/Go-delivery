import { BadRequestException, Body, Controller, Get, Inject, Post, UseGuards } from "@nestjs/common";
import { z } from "zod";

import { Public } from "../../common/auth";
import { RateLimitGuard } from "../../common/rate-limit";
import { PrismaService } from "../../common/prisma.service";
import { PricingService } from "./pricing.service";

const geoSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .strict();

// .strict(): unknown fields (e.g. a client-supplied price) are rejected (§17.3).
const quoteSchema = z
  .object({
    categoryCode: z.string().min(1),
    pickup: geoSchema,
    dropoff: geoSchema,
  })
  .strict();

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: "Invalid request body",
      details: result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    });
  }
  return result.data;
}

/**
 * Public configuration surface (§18.8): binding quote (server-computed, no
 * client price), active categories, active zone polygons. Rate-limited
 * (standard tier) because the quote runs zone + pricing queries.
 */
@Public()
@UseGuards(RateLimitGuard)
@Controller("pricing")
export class PricingController {
  constructor(
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Post("quote")
  async quote(@Body() body: unknown): Promise<unknown> {
    const input = parse(quoteSchema, body);
    const quote = await this.pricing.quote(input.categoryCode, input.pickup, input.dropoff);
    return { data: quote };
  }
}

@Public()
@Controller()
export class PublicConfigController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get("categories")
  async categories(): Promise<unknown> {
    const rows = await this.prisma.deliveryCategory.findMany({
      where: { isActive: true },
      select: { code: true, name: true, pricingMultiplier: true },
      orderBy: { code: "asc" },
    });
    return {
      data: rows.map((r) => ({ code: r.code, name: r.name, pricingMultiplier: Number(r.pricingMultiplier) })),
    };
  }

  @Get("zones")
  async zones(): Promise<unknown> {
    interface ZoneGeo {
      id: string;
      name: string;
      geojson: unknown;
    }
    const rows = await this.prisma.$queryRaw<ZoneGeo[]>`
      SELECT id, name, ST_AsGeoJSON(polygon)::json AS geojson
      FROM "ServiceZone"
      WHERE "isActive" = true
      ORDER BY name`;
    return {
      data: rows.map((r) => ({ id: r.id, name: r.name, geometry: r.geojson })),
    };
  }
}
