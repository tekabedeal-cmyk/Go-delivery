import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";

import { AuditService } from "../audit/audit.service";

import { PrismaService } from "../../common/prisma.service";
import { RateLimitService } from "../../common/rate-limit";
import { PricingModule } from "../pricing/pricing.module";
import { ZonesService } from "../zones/zones.service";
import { AssignmentsModule } from "../assignments/assignments.module";
import { DeliveriesModule } from "../deliveries/deliveries.module";
import {
  AdminCategoriesController,
  AdminPricingController,
  AdminZonesController,
} from "./admin.config.controller";
import {
  AdminDeliveriesController,
  AdminDriverApprovalsController,
  AdminIncidentsController,
} from "./admin.controller";
import { AdminBusinessesController } from "./admin-business.controller";
import { AdminPaymentsController } from "./admin-payments.controller";

/**
 * Ops endpoints for the admin dashboard (MVP-SPEC §9): 4-class permission
 * model, Sensitive actions require typed reason + audit, PII masked by
 * default with audited reveal. Phase 1: §18.6 delivery operations
 * (assign/reassign/cancel/complete, each audited per §9.2).
 */
@Module({
  // AssignmentsModule: reassign re-enters CONFIRMED → the §11 offer loop
  // re-dispatches (spec §11.2 "on delivery entering CONFIRMED"). PricingModule
  // exports PricingService so the §9.1.12 preview uses the same engine the
  // quote API uses; ZonesService is provided here (its PostGIS CRUD (§13.5)
  // has no other controller yet) with the shared §9.2 AuditService.
  imports: [JwtModule.register({}), DeliveriesModule, AssignmentsModule, PricingModule],
  controllers: [
    AdminDeliveriesController,
    AdminIncidentsController,
    AdminZonesController,
    AdminPricingController,
    AdminCategoriesController,
    AdminDriverApprovalsController,
    AdminBusinessesController,
    AdminPaymentsController,
  ],
  providers: [PrismaService, RateLimitService, AuditService, ZonesService],
})
export class AdminModule {}
