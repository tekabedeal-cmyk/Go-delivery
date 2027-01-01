import { Module } from "@nestjs/common";

/**
 * Service zones (MVP-SPEC §13): PostGIS containment checks (ST_Contains),
 * out-of-zone rejection with no admin override (B16 approved), zone-scoped
 * pricing. Overlap validation per B19. Phase 0 stub.
 */
@Module({})
export class ZonesModule {}
