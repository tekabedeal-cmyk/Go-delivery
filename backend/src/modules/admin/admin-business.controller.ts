import { BadRequestException, Body, Controller, Get, Inject, Param, Patch, Post } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { UserRole } from "@prisma/client";
import { z } from "zod";

import { CurrentUser, Roles, type AuthUser } from "../../common/auth";
import { hashPassword } from "../../common/password.util";
import { PrismaService } from "../../common/prisma.service";

const phone = z.string().regex(/^\+?[0-9]{7,15}$/);
const createSchema = z.object({
  name: z.string().min(2).max(120), slug: z.string().regex(/^[a-z0-9-]{2,80}$/), address: z.string().min(5).max(240),
  phone, loginPhone: phone, loginEmail: z.string().email(), latitude: z.number().gte(-90).lte(90), longitude: z.number().gte(-180).lte(180),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
}).strict();
const updateSchema = createSchema.omit({ loginPhone: true, loginEmail: true, slug: true }).partial().extend({ isActive: z.boolean().optional() }).strict();
const menuPatchSchema = z.object({ price: z.number().int().positive().optional(), isAvailable: z.boolean().optional() }).refine((value) => value.price !== undefined || value.isAvailable !== undefined, "At least one menu change is required");
function parse<T>(schema: z.ZodType<T>, body: unknown): T { const checked = schema.safeParse(body); if (!checked.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Invalid business details", details: checked.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) }); return checked.data; }
function firstPassword(): string { return `Ar!${randomBytes(8).toString("base64url")}9`; }

/** Owner-only tenant provisioning. The initial password is returned once in
 * the create response and is never stored or exposed again. */
@Roles("ADMIN")
@Controller("admin/businesses")
export class AdminBusinessesController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  async list(): Promise<unknown> {
    const rows = await this.prisma.business.findMany({ orderBy: { createdAt: "desc" }, include: { _count: { select: { menuItems: true, orders: true, members: true } } } });
    return { data: rows.map((business) => ({ id: business.id, name: business.name, slug: business.slug, address: business.address, phone: business.phone, latitude: Number(business.latitude), longitude: Number(business.longitude), accentColor: business.accentColor, isActive: business.isActive, createdAt: business.createdAt.toISOString(), menuItems: business._count.menuItems, orders: business._count.orders, members: business._count.members })) };
  }

  @Post()
  async create(@Body() body: unknown, @CurrentUser() admin: AuthUser): Promise<unknown> {
    const input = parse(createSchema, body); const temporaryPassword = firstPassword();
    const created = await this.prisma.$transaction(async (tx) => {
      const business = await tx.business.create({ data: { name: input.name, slug: input.slug, address: input.address, phone: input.phone, latitude: input.latitude, longitude: input.longitude, accentColor: input.accentColor ?? "#123B35" } });
      const user = await tx.user.create({ data: { role: UserRole.BUSINESS, phone: input.loginPhone, email: input.loginEmail, passwordHash: hashPassword(temporaryPassword), businessMemberships: { create: { businessId: business.id, role: "OWNER" } } } });
      await tx.auditEvent.create({ data: { actorUserId: admin.sub, actorRole: "ADMIN", action: "BUSINESS_CREATED", entity: "Business", entityId: business.id, afterJson: { slug: business.slug, loginEmail: user.email } } });
      return business;
    });
    return { data: { id: created.id, name: created.name, slug: created.slug, credentials: { email: input.loginEmail, temporaryPassword } } };
  }

  @Patch(":id")
  async update(@Param("id") id: string, @Body() body: unknown, @CurrentUser() admin: AuthUser): Promise<unknown> {
    const patch = parse(updateSchema, body); const business = await this.prisma.business.update({ where: { id }, data: patch });
    await this.prisma.auditEvent.create({ data: { actorUserId: admin.sub, actorRole: "ADMIN", action: "BUSINESS_UPDATED", entity: "Business", entityId: business.id, afterJson: patch } });
    return { data: { id: business.id, name: business.name, isActive: business.isActive } };
  }

  @Get(":id/menu")
  async menu(@Param("id") id: string): Promise<unknown> {
    const items = await this.prisma.businessMenuItem.findMany({ where: { businessId: id }, orderBy: [{ category: "asc" }, { name: "asc" }] });
    return { data: items.map((item) => ({ id: item.id, category: item.category, name: item.name, price: item.price, isAvailable: item.isAvailable })) };
  }

  @Patch(":businessId/menu/:itemId")
  async updateMenuItem(@Param("businessId") businessId: string, @Param("itemId") itemId: string, @Body() body: unknown, @CurrentUser() admin: AuthUser): Promise<unknown> {
    const patch = parse(menuPatchSchema, body);
    const owned = await this.prisma.businessMenuItem.findFirst({ where: { id: itemId, businessId } });
    if (!owned) throw new BadRequestException({ code: "MENU_ITEM_NOT_FOUND", message: "Menu item not found for this business" });
    const item = await this.prisma.businessMenuItem.update({ where: { id: itemId }, data: patch });
    await this.prisma.auditEvent.create({ data: { actorUserId: admin.sub, actorRole: "ADMIN", action: "BUSINESS_MENU_ITEM_UPDATED", entity: "BusinessMenuItem", entityId: item.id, afterJson: patch } });
    return { data: { id: item.id, price: item.price, isAvailable: item.isAvailable } };
  }
}
