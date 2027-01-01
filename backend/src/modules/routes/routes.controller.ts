import { BadRequestException, Body, Controller, Inject, Post, UseGuards } from "@nestjs/common";
import { z } from "zod";

import { Public } from "../../common/auth";
import { RateLimitGuard } from "../../common/rate-limit";
import { RoutesService } from "./routes.service";

const pointSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict();
const previewSchema = z.object({ origin: pointSchema, destination: pointSchema }).strict();

@Public()
@UseGuards(RateLimitGuard)
@Controller("routes")
export class RoutesController {
  constructor(@Inject(RoutesService) private readonly routes: RoutesService) {}

  @Post("preview")
  async preview(@Body() body: unknown) {
    const parsed = previewSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "origin and destination must be valid map points",
        details: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
      });
    }
    return { data: await this.routes.preview(parsed.data.origin, parsed.data.destination) };
  }
}
