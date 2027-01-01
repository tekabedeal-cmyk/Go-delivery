# Backend API

Status: Phase 0 — Prisma schema from MVP-SPEC §19 exists; application skeleton comes next.

- **Runtime:** Node.js 22 + TypeScript + **NestJS** (chosen over the Fastify alternative in PROPOSAL-v1 §2: module layout maps 1:1 to the §3 module list — auth, users, deliveries, assignments, pricing, zones, locations, notifications, admin, audit — plus first-class WebSocket + Prisma ecosystem; Fastify can still back it later via a Nest platform adapter if profiling demands).
- **Schema:** `prisma/schema.prisma` — the 13 §19.2 entities + supporting tables (§19.2 list), mapped from the approved spec. Money = integer cents ETB, timestamps timestamptz UTC, opaque UUID ids (§19.1).
- **PostGIS:** geometry columns use `Unsupported("geometry(...,4326)")`. Prisma cannot declare GiST indexes, so `CREATE EXTENSION postgis` + GiST indexes on `ServiceZone.polygon`, `Address.point`, `DriverLocation.point` land in the first migration's SQL (Phase 1).
- **Seeds:** `prisma/seed.ts` — owner-approved §12 pricing (A1: 100/18/120 ETB + category multipliers), A2 additional charges and B1/B2 assignment settings as `AppSetting` rows, 5 `DeliveryCategory` rows. Zones are admin-drawn (§9.1.11), not seeded with invented polygons.
- **Tests:** Vitest + Supertest (§22); the §10.2/§10.3 transition table is encoded verbatim as state-machine tests when the state machine is built.
- **Commands:** `pnpm prisma:validate | prisma:generate | prisma:migrate` (root: `pnpm db:validate`).
