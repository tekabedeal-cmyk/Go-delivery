import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";

import { SupportTicket } from "@prisma/client";

import { AuthUser } from "../../common/auth";
import { PrismaService } from "../../common/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { DeliveriesService } from "./deliveries.service";
import { DeliveryStateService } from "./delivery-state.service";

/**
 * Incident reporting + admin resolution (MVP-SPEC §18.4 report-issue,
 * §18.10 resolve, §8.1.13 problem form, §9.1.15 resolution rules).
 *
 * Reporting opens the PROBLEM **overlay** — never a status (§10.1/B12): the
 * delivery row keeps its true status, an OPEN SupportTicket (F9 unified
 * table: deliveryId nullable) records the report, one PROBLEM_REPORTED
 * DeliveryEvent is written for the audit trail, and ops is alerted in-app
 * (§16). While the lock is up, every non-resolution transition is a 409
 * (§8.2/§10.3) and both apps render the true status plus the B12 banner.
 *
 * Resolution is admin-only and always releases the lock, whichever outcome:
 * `resume` keeps the underlying status, `cancel`/`fail` close the delivery
 * through their own §10.2 rows (legal transitions only, §9.1.15). Each
 * resolution writes the incident update + DeliveryEvent atomically, then an
 * AuditEvent (§9.2) and participant notifications (§16) post-commit.
 */

/** §8.1.13 issue-type enum (the spec form's fixed list). */
export const INCIDENT_TYPES = [
  "CUSTOMER_UNREACHABLE",
  "WRONG_ADDRESS",
  "ITEM_DAMAGED",
  "SUSPICIOUS_OR_PROHIBITED",
  "CANNOT_COMPLETE",
  "OTHER",
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

export interface ReportIssueInput {
  type: IncidentType;
  description: string;
  photoUrl?: string;
}

/** §9.1.15 resolution outcomes. */
export type IncidentOutcome = "resume" | "cancel" | "fail";

export interface ResolveIncidentInput {
  outcome: IncidentOutcome;
  note: string;
}

const TERMINAL = ["COMPLETED", "CANCELLED", "FAILED"] as const;

@Injectable()
export class IncidentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DeliveriesService) private readonly deliveries: DeliveriesService,
    @Inject(DeliveryStateService) private readonly state: DeliveryStateService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  static serialize(ticket: SupportTicket): Record<string, unknown> {
    return {
      id: ticket.id,
      deliveryId: ticket.deliveryId,
      type: ticket.type,
      issue: ticket.issue,
      status: ticket.status,
      outcome: ticket.outcome,
      resolutionNote: ticket.resolutionNote,
      resolvedByUserId: ticket.resolvedByUserId,
      resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
      photoUrl: ticket.photoUrl,
      openedByUserId: ticket.openedByUserId,
      createdAt: ticket.createdAt.toISOString(),
    };
  }

  /**
   * §18.4 POST /deliveries/:id/report-issue — DRIVER (assigned) or
   * CUSTOMER (owner); `type` + `description` required; any active state.
   * Naturally idempotent: a duplicate open incident is a 409, never a
   * second lock. The problemFlag flip is conditional inside the transaction,
   * so two concurrent reports cannot both win.
   */
  async reportIssue(id: string, viewer: AuthUser, input: ReportIssueInput): Promise<Record<string, unknown>> {
    // Membership check (§18.5/§7.1.19): non-participants get 404, never 403.
    const delivery = await this.deliveries.detail(id, viewer);
    const isOwner = delivery.customerId === viewer.sub;
    const isAssignedDriver = (delivery as any).assignments?.some(
      (a: any) => a.driverId === viewer.sub && a.status === "ACCEPTED",
    );
    if (!isOwner && !isAssignedDriver) {
      throw new ForbiddenException({
        code: "FORBIDDEN",
        message: "Only the delivery owner or the assigned driver may report an issue (§18.4)",
      });
    }
    if ((TERMINAL as readonly string[]).includes(delivery.status)) {
      throw new ConflictException({
        code: "TERMINAL",
        message: `Delivery is terminal (${delivery.status}); no incident can be opened`,
      });
    }

    const incident = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.delivery.updateMany({
        where: { id: delivery.id, problemFlag: false },
        data: { problemFlag: true },
      });
      if (count === 0) {
        throw new ConflictException({
          code: "INCIDENT_OPEN",
          message: "An incident is already open on this delivery (§18.4)",
        });
      }
      const ticket = await tx.supportTicket.create({
        data: {
          deliveryId: delivery.id,
          openedByUserId: viewer.sub,
          type: input.type,
          issue: input.description,
          photoUrl: input.photoUrl ?? null,
        },
      });
      // PROBLEM is an overlay: status is untouched, the event records the
      // report against the true state (§10.1/B12, §6 auditability).
      await tx.deliveryEvent.create({
        data: {
          deliveryId: delivery.id,
          type: "PROBLEM_REPORTED",
          fromStatus: delivery.status,
          toStatus: delivery.status,
          actorUserId: viewer.sub,
          actorRole: viewer.role,
          metadataJson: {
            incidentId: ticket.id,
            type: input.type,
            description: input.description,
          },
        },
      });
      return ticket;
    });

    // Post-commit ops alert (§16.2): in-app inbox, never inside the tx above.
    await this.notifications.notifyAdmins("INCIDENT_REPORTED", delivery.id, {
      incidentId: incident.id,
      deliveryCode: delivery.code,
      type: input.type,
    });
    return IncidentsService.serialize(incident);
  }

  /**
   * §18.10 POST /admin/incidents/:id/resolve — `outcome` + `note` required,
   * Idempotency-Key required upstream. The SupportTicket update shares the
   * transition's transaction, so the lock and the incident record can never
   * disagree; AuditEvent + participant notifications follow post-commit.
   */
  async resolveIncident(
    incidentId: string,
    viewer: AuthUser,
    input: ResolveIncidentInput,
  ): Promise<{ incident: Record<string, unknown>; delivery: Record<string, unknown> }> {
    const incident = await this.prisma.supportTicket.findUnique({ where: { id: incidentId } });
    if (!incident) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Incident not found" });
    }
    if (!incident.deliveryId) {
      throw new ConflictException({
        code: "NOT_DELIVERY_INCIDENT",
        message: "General support tickets are not delivery incidents (§18.11)",
      });
    }
    if (incident.status !== "OPEN") {
      throw new ConflictException({ code: "INCIDENT_RESOLVED", message: "Incident is already resolved" });
    }

    const delivery = await this.deliveries.detail(incident.deliveryId, viewer);
    const to =
      input.outcome === "resume"
        ? delivery.status // resume keeps the underlying status (§9.1.15)
        : input.outcome === "cancel"
          ? "CANCELLED"
          : "FAILED";

    await this.prisma.$transaction(async (tx) => {
      // Single writer: validates against §10.2/§10.3 with the incident lock
      // explicitly released in the same write (resume/cancel/fail).
      await this.state.applyIn(tx, delivery.id, {
        to,
        actorRole: "ADMIN",
        actorUserId: viewer.sub,
        reason: input.note,
        incidentOutcome: input.outcome,
      });
      await tx.supportTicket.update({
        where: { id: incident.id },
        data: {
          status: "RESOLVED",
          outcome: input.outcome,
          resolutionNote: input.note,
          resolvedByUserId: viewer.sub,
          resolvedAt: new Date(),
        },
      });
    });

    // §9.2: admin resolutions are audited with the typed reason.
    await this.prisma.auditEvent.create({
      data: {
        actorUserId: viewer.sub,
        actorRole: viewer.role,
        action: "INCIDENT_RESOLVED",
        entity: "SupportTicket",
        entityId: incident.id,
        beforeJson: { status: "OPEN", deliveryId: incident.deliveryId },
        afterJson: { status: "RESOLVED", outcome: input.outcome, deliveryId: incident.deliveryId },
        reason: input.note,
      },
    });

    const updated = await this.prisma.supportTicket.findUniqueOrThrow({ where: { id: incident.id } });
    // Customer + assigned driver hear the outcome (§16) — post-commit.
    await this.notifications.notify(
      await this.notifications.participantIds(delivery.id),
      "INCIDENT_RESOLVED",
      delivery.id,
      { incidentId: incident.id, outcome: input.outcome },
    );
    return {
      incident: IncidentsService.serialize(updated),
      delivery: this.deliveries.serialize(
        await this.deliveries.detail(delivery.id, viewer),
        viewer,
      ),
    };
  }
}
