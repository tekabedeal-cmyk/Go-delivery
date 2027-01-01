import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";

import { PrismaService } from "../../common/prisma.service";
import { RateLimitService } from "../../common/rate-limit";
import { PricingController, PublicConfigController } from "./pricing.controller";
import { PricingService } from "./pricing.service";

/**
 * Configurable pricing rules engine (MVP-SPEC §12): server-authoritative
 * quotes (F3 stateless signed tokens), zone eligibility via PostGIS (§13.2),
 * A3 ±10%/±25 ETB re-quote tolerance at creation. Seeds: A1 rule
 * (10000/1800/12000 cents) + A2 charges in AppSetting. Admin rule CRUD (§18.9)
 * lands with the zones/pricing admin task.
 */
@Module({
  imports: [JwtModule.register({})],
  controllers: [PricingController, PublicConfigController],
  providers: [PrismaService, RateLimitService, PricingService],
  exports: [PricingService],
})
export class PricingModule {}
