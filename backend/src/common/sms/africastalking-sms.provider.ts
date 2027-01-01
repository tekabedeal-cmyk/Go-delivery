import { Injectable } from "@nestjs/common";

import { SmsProvider } from "./sms.provider";

/**
 * Africa's Talking adapter (PROPOSAL-v1 §2 — the ET-focused provider).
 * Skeleton: interface + selection are wired now; the actual REST call lands
 * with Phase 6 SMS work (credentials via env, AFRICASTALKING_*).
 * Failing loudly is deliberate — a misconfigured production provider must
 * never silently swallow OTPs.
 */
@Injectable()
export class AfricasTalkingSmsProvider implements SmsProvider {
  async sendOtp(phone: string, code: string): Promise<void> {
    void phone;
    void code;
    throw new Error(
      "Africa's Talking provider not implemented yet — set SMS_PROVIDER=test until the SMS integration ships",
    );
  }
}
