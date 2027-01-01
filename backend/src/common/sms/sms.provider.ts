/**
 * SMS provider abstraction (MVP-SPEC §15/§16, PROPOSAL-v1 §3):
 * swap vendors without touching business logic. Selected via SMS_PROVIDER
 * env (`test` | `africastalking`) — approved A8: production = real provider,
 * dev/test = test adapter; never hard-code credentials.
 */
export interface SmsProvider {
  sendOtp(phone: string, code: string): Promise<void>;
}

export const SMS_PROVIDER = Symbol("SmsProvider");
