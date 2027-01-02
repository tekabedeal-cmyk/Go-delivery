# Go Foodie — Monorepo

Direct delivery platform for Go Foodie Café & Restaurant: customer app, driver
app, one Delivery Management dashboard, and backend API.

The three product surfaces are deliberately focused:

- **Customer app:** ordering, saved automatic delivery location, payment proof, and order tracking.
- **Driver app:** availability, delivery offers, navigation handoff, proof of delivery, and delivery history.
- **Delivery Management:** payment verification, order preparation, rider dispatch, driver approval, menu control, zones, pricing, and incidents.

There is no separate ERP, POS, or kitchen-display application. Preparation and rider handoff are handled from **Order flow** in Delivery Management.

**Status:** Go Foodie delivery platform. The MVP specification is the active build baseline; completion is gated on its acceptance criteria.

## Layout

Project records and the owner-supplied logo are maintained alongside this workspace; this tree holds the application code.

```
GO-FOODIE/
├── apps/
│   ├── customer/        # Expo (React Native) — customer app
│   ├── driver/          # Expo (React Native) — driver app
│   └── admin/           # Next.js — Delivery Management dashboard
├── backend/             # Node.js + TypeScript API (NestJS)
│   └── prisma/          # schema + migrations (PostgreSQL + PostGIS)
├── packages/
│   └── shared/          # shared TS types/enums (DeliveryStatus etc.)
├── infrastructure/      # docker-compose (postgres+postgis, minio)
└── .env.example
```

## Stack (owner-directed from PROPOSAL-v1 §2, recorded in DECISIONS.md)

- **Apps:** React Native + Expo (managed) — customer & driver share one codebase pattern
- **Admin:** Next.js (React)
- **Backend:** Node.js + TypeScript + NestJS; WebSockets (Socket.IO)
- **Database:** PostgreSQL 16 + PostGIS 3.4 (self-hosted / Docker), **Prisma** ORM
- **Auth:** phone OTP + JWT access/refresh (self-built, provider-abstraction for SMS)
- **Maps:** OpenStreetMap tiles + Leaflet; Haversine distance initially (OSRM later)
- **Realtime/push:** Socket.IO + Expo Push
- **Storage:** MinIO (S3-compatible), **Testing:** Vitest (API), Jest (RN), Playwright (admin)
- **Tooling:** pnpm workspaces (`corepack enable pnpm`); Node ≥ 22

## Getting started

```bash
corepack enable pnpm          # pnpm ships with Node via corepack
pnpm install                  # workspace install (once apps are scaffolded)
cp .env.example .env          # fill in local values — never commit .env
docker compose -f infrastructure/docker-compose.yml up -d   # postgres+postgis, minio
cd backend && pnpm prisma migrate dev                      # create schema
```

## Rules

Keep secrets out of source control, test business logic, validate and audit delivery-state transitions, and enforce authorization server-side.

## VPS deployment

The current Go Foodie API is deployed as an isolated Docker Compose project on
the VPS. It has its own PostGIS database and media volume, and is exposed at
`https://77.216.217.129/gofoodie/api/v1`. It shares only the existing HTTPS
reverse proxy with the unrelated ERP; their containers, data, and networks are
separate. The customer PWA in the separate `go-` repository uses this API.

The Delivery Management dashboard is served at
`https://77.216.217.129/gofoodie-admin` and reaches the same API over the
private Docker network. Deploy the API and dashboard with the GoFoodie Compose
project; deployment files are in `deploy/`.
