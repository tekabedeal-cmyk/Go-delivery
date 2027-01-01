import { BadRequestException, Body, Controller, Get, Inject, Patch } from "@nestjs/common";
import { z } from "zod";

import { AuthUser, CurrentUser } from "../../common/auth";
import { PrismaService } from "../../common/prisma.service";

/**
 * Current-profile surface (MVP-SPEC §18.2): GET /me returns the §18.2
 * shape; PATCH /me updates the own name only. Phone-number change is an
 * admin-assisted, audited flow (§15.3) — not yet implemented, so it is
 * rejected explicitly rather than silently accepted.
 */

const patchSchema = z.object({ name: z.string().min(2).max(120) }).strict();

@Controller("me")
export class MeController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  async me(@CurrentUser() viewer: AuthUser): Promise<unknown> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: viewer.sub },
      include: { customerProfile: true, driverProfile: true },
    });
    return {
      data: {
        id: user.id,
        role: user.role,
        name: user.customerProfile?.name ?? user.driverProfile?.name ?? null,
        phone: user.phone,
        email: user.email,
        status: user.status,
        driverStatus: user.driverProfile?.status ?? null,
        isOnline: user.driverProfile?.isOnline ?? null,
        docsStatus: user.driverProfile?.docsStatus ?? null,
      },
    };
  }

  @Patch()
  async update(@Body() body: unknown, @CurrentUser() viewer: AuthUser): Promise<unknown> {
    const result = patchSchema.safeParse(body);
    if (!result.success) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Only `name` can be updated here; phone changes are admin-assisted (§15.3)",
      });
    }
    if (viewer.role === "CUSTOMER") {
      await this.prisma.customerProfile.upsert({
        where: { userId: viewer.sub },
        update: { name: result.data.name },
        create: { userId: viewer.sub, name: result.data.name },
      });
    } else if (viewer.role === "DRIVER") {
      const existing = await this.prisma.driverProfile.findUnique({ where: { userId: viewer.sub }, select: { userId: true } });
      if (!existing) {
        throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Submit a driver application before editing the profile name" });
      }
      await this.prisma.driverProfile.update({
        where: { userId: viewer.sub },
        data: { name: result.data.name },
      });
    } else {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Admin profiles are seeded (§24 C2); name changes go through ops",
      });
    }
    return this.me(viewer);
  }
}
