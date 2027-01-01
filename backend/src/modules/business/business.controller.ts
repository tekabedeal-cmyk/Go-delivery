import { BadRequestException, Body, Controller, Get, Inject, Param, Post } from "@nestjs/common";
import { z } from "zod";

import { CurrentUser, Public, Roles, type AuthUser } from "../../common/auth";
import { BusinessService } from "./business.service";

const lineSchema = z.object({ menuItemId: z.string().min(1).max(180), quantity: z.number().int().min(1).max(20), notes: z.string().max(240).optional() });
const endpointSchema = z.object({ address: z.string().min(3).max(240), contactName: z.string().min(1).max(120), contactPhone: z.string().min(7).max(20), lat: z.number().gte(-90).lte(90), lng: z.number().gte(-180).lte(180) });
const createSchema = z.object({ businessSlug: z.string().min(2).max(80), lines: z.array(lineSchema).min(1).max(30), dropoff: endpointSchema, customerNote: z.string().max(500).optional() }).strict();
const paymentSchema = z.object({ method: z.enum(["TELEBIRR", "CBE"]), reference: z.string().min(3).max(120), receiptUrl: z.string().min(20).max(300) }).strict();
const actionSchema = z.object({ action: z.enum(["ACCEPT", "PREPARE", "READY", "REJECT"]), rejectionReason: z.string().min(2).max(300).optional() }).strict();

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Invalid request body", details: result.error.issues });
  return result.data;
}

@Controller()
export class BusinessController {
  constructor(@Inject(BusinessService) private readonly business: BusinessService) {}

  /** Customer checkout: creates a restaurant order, never a driver job. */
  @Post("food-orders")
  @Roles("CUSTOMER")
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<unknown> {
    return { data: await this.business.createOrder(user.sub, parse(createSchema, body)) };
  }

  /** Customer-owned order history for restoring status across devices. */
  @Get("food-orders")
  @Roles("CUSTOMER")
  async customerOrders(@CurrentUser() user: AuthUser): Promise<unknown> {
    return { data: await this.business.customerOrders(user.sub) };
  }

  /** Customer order tracking is separate from the cart draft. */
  @Get("food-orders/:id")
  @Roles("CUSTOMER")
  async customerOrder(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<unknown> {
    return { data: await this.business.customerOrder(user.sub, id) };
  }

  @Post("food-orders/:id/payment")
  @Roles("CUSTOMER")
  async submitPayment(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown): Promise<unknown> {
    return { data: await this.business.submitPayment(user.sub, id, parse(paymentSchema, body)) };
  }

  @Post("food-orders/:id/cancel")
  @Roles("CUSTOMER")
  async cancelCustomerOrder(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<unknown> {
    return { data: await this.business.cancelCustomerOrder(user.sub, id) };
  }

  @Get("business/me")
  @Roles("BUSINESS", "ADMIN")
  async me(@CurrentUser() user: AuthUser): Promise<unknown> { return { data: await this.business.me(user) }; }

  @Get("business/orders")
  @Roles("BUSINESS", "ADMIN")
  async list(@CurrentUser() user: AuthUser): Promise<unknown> { return { data: await this.business.listOrders(user) }; }

  @Get("businesses/:slug/menu")
  @Public()
  async menu(@Param("slug") slug: string): Promise<unknown> {
    return { data: await this.business.publicMenu(slug) };
  }

  @Post("business/orders/:id/action")
  @Roles("BUSINESS", "ADMIN")
  async action(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown): Promise<unknown> {
    return { data: await this.business.actOnOrder(user, id, parse(actionSchema, body)) };
  }
}

