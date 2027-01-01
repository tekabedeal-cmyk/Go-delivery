import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";

import { PrismaService } from "../../common/prisma.service";
import { RateLimitService } from "../../common/rate-limit";
import { AssignmentsModule } from "../assignments/assignments.module";
import { MediaModule } from "../media/media.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { NotificationsService } from "../notifications/notifications.service";
import { PricingModule } from "../pricing/pricing.module";
import { DeliveryStateService } from "./delivery-state.service";
import { DeliveriesService } from "./deliveries.service";
import { DriverEarningsService } from "./earnings.service";
import { IncidentsService } from "./incidents.service";
import {
  DeliveriesController,
  DriverOffersController,
  OfferActionsController,
} from "./deliveries.controller";

/**
 * Delivery lifecycle (MVP-SPEC §10): DeliveryStateService is the single
 * writer — it evaluates each transition against the pure §10.2/§10.3 state
 * machine, then applies status + exactly one DeliveryEvent atomically.
 * HTTP surface implements the §18.3/§18.4/§18.5 contracts.
 */
@Module({
  // JwtModule: the global guards' RateLimitGuard dependency chain needs no
  // JWT here, but OffersController's module-level guards live in this module.
  // AssignmentsModule: the §11 engine (dispatch on CONFIRMED + after declines).
  imports: [JwtModule.register({}), PricingModule, AssignmentsModule, MediaModule, NotificationsModule],
  controllers: [DeliveriesController, DriverOffersController, OfferActionsController],
  providers: [PrismaService, RateLimitService, DeliveryStateService, DeliveriesService, NotificationsService, IncidentsService, DriverEarningsService],
  exports: [DeliveryStateService, DeliveriesService, IncidentsService],
})
export class DeliveriesModule {}
