import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { DeliveryStatus } from "@prisma/client";
import type { Response } from "express";
import { z } from "zod";

import { AuthedRequest, AuthUser, CurrentUser, Roles } from "../../common/auth";
import { requireIdempotencyKey, runIdempotent } from "../../common/idempotency";
import { RateLimitGuard } from "../../common/rate-limit";
import { PrismaService } from "../../common/prisma.service";
import { AssignmentService } from "../assignments/assignment.service";
import { DeliveryStateService } from "./delivery-state.service";
import {
  DriverEarningsService,
  MAX_RANGE_DAYS,
} from "./earnings.service";
import { INCIDENT_TYPES, IncidentsService } from "./incidents.service";
import { DeliveriesService } from "./deliveries.service";

/**
 * Delivery HTTP surface (MVP-SPEC §18.3/§18.4/§18.5 + §18.0 conventions):
 * zod at the boundary (.strict — unknown fields such as client prices are
 * rejected, §17.3), JWT-scoped authorization, Idempotency-Key required on
 * creating/irreversible actions, and every state change through the §10
 * single writer. The driver chain needs one endpoint per §10.1 state —
 * §18.4's shorthand "arrived|pickup|deliver" cannot express six states.
 */

const endpointSchema = z
  .object({
    address: z.string().min(3),
    contactName: z.string().min(2),
    contactPhone: z.string().regex(/^\+?[0-9]{7,15}$/),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .strict();

const createSchema = z
  .object({
    categoryCode: z.string().min(1),
    pickup: endpointSchema,
    dropoff: endpointSchema,
    itemDescription: z.string().min(2),
    notes: z.string().max(1000).optional(),
    quoteToken: z.string().min(20),
  })
  .strict();

const reasonSchema = z.object({ reason: z.string().min(3).max(500) }).strict();
const declineSchema = z.object({ reason: z.string().min(3).max(500).optional() }).strict();
const deliverSchema = z.object({ proofPhotoUrl: z.string().min(4) }).strict();
const reportIssueSchema = z.object({
  type: z.enum(INCIDENT_TYPES),
  description: z.string().trim().min(3).max(2000),
  photoUrl: z.string().min(4).optional(),
}).strict();
const positionSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .strict();
const driverApplicationSchema = z.object({
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(120),
  vehicleType: z.enum(["bike", "motorcycle", "scooter"]),
  vehiclePlate: z.string().trim().min(2).max(32),
  preferredZoneId: z.string().uuid(),
  consent: z.literal(true),
}).strict();

const availabilitySchema = z
  .object({
    online: z.boolean(),
    // §24 B22: the single coarse fix the engine ranks idle drivers by —
    // GPS is required to go online (§8.1.4), so position rides the toggle.
    position: positionSchema.optional(),
  })
  .strict();

const listQuerySchema = z.object({
  status: z.nativeEnum(DeliveryStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** §18.4 GET /driver/earnings query — optional bounded from/to (defaults: last 30 days). */
const earningsQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .strict();

/** Validates the bounded range (§18.4 "bounded range") — throws VALIDATION_ERROR. */
function earningsRange(query: unknown): { from: Date; to: Date } {
  const { from, to } = earningsQuerySchema.parse(query);
  // zod's date coercion accepts the epoch default for garbage; reject non-dates.
  const end = to ?? new Date();
  const start = from ?? new Date(end.getTime() - 30 * 24 * 3600 * 1000);
  const invalid =
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    start > end ||
    end.getTime() - start.getTime() > MAX_RANGE_DAYS * 24 * 3600 * 1000;
  if (invalid) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: `Invalid earnings range: from <= to and span <= ${MAX_RANGE_DAYS} days`,
    });
  }
  return { from: start, to: end };
}

function parse<S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: "Invalid request body",
      details: result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    });
  }
  return result.data;
}

@UseGuards(RateLimitGuard)
@Controller("deliveries")
export class DeliveriesController {
  constructor(
    @Inject(DeliveriesService) private readonly deliveries: DeliveriesService,
    @Inject(DeliveryStateService) private readonly state: DeliveryStateService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(IncidentsService) private readonly incidents: IncidentsService,
  ) {}

  /** §18.5: role-scoped list — scope comes from the JWT, never the body. */
  @Get()
  async list(@CurrentUser() viewer: AuthUser, @Query() query: unknown): Promise<unknown> {
    const filters = parse(listQuerySchema, query);
    return { data: await this.deliveries.list(viewer, filters) };
  }

  @Get(":id")
  async detail(@Param("id") id: string, @CurrentUser() viewer: AuthUser): Promise<unknown> {
    return { data: this.deliveries.serialize(await this.deliveries.detail(id, viewer), viewer) };
  }

  @Get(":id/events")
  async events(@Param("id") id: string, @CurrentUser() viewer: AuthUser): Promise<unknown> {
    return { data: await this.deliveries.events(id, viewer) };
  }

  /** §18.5 create: quote token + Idempotency-Key; REQUESTED→CONFIRMED inside. */
  @Post()
  @Roles("CUSTOMER")
  async create(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const input = parse(createSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /deliveries" },
      async () => ({
        status: 201,
        body: { data: await this.deliveries.create(input, viewer.sub) },
      }),
    );
    res.status(out.status);
    return out.body;
  }

  /** §18.3: owner or admin, pre-pickup only, reason required (§10.2). */
  @Post(":id/cancel")
  @Roles("CUSTOMER", "ADMIN")
  @HttpCode(200)
  async cancel(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const { reason } = parse(reasonSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /deliveries/:id/cancel" },
      async () => {
        await this.state.transition(id, {
          to: "CANCELLED",
          actorRole: viewer.role,
          actorUserId: viewer.sub,
          reason,
        });
        return {
          status: 200,
          body: { data: this.deliveries.serialize(await this.deliveries.detail(id, viewer), viewer) },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /** §18.3: customer confirms receipt at DELIVERED (§10.2 completion row). */
  @Post(":id/confirm")
  @Roles("CUSTOMER")
  @HttpCode(200)
  async confirm(
    @Param("id") id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /deliveries/:id/confirm" },
      async () => {
        await this.state.transition(id, {
          to: "COMPLETED",
          actorRole: "CUSTOMER",
          actorUserId: viewer.sub,
        });
        return {
          status: 200,
          body: { data: this.deliveries.serialize(await this.deliveries.detail(id, viewer), viewer) },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }

  // ---- Driver phase transitions (§10.1 chain, §18.4) ----

  @Post(":id/en-route")
  @Roles("DRIVER")
  @HttpCode(200)
  enRoute(
    @Param("id") id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    return this.chainTransition(id, "DRIVER_EN_ROUTE", req, res, viewer);
  }

  @Post(":id/arrived")
  @Roles("DRIVER")
  @HttpCode(200)
  arrived(
    @Param("id") id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    return this.chainTransition(id, "ARRIVED_AT_PICKUP", req, res, viewer);
  }

  @Post(":id/pickup")
  @Roles("DRIVER")
  @HttpCode(200)
  pickup(
    @Param("id") id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    return this.chainTransition(id, "PICKED_UP", req, res, viewer);
  }

  @Post(":id/in-transit")
  @Roles("DRIVER")
  @HttpCode(200)
  inTransit(
    @Param("id") id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    return this.chainTransition(id, "IN_TRANSIT", req, res, viewer);
  }

  @Post(":id/arrived-dropoff")
  @Roles("DRIVER")
  @HttpCode(200)
  arrivedDropoff(
    @Param("id") id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    return this.chainTransition(id, "ARRIVED_AT_DROPOFF", req, res, viewer);
  }

  /** §18.4: proof photo required on /deliver (MUST §5.1) — 400 without it. */
  @Post(":id/deliver")
  @Roles("DRIVER")
  @HttpCode(200)
  async deliver(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const { proofPhotoUrl } = parse(deliverSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /deliveries/:id/deliver" },
      async () => {
        await this.state.transition(id, {
          to: "DELIVERED",
          actorRole: "DRIVER",
          actorUserId: viewer.sub,
          proofPhotoUrl,
        });
        return {
          status: 200,
          body: { data: this.deliveries.serialize(await this.deliveries.detail(id, viewer), viewer) },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /** §18.4 issue report: owner or assigned driver; lock + alert are server-owned. */
  @Post(":id/report-issue")
  @Roles("CUSTOMER", "DRIVER")
  @HttpCode(201)
  async reportIssue(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const input = parse(reportIssueSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /deliveries/:id/report-issue" },
      async () => ({
        status: 201,
        body: { data: await this.incidents.reportIssue(id, viewer, input) },
      }),
    );
    res.status(out.status);
    return out.body;
  }

  /** Shared driver-chain transition: idempotent, assigned-driver-only (§10). */
  private async chainTransition(
    id: string,
    to: DeliveryStatus,
    req: AuthedRequest,
    res: Response,
    viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: `POST /deliveries/:id (${to})` },
      async () => {
        await this.state.transition(id, { to, actorRole: "DRIVER", actorUserId: viewer.sub });
        return {
          status: 200,
          body: { data: this.deliveries.serialize(await this.deliveries.detail(id, viewer), viewer) },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }
}

/** §18.4: driver availability (online/offline) + open offers (OFFERED rows). */
@UseGuards(RateLimitGuard)
@Controller("driver")
export class DriverOffersController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AssignmentService) private readonly assignments: AssignmentService,
    @Inject(DriverEarningsService) private readonly earningsSrv: DriverEarningsService,
  ) {}

  /** §18.4 GET /driver/earnings — own computed totals + per-delivery lines (§8.1.15/§12.3). */
  @Get("earnings")
  @Roles("DRIVER")
  async earnings(@Query() query: unknown, @CurrentUser() viewer: AuthUser): Promise<unknown> {
    const { from, to } = earningsRange(query);
    return { data: await this.earningsSrv.earnings(viewer.sub, from, to) };
  }

  /** Current driver's draft application and uploaded document kinds. */
  @Get("application")
  @Roles("DRIVER")
  async application(@CurrentUser() viewer: AuthUser): Promise<unknown> {
    const [profile, documents] = await Promise.all([
      this.prisma.driverProfile.findUnique({
        where: { userId: viewer.sub },
        select: {
          name: true,
          city: true,
          vehicleType: true,
          vehiclePlate: true,
          preferredZoneId: true,
          status: true,
          docsStatus: true,
        },
      }),
      this.prisma.document.findMany({
        where: { userId: viewer.sub },
        select: { kind: true, status: true },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    return { data: { application: profile, documents } };
  }

  /** Public, active-zone choices for the driver registration form. */
  @Get("application/zones")
  async applicationZones(): Promise<unknown> {
    const rows = await this.prisma.serviceZone.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
    return { data: rows };
  }

  /**
   * §18.4 POST /driver/application: create/update only the signed-in driver's
   * own pending application. Documents must already exist for all required kinds.
   */
  @Post("application")
  @Roles("DRIVER")
  async submitApplication(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const input = parse(driverApplicationSchema, body);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /driver/application" },
      async () => {
        const existing = await this.prisma.driverProfile.findUnique({
          where: { userId: viewer.sub },
          select: { status: true },
        });
        if (existing && existing.status !== "PENDING") {
          throw new ConflictException({ code: "CONFLICT", message: "Only pending driver applications can be submitted or updated" });
        }
        const documents = await this.prisma.document.findMany({
          where: { userId: viewer.sub, kind: { in: ["id_card", "drivers_license", "vehicle_registration"] } },
          select: { kind: true },
        });
        const required = ["id_card", "drivers_license", "vehicle_registration"];
        const missing = required.filter((kind) => !documents.some((document) => document.kind === kind));
        if (missing.length > 0) {
          throw new BadRequestException({
            code: "VALIDATION_ERROR",
            message: "Upload an ID, driver's license, and vehicle registration before applying",
            details: missing,
          });
        }
        const zone = await this.prisma.serviceZone.findFirst({
          where: { id: input.preferredZoneId, isActive: true },
          select: { id: true },
        });
        if (!zone) {
          throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Choose an active service zone" });
        }
        const profile = await this.prisma.$transaction(async (tx) => {
          const saved = await tx.driverProfile.upsert({
            where: { userId: viewer.sub },
            update: {
              name: input.name,
              city: input.city,
              vehicleType: input.vehicleType,
              vehiclePlate: input.vehiclePlate,
              preferredZoneId: input.preferredZoneId,
            },
            create: {
              userId: viewer.sub,
              name: input.name,
              city: input.city,
              vehicleType: input.vehicleType,
              vehiclePlate: input.vehiclePlate,
              preferredZoneId: input.preferredZoneId,
              status: "PENDING",
            },
            select: {
              name: true,
              city: true,
              vehicleType: true,
              vehiclePlate: true,
              preferredZoneId: true,
              status: true,
              docsStatus: true,
            },
          });
          await tx.driverProfile.update({
            where: { userId: viewer.sub },
            data: { docsStatus: "SUBMITTED" },
          });
          return saved;
        });
        return { status: 201, body: { data: { ...profile, docsStatus: "SUBMITTED" } } };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /**
   * §18.4 POST /driver/availability: naturally idempotent; APPROVED required
   * for online (403), position required to go online (§8.1.4 GPS, B22),
   * blocked while holding an active job (409, B8).
   */
  @Post("availability")
  @Roles("DRIVER")
  @HttpCode(200)
  async availability(
    @Body() body: unknown,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const { online, position } = parse(availabilitySchema, body);
    return { data: await this.assignments.setAvailability(viewer.sub, online, position) };
  }

  @Get("offers")
  async offers(@CurrentUser() viewer: AuthUser): Promise<unknown> {
    const rows = await this.prisma.driverAssignment.findMany({
      where: { driverId: viewer.sub, status: "OFFERED" },
      include: {
        delivery: {
          select: {
            code: true,
            itemDescription: true,
            dropoffSnapshot: true,
            distanceKm: true,
          },
        },
      },
      orderBy: { offeredAt: "asc" },
    });
    return {
      data: rows.map((o) => ({
        id: o.id,
        offeredAt: o.offeredAt.toISOString(),
        expiresAt: o.expiresAt?.toISOString() ?? null,
        delivery: {
          code: o.delivery.code,
          itemDescription: o.delivery.itemDescription,
          dropoff: o.delivery.dropoffSnapshot,
          distanceKm: o.delivery.distanceKm === null ? null : Number(o.delivery.distanceKm),
        },
      })),
    };
  }
}

@UseGuards(RateLimitGuard)
@Controller("offers")
export class OfferActionsController {
  constructor(
    @Inject(DeliveryStateService) private readonly state: DeliveryStateService,
    @Inject(DeliveriesService) private readonly deliveries: DeliveriesService,
    @Inject(AssignmentService) private readonly assignments: AssignmentService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  /** §18.4: first accept wins; replay with the same key returns the original. */
  @Post(":id/accept")
  @Roles("DRIVER")
  @HttpCode(200)
  async accept(
    @Param("id") id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const key = requireIdempotencyKey(req.headers["idempotency-key"]);
    const out = await runIdempotent(
      this.prisma,
      { key, userId: viewer.sub, endpoint: "POST /offers/:id/accept" },
      async () => {
        await this.state.acceptOffer(id, viewer.sub);
        const offer = await this.prisma.driverAssignment.findUniqueOrThrow({ where: { id } });
        return {
          status: 200,
          body: {
            data: this.deliveries.serialize(
              await this.deliveries.detail(offer.deliveryId, viewer),
              viewer,
            ),
          },
        };
      },
    );
    res.status(out.status);
    return out.body;
  }

  /** Naturally idempotent (§18.4 "Yes"): re-declining a resolved offer is ok. */
  @Post(":id/decline")
  @Roles("DRIVER")
  @HttpCode(200)
  async decline(
    @Param("id") id: string,
    @Body() body: unknown,
    @CurrentUser() viewer: AuthUser,
  ): Promise<unknown> {
    const { reason } = parse(declineSchema, body ?? {});
    const { deliveryId } = await this.state.declineOffer(id, viewer.sub, reason);
    // §11.2: the decline closed the offer — advance the re-offer loop now.
    // Post-commit (§16.2); dispatch never throws, so the 200 stands either way.
    await this.assignments.dispatch(deliveryId);
    return { data: { ok: true } };
  }
}
