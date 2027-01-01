import { Inject, Injectable } from "@nestjs/common";

import { Prisma } from "@prisma/client";

import { PrismaService } from "../../common/prisma.service";

/**
 * Append-only audit trail (MVP-SPEC §9.2, §17.8): one writer for AuditEvent
 * rows so every admin surface (deliveries ops, zones, pricing, categories,
 * incidents) records actor, action, entity, before→after and the typed
 * reason with the same shape. Rows are never updated or deleted — DB-level
 * revokes arrive with Phase 7 (F10).
 */
@Injectable()
export class AuditService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async record(entry: {
    actorUserId?: string | null;
    actorRole?: string | null;
    action: string;
    entity: string;
    entityId: string;
    before?: Prisma.InputJsonObject | null;
    after?: Prisma.InputJsonObject | null;
    reason?: string | null;
  }): Promise<void> {
    await this.prisma.auditEvent.create({
      data: {
        actorUserId: entry.actorUserId ?? null,
        actorRole: entry.actorRole ?? null,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        beforeJson: entry.before ?? undefined,
        afterJson: entry.after ?? undefined,
        reason: entry.reason ?? null,
      },
    });
  }
}
