import { BadRequestException, Body, Controller, Get, Inject, Param, Post } from "@nestjs/common";
import { z } from "zod";

import { CurrentUser, Roles, type AuthUser } from "../../common/auth";
import { PrismaService } from "../../common/prisma.service";

const actionSchema = z.object({ action: z.enum(["APPROVE", "REJECT"]), note: z.string().min(3).max(300).optional() }).refine((value) => value.action === "APPROVE" || value.note, "A rejection reason is required");

/** Back-office payment verification: only approved proof releases an order to the kitchen queue. */
@Roles("ADMIN")
@Controller("admin/payments")
export class AdminPaymentsController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  async list(): Promise<unknown> {
    const rows = await this.prisma.foodOrder.findMany({ where: { paymentStatus: "UNDER_REVIEW" }, include: { business: true, customer: { include: { customerProfile: true } }, lines: true }, orderBy: { updatedAt: "asc" } });
    return { data: rows.map((order) => ({ id: order.id, code: order.code, total: order.total, createdAt: order.createdAt.toISOString(), paymentMethod: order.paymentMethod, paymentReference: order.paymentReference, paymentReceiptUrl: order.paymentReceiptUrl, customerName: order.customer.customerProfile?.name ?? "Customer", customerPhone: order.customer.phone, businessName: order.business.name, lines: order.lines.map((line) => ({ name: line.name, quantity: line.quantity })) })) };
  }

  @Post(":id/review")
  async review(@Param("id") id: string, @Body() body: unknown, @CurrentUser() admin: AuthUser): Promise<unknown> {
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Choose approve or provide a rejection reason", details: parsed.error.issues.map((issue) => issue.message) });
    const order = await this.prisma.foodOrder.findUnique({ where: { id } });
    if (!order || order.paymentStatus !== "UNDER_REVIEW") throw new BadRequestException({ code: "PAYMENT_NOT_REVIEWABLE", message: "This payment is no longer waiting for review" });
    const approved = parsed.data.action === "APPROVE";
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.foodOrder.update({ where: { id }, data: { paymentStatus: approved ? "APPROVED" : "REJECTED", status: approved ? "SUBMITTED" : "PAYMENT_PENDING", paymentReviewedAt: new Date(), paymentReviewNote: parsed.data.note ?? null } });
      await tx.auditEvent.create({ data: { actorUserId: admin.sub, actorRole: "ADMIN", action: approved ? "PAYMENT_APPROVED" : "PAYMENT_REJECTED", entity: "FoodOrder", entityId: result.id, afterJson: { paymentReference: result.paymentReference, note: parsed.data.note ?? null } } });
      return result;
    });
    return { data: { id: updated.id, code: updated.code, status: updated.status, paymentStatus: updated.paymentStatus } };
  }
}
