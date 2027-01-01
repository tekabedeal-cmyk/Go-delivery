import { Module } from "@nestjs/common";

import { RateLimitService } from "../../common/rate-limit";
import { RoutesController } from "./routes.controller";
import { RoutesService } from "./routes.service";

@Module({ controllers: [RoutesController], providers: [RateLimitService, RoutesService] })
export class RoutesModule {}
