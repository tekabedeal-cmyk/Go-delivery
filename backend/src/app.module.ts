import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ConfigModule } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";

import { HttpExceptionFilter } from "./common/http-exception.filter";
import { JwtAuthGuard, RolesGuard } from "./common/auth";
import { AssignmentsModule } from "./modules/assignments/assignments.module";
import { AuditModule } from "./modules/audit/audit.module";
import { BusinessModule } from "./modules/business/business.module";
import { AuthModule } from "./modules/auth/auth.module";
import { AdminModule } from "./modules/admin/admin.module";
import { DeliveriesModule } from "./modules/deliveries/deliveries.module";
import { LocationsModule } from "./modules/locations/locations.module";
import { MediaModule } from "./modules/media/media.module";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { PricingModule } from "./modules/pricing/pricing.module";
import { RoutesModule } from "./modules/routes/routes.module";
import { UsersModule } from "./modules/users/users.module";
import { ZonesModule } from "./modules/zones/zones.module";

/**
 * Root application module. Module layout is the backend list from
 * PROPOSAL-v1 §3 (1:1 with the spec's areas); each module ships as a stub
 * in Phase 0 and gains its providers/controller as its feature is built
 * (PRE-FEATURE §24 decisions apply per feature).
 */
@Module({
  imports: [
    // Local overrides (ignored by git) are loaded before backend/.env.
    ConfigModule.forRoot({ isGlobal: true, envFilePath: [".env.local", ".env"] }),
    // JwtService for the global JwtAuthGuard (guard verifies with the env secret).
    JwtModule.register({}),
    AuthModule,
    UsersModule,
    DeliveriesModule,
    AssignmentsModule,
    PricingModule,
    RoutesModule,
    ZonesModule,
    LocationsModule,
    MediaModule,
    NotificationsModule,
    AdminModule,
    AuditModule,
    BusinessModule,
  ],
  providers: [
    // §18.0: one error envelope for every failure; §18.0/§15.5: Bearer JWT
    // on every route unless @Public(), then role checks (@Roles).
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
