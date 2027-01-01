import { Module } from "@nestjs/common";

/**
 * Append-only audit trail (MVP-SPEC §9.2, §17.8): AuditEvent for
 * human/admin actions (distinct from DeliveryEvent system lifecycle).
Rows are never updated or deleted — DB-level revokes arrive in Phase 7
 * per approved F10. Phase 0 stub.
 */
@Module({})
export class AuditModule {}
