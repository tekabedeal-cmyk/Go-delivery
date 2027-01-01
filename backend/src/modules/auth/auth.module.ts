import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";

import { PrismaService } from "../../common/prisma.service";
import { RateLimitService } from "../../common/rate-limit";
import { AfricasTalkingSmsProvider } from "../../common/sms/africastalking-sms.provider";
import { SMS_PROVIDER, SmsProvider } from "../../common/sms/sms.provider";
import { TestSmsProvider } from "../../common/sms/test-sms.provider";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { OtpService } from "./otp.service";

/**
 * Auth skeleton (MVP-SPEC §15): OTP issue/verify, first-login registration,
 * JWT access/refresh with rotation. SMS provider selected by env — A8
 * approved: `test` adapter by default, `africastalking` once implemented.
 */
@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    PrismaService,
    OtpService,
    AuthService,
    RateLimitService,
    {
      provide: SMS_PROVIDER,
      useFactory: (config: ConfigService): SmsProvider =>
        config.get("SMS_PROVIDER") === "africastalking"
          ? new AfricasTalkingSmsProvider()
          : new TestSmsProvider(),
      inject: [ConfigService],
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
