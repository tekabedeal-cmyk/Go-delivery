import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Business, FoodOrderStatus, Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";

import { PrismaService } from "../../common/prisma.service";
import { AuthUser } from "../../common/auth";
import { AssignmentService } from "../assignments/assignment.service";
import { DeliveryStateService } from "../deliveries/delivery-state.service";
import { MediaStorageService } from "../media/media-storage.service";

type Endpoint = { address: string; contactName: string; contactPhone: string; lat: number; lng: number };
type OrderLine = { menuItemId: string; quantity: number; notes?: string };
type CreateOrder = { businessSlug: string; lines: OrderLine[]; dropoff: Endpoint; customerNote?: string };
type PaymentSubmission = { method: "TELEBIRR" | "CBE"; reference: string; receiptUrl: string };
type OrderAction = { action: "ACCEPT" | "PREPARE" | "READY" | "REJECT"; rejectionReason?: string };
type BusinessAccess = { isAdmin: true; business: null } | { isAdmin: false; business: Business };

const ACTIONS: Record<OrderAction["action"], { from: FoodOrderStatus[]; to: FoodOrderStatus }> = {
  ACCEPT: { from: ["SUBMITTED"], to: "ACCEPTED" },
  PREPARE: { from: ["ACCEPTED"], to: "PREPARING" },
  READY: { from: ["PREPARING"], to: "READY_FOR_RIDER" },
  REJECT: { from: ["SUBMITTED"], to: "REJECTED" },
};

function orderCode(): string { return `FO-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${randomBytes(3).toString("hex").toUpperCase()}`; }
function deliveryCode(): string { return `GF-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${randomBytes(3).toString("hex").toUpperCase()}`; }
function asSnapshot(point: Endpoint): Prisma.InputJsonObject {
  return { address: point.address, contactName: point.contactName, contactPhone: point.contactPhone, point: { lat: point.lat, lng: point.lng } };
}

@Injectable()
export class BusinessService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DeliveryStateService) private readonly deliveryState: DeliveryStateService,
    @Inject(AssignmentService) private readonly assignments: AssignmentService,
    @Inject(MediaStorageService) private readonly media: MediaStorageService,
  ) {}

  private async access(viewer: AuthUser): Promise<BusinessAccess> {
    if (viewer.role === "ADMIN") return { isAdmin: true, business: null };
    if (viewer.role !== "BUSINESS") throw new NotFoundException({ code: "BUSINESS_NOT_FOUND", message: "Business account is unavailable" });
    const userId = viewer.sub;
    const member = await this.prisma.businessMember.findFirst({ where: { userId }, include: { business: true } });
    if (!member || !member.business.isActive) throw new NotFoundException({ code: "BUSINESS_NOT_FOUND", message: "Business account is unavailable" });
    return { isAdmin: false, business: member.business };
  }

  async me(viewer: AuthUser): Promise<unknown> {
    const access = await this.access(viewer);
    if (access.isAdmin) {
      return { id: "go-foodie-owner", name: "Go Foodie Café & Restaurant", slug: "go-foodie", logoUrl: null, accentColor: "#7A3F1C", address: "Go Foodie restaurant operations", unreadOrders: await this.prisma.foodOrder.count({ where: { status: "SUBMITTED" } }) };
    }
    const { business } = access;
    return { id: business.id, name: business.name, slug: business.slug, logoUrl: business.logoUrl, accentColor: business.accentColor, address: business.address, unreadOrders: await this.prisma.foodOrder.count({ where: { businessId: business.id, status: "SUBMITTED" } }) };
  }

  async createOrder(customerId: string, input: CreateOrder): Promise<unknown> {
    const business = await this.prisma.business.findUnique({ where: { slug: input.businessSlug } });
    if (!business || !business.isActive) throw new NotFoundException({ code: "BUSINESS_NOT_FOUND", message: "Business is unavailable" });
    const ids = [...new Set(input.lines.map((line) => line.menuItemId))];
    const items = await this.prisma.businessMenuItem.findMany({ where: { sourceKey: { in: ids }, businessId: business.id, isAvailable: true } });
    if (items.length !== ids.length) throw new BadRequestException({ code: "MENU_ITEM_UNAVAILABLE", message: "One or more selected menu items are unavailable" });
    const byId = new Map(items.map((item) => [item.sourceKey, item]));
    const subtotal = input.lines.reduce((sum, line) => sum + (byId.get(line.menuItemId)?.price ?? 0) * line.quantity, 0);
    if (!Number.isSafeInteger(subtotal) || subtotal <= 0) throw new BadRequestException({ code: "INVALID_TOTAL", message: "Order total is invalid" });
    const order = await this.prisma.foodOrder.create({
      data: {
        code: orderCode(), businessId: business.id, customerId, status: "PAYMENT_PENDING", paymentStatus: "AWAITING_PROOF", dropoffSnapshot: asSnapshot(input.dropoff), customerNote: input.customerNote ?? null,
        subtotal, total: subtotal,
        lines: { create: input.lines.map((line) => { const item = byId.get(line.menuItemId)!; return { name: item.name, unitPrice: item.price, quantity: line.quantity, notes: line.notes ?? null }; }) },
      }, include: { lines: true },
    });
    return { id: order.id, code: order.code, status: order.status, subtotal: order.subtotal, total: order.total, lines: order.lines };
  }

  async submitPayment(customerId: string, orderId: string, input: PaymentSubmission): Promise<unknown> {
    const order = await this.prisma.foodOrder.findFirst({ where: { id: orderId, customerId } });
    if (!order) throw new NotFoundException({ code: "ORDER_NOT_FOUND", message: "Order not found" });
    if (!["AWAITING_PROOF", "REJECTED"].includes(order.paymentStatus)) throw new ConflictException({ code: "PAYMENT_ALREADY_SUBMITTED", message: "Payment proof is already being reviewed or approved" });
    await this.media.assertPaymentReceiptExists(order.id, input.receiptUrl);
    const updated = await this.prisma.foodOrder.update({ where: { id: order.id }, data: { paymentMethod: input.method, paymentReference: input.reference.trim(), paymentReceiptUrl: input.receiptUrl, paymentStatus: "UNDER_REVIEW", paymentReviewNote: null } });
    return { id: updated.id, code: updated.code, status: updated.status, paymentStatus: updated.paymentStatus };
  }

  async publicMenu(slug: string): Promise<unknown> {
    const business = await this.prisma.business.findUnique({ where: { slug }, select: { id: true, name: true, menuItems: { where: { isAvailable: true }, orderBy: [{ category: "asc" }, { name: "asc" }] } } });
    if (!business) throw new NotFoundException({ code: "BUSINESS_NOT_FOUND", message: "Business is unavailable" });
    return { name: business.name, items: business.menuItems.map((item) => ({ id: item.id, sourceKey: item.sourceKey, category: item.category, name: item.name, price: item.price })) };
  }

  async customerOrder(customerId: string, orderId: string): Promise<unknown> {
    const order = await this.prisma.foodOrder.findFirst({
      where: { id: orderId, customerId }, include: { business: true, lines: true, delivery: true },
    });
    if (!order) throw new NotFoundException({ code: "ORDER_NOT_FOUND", message: "Order not found" });
    return {
      id: order.id, code: order.code, status: order.status, paymentStatus: order.paymentStatus, paymentReviewNote: order.paymentReviewNote, businessName: order.business.name,
      total: order.total, createdAt: order.createdAt.toISOString(), dropoff: order.dropoffSnapshot, lines: order.lines,
      delivery: order.delivery ? { id: order.delivery.id, status: order.delivery.status } : null,
      canCancel: order.status === "PAYMENT_PENDING" || order.status === "SUBMITTED",
    };
  }

  async customerOrders(customerId: string): Promise<unknown[]> {
    const orders = await this.prisma.foodOrder.findMany({
      where: { customerId },
      include: { business: true, lines: true, delivery: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return orders.map((order) => ({
      id: order.id,
      code: order.code,
      status: order.status,
      paymentStatus: order.paymentStatus,
      paymentReviewNote: order.paymentReviewNote,
      businessName: order.business.name,
      total: order.total,
      createdAt: order.createdAt.toISOString(),
      dropoff: order.dropoffSnapshot,
      lines: order.lines,
      delivery: order.delivery ? { id: order.delivery.id, status: order.delivery.status } : null,
      canCancel: order.status === "PAYMENT_PENDING" || order.status === "SUBMITTED",
    }));
  }

  async cancelCustomerOrder(customerId: string, orderId: string): Promise<unknown> {
    const result = await this.prisma.foodOrder.updateMany({
      where: { id: orderId, customerId, status: { in: ["PAYMENT_PENDING", "SUBMITTED"] } }, data: { status: "CANCELLED" },
    });
    if (result.count !== 1) throw new ConflictException({ code: "ORDER_CANNOT_BE_CANCELLED", message: "This order can no longer be cancelled because the business has started handling it" });
    return { id: orderId, status: "CANCELLED" };
  }

  async listOrders(viewer: AuthUser): Promise<unknown> {
    const access = await this.access(viewer);
    const orders = await this.prisma.foodOrder.findMany({ where: { ...(access.isAdmin ? {} : { businessId: access.business.id }), status: { in: ["SUBMITTED", "ACCEPTED", "PREPARING", "READY_FOR_RIDER"] } }, include: { lines: true }, orderBy: { createdAt: "asc" } });
    return orders.map((order) => ({ ...order, subtotal: order.subtotal, total: order.total }));
  }

  async actOnOrder(viewer: AuthUser, orderId: string, input: OrderAction): Promise<unknown> {
    const access = await this.access(viewer);
    const transition = ACTIONS[input.action];
    if (input.action === "REJECT" && !input.rejectionReason) throw new BadRequestException({ code: "REJECTION_REASON_REQUIRED", message: "A rejection reason is required" });
    const result = await this.prisma.$transaction(async (tx) => {
      const order = access.isAdmin
        ? await tx.foodOrder.findUnique({ where: { id: orderId }, include: { lines: true, business: true } })
        : await tx.foodOrder.findFirst({ where: { id: orderId, businessId: access.business.id }, include: { lines: true, business: true } });
      if (!order) throw new NotFoundException({ code: "ORDER_NOT_FOUND", message: "Order not found" });
      if (!transition.from.includes(order.status)) throw new ConflictException({ code: "INVALID_ORDER_TRANSITION", message: `Cannot ${input.action.toLowerCase()} an order in ${order.status}` });
      const updated = await tx.foodOrder.update({ where: { id: order.id }, data: {
        status: transition.to,
        acceptedAt: input.action === "ACCEPT" ? new Date() : undefined,
        readyAt: input.action === "READY" ? new Date() : undefined,
        rejectedAt: input.action === "REJECT" ? new Date() : undefined,
        rejectionReason: input.action === "REJECT" ? input.rejectionReason : undefined,
      } });
      if (input.action !== "READY") return { order: updated, deliveryId: null };

      const category = await tx.deliveryCategory.findUnique({ where: { code: "food" } });
      if (!category) throw new BadRequestException({ code: "FOOD_CATEGORY_MISSING", message: "Food delivery category is unavailable" });
      const pickup = { address: order.business.address, contactName: order.business.name, contactPhone: order.business.phone, lat: Number(order.business.latitude), lng: Number(order.business.longitude) };
      const delivery = await tx.delivery.create({ data: {
        code: deliveryCode(), customerId: order.customerId, categoryId: category.id, status: "REQUESTED", pickupSnapshot: asSnapshot(pickup), dropoffSnapshot: order.dropoffSnapshot as Prisma.InputJsonValue,
        itemDescription: order.lines.map((line) => `${line.quantity}× ${line.name}`).join(", "), notes: order.customerNote, quotedPrice: order.deliveryFee, finalPrice: order.deliveryFee, foodOrderId: order.id,
      } });
      await this.deliveryState.applyIn(tx, delivery.id, { to: "CONFIRMED", actorRole: "SYSTEM" });
      return { order: updated, deliveryId: delivery.id };
    });
    if (result.deliveryId) await this.assignments.dispatch(result.deliveryId);
    return { id: result.order.id, code: result.order.code, status: result.order.status, deliveryId: result.deliveryId };
  }
}
