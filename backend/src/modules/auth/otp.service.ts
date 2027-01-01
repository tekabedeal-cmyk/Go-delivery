import { Inject, Injectable } from "@nestjs/common";
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";

import { PrismaService } from "../../common/prisma.service";

const OTP_TTL_MINUTES = 5;
const MAX_ATTEMPTS = 5;
type OtpPurpose = "LOGIN" | "DRIVER_REGISTRATION";

function hashOtp(code: string, salt: string): string {
  return scryptSync(code, salt, 32).toString("hex");
}

/**
 * OTP storage + verification (MVP-SPEC §15.1, §19 OtpCode): codes are
 * hashed with a per-row salt (never stored or logged in plaintext beyond
 * the A8 test adapter), expire after 5 minutes, and are attempt-limited.
 */
@Injectable()
export class OtpService {
  // Explicit @Inject: esbuild (tsx) does not emit decorator metadata.
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Creates a fresh purpose-specific row and returns the code once (caller sends it). */
  async issue(phone: string, purpose: OtpPurpose = "LOGIN"): Promise<string> {
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const salt = randomBytes(16).toString("hex");
    await this.prisma.otpCode.create({
      data: {
        phone,
        codeHash: `${salt}:${hashOtp(code, salt)}`,
        purpose,
        expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      },
    });
    return code;
  }

  /** Consumes the newest live code for the phone; constant-time compare. */
  async verify(phone: string, code: string, purpose: OtpPurpose = "LOGIN"): Promise<boolean> {
    const row = await this.prisma.otpCode.findFirst({
      where: { phone, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (!row || row.attempts >= MAX_ATTEMPTS) return false;

    await this.prisma.otpCode.update({
      where: { id: row.id },
      data: { attempts: { increment: 1 } },
    });

    const [salt, expected] = row.codeHash.split(":");
    if (!salt || !expected) return false;
    const actual = hashOtp(code, salt);
    const ok = timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(expected, "hex"));
    if (ok) {
      await this.prisma.otpCode.update({
        where: { id: row.id },
        data: { consumedAt: new Date() },
      });
    }
    return ok;
  }
}
