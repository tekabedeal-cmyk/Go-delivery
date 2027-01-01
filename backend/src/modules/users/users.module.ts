import { Module } from "@nestjs/common";

import { PrismaService } from "../../common/prisma.service";
import { MeController } from "./users.controller";

/** Customer & driver profiles, addresses (MVP-SPEC §19, §14.1, §18.2). */
@Module({
  controllers: [MeController],
  providers: [PrismaService],
})
export class UsersModule {}
