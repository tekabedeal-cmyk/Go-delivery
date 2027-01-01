import { Module } from "@nestjs/common";

/**
 * Driver location ingestion over WebSockets (MVP-SPEC §14): active-delivery
 * streaming at the F13-approved 10s default interval, GPS never changes
 * delivery status (§18.7), pruned coarse history (D1). Phase 0 stub.
 */
@Module({})
export class LocationsModule {}
