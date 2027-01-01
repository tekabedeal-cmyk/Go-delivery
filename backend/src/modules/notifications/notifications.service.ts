import { Inject, Injectable } from "@nestjs/common";

import { Prisma } from "@prisma/client";

import { PrismaService } from "../../common/prisma.service";

/**
 * In-app inbox writes (MVP-SPEC §16): the durable source of truth, with
 * push/SMS staying best-effort behind the provider adapters (§16.2). One
 * place writes Notification rows so the offer loop, watchdogs and incident
 * flows cannot drift apart on channel/payload shape.
 *
 * Callers invoke this post-commit — an alert must never roll back the
 * action that caused it, so no caller runs it inside its own transaction.
 */
@Injectable()
export class NotificationsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Active admin accounts — the ops audience for watchdogs and incidents. */
  async adminIds(): Promise<string[]> {
    const admins = await this.prisma.user.findMany({
      where: { role: "ADMIN", status: "ACTIVE" },
      select: { id: true },
    });
    return admins.map((a) => a.id);
  }

  /** Owner + assigned driver of a delivery (§16 lifecycle alerts). */
  async participantIds(deliveryId: string): Promise<string[]> {
    const delivery = await this.prisma.delivery.findUnique({
      where: { id: deliveryId },
      include: { assignments: { where: { status: "ACCEPTED" }, take: 1, orderBy: { offeredAt: "desc" } } },
    });
    if (!delivery) return [];
    const driverId = delivery.assignments[0]?.driverId;
    return driverId ? [delivery.customerId, driverId] : [delivery.customerId];
  }

  async notify(
    userIds: string[],
    eventType: string,
    deliveryId: string,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    if (userIds.length === 0) return;
    await this.prisma.notification.createMany({
      data: userIds.map((userId) => ({
        userId,
        channel: "IN_APP" as const,
        eventType,
        payloadJson: payload,
        deliveryId,
      })),
    });
  }

  async notifyAdmins(
    eventType: string,
    deliveryId: string,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.notify(await this.adminIds(), eventType, deliveryId, payload);
  }
}
