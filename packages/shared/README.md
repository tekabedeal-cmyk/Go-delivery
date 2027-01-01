# Shared Package

Status: Phase 0 — placeholder with the §10.1 delivery-status enum (single source of truth across customer/driver/admin/backend).

Per PROPOSAL-v1 §3: shared package keeps status enums and API DTO types identical across all four codebases. zod schemas (F5/F6: WS payloads + OpenAPI-from-zod) land here at implementation.

- `src/index.ts` exports `DeliveryStatus` (12 states, `PROBLEM` deliberately absent — it is an overlay flag on `Delivery.problemFlag`, never a status, §10.1/§24 B12) and the other §19.1 enums.
- The Prisma schema (`backend/prisma/schema.prisma`) mirrors these enums; when Prisma generates the client in Phase 1, prefer re-exporting generated types here rather than duplicating definitions.
