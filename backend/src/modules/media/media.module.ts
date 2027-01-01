import { Module } from "@nestjs/common";

import { PrismaService } from "../../common/prisma.service";
import { MediaController } from "./media.controller";
import { MediaStorageService } from "./media-storage.service";

@Module({
  controllers: [MediaController],
  providers: [PrismaService, MediaStorageService],
  exports: [MediaStorageService],
})
export class MediaModule {}
