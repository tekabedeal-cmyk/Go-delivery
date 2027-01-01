import { Module } from "@nestjs/common";

import { PrismaService } from "../../common/prisma.service";
import { AssignmentsModule } from "../assignments/assignments.module";
import { DeliveriesModule } from "../deliveries/deliveries.module";
import { MediaModule } from "../media/media.module";
import { BusinessController } from "./business.controller";
import { BusinessService } from "./business.service";

@Module({
  imports: [AssignmentsModule, DeliveriesModule, MediaModule],
  controllers: [BusinessController],
  providers: [PrismaService, BusinessService],
})
export class BusinessModule {}
