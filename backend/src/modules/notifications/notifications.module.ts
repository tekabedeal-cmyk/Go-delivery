import { Module } from "@nestjs/common";

/**
 * Push + SMS abstraction (MVP-SPEC §16): SmsProvider/PushProvider interfaces
 * with adapters (A8: test adapter in dev, Africa's Talking in production);
 * in-app inbox is the durable source of truth, push/SMS post-commit
 * best-effort (§16.2). Phase 0 stub — lands with the auth skeleton.
 */
@Module({})
export class NotificationsModule {}
