import { Module } from "@nestjs/common";

import { PrismaService } from "../../common/prisma.service";
import { AssignmentService } from "./assignment.service";

/**
 * Driver offer/accept engine (MVP-SPEC §11): sequential exclusive offers,
 * 60s server-side timeout, 3-distinct-driver cap, immediate watchdog on
 * exhaustion — seeds from AppSetting (B1/B2/B3). B22 resolved round 10
 * (coarse fix at online-toggle + zone match) — engine implemented.
 */
@Module({
  providers: [PrismaService, AssignmentService],
  exports: [AssignmentService],
})
export class AssignmentsModule {}
