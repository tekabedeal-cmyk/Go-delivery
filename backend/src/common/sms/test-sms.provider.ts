import { Injectable, Logger } from "@nestjs/common";

import { SmsProvider } from "./sms.provider";

/**
 * A8-approved test adapter: logs the OTP instead of sending it (dev/test
 * only — SMS_TEST_MODE). Phone is masked per §17.7/§24 C9 (never log full
 * phone numbers); the code itself is the approved dev/test mechanism.
 */
@Injectable()
export class TestSmsProvider implements SmsProvider {
  private readonly logger = new Logger("TestSms");

  async sendOtp(phone: string, code: string): Promise<void> {
    const masked = phone.length >= 4 ? `****${phone.slice(-4)}` : "****";
    this.logger.warn(`[TEST MODE] OTP for ${masked}: ${code}`);
  }
}
