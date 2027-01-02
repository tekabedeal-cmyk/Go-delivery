import { ForbiddenException, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { DriverStatus, UserRole } from "@prisma/client";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { createHash, randomUUID } from "node:crypto";

import { PrismaService } from "../../common/prisma.service";
import { verifyPassword } from "../../common/password.util";
import { SMS_PROVIDER, SmsProvider } from "../../common/sms/sms.provider";
import { OtpService } from "./otp.service";

interface RefreshClaims {
  sub: string;
  typ?: string;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function requiredEnv(config: ConfigService, key: string): string {
  const value = config.get<string>(key);
  if (!value) throw new Error(`Missing required env var: ${key}`);
  return value;
}

/**
 * Phone-OTP auth (MVP-SPEC §15): first verify registers the customer
 * (§7.1.3), access ~15m / refresh ~30d rotating (approved C1), refresh
 * tokens stored hashed with server-side revocation (§15.3).
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
  ) {}

  async requestOtp(phone: string): Promise<void> {
    const code = await this.otp.issue(phone);
    await this.sms.sendOtp(phone, code);
  }

  async requestDriverRegistrationOtp(phone: string): Promise<void> {
    const code = await this.otp.issue(phone, "DRIVER_REGISTRATION");
    await this.sms.sendOtp(phone, code);
  }

  async verifyDriverRegistrationOtp(
    phone: string,
    code: string,
  ): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
    const valid = await this.otp.verify(phone, code, "DRIVER_REGISTRATION");
    if (!valid) {
      throw new UnauthorizedException({
        code: "INVALID_OTP",
        message: "Invalid or expired verification code",
      });
    }

    let user = await this.prisma.user.findUnique({ where: { phone } });
    if (user && user.role !== "DRIVER") {
      throw new UnauthorizedException({
        code: "INVALID_CREDENTIALS",
        message: "This phone number is already registered for another account type",
      });
    }
    if (!user) {
      user = await this.prisma.user.create({ data: { phone, role: "DRIVER" } });
    }
    return this.issueTokens(user.id, user.role);
  }

  async verifyOtp(
    phone: string,
    code: string,
  ): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
    const valid = await this.otp.verify(phone, code);
    if (!valid) {
      throw new UnauthorizedException({
        code: "INVALID_OTP",
        message: "Invalid or expired verification code",
      });
    }

    let user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) {
      // First login = registration (§7.1.3); name/profile saved on first use.
      user = await this.prisma.user.create({ data: { phone, role: "CUSTOMER" } });
    }
    return this.issueTokens(user.id, user.role);
  }

  /** Admin password login (§9.1.1). Uniform error — never reveals whether
   * the email exists (§17). */
  async adminLogin(
    email: string,
    password: string,
  ): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    const valid =
      user !== null &&
      user.role === "ADMIN" &&
      user.passwordHash !== null &&
      verifyPassword(password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException({
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password",
      });
    }
    return this.issueTokens(user.id, user.role);
  }

  /** Master-PIN entry for the internal dashboard. The PIN hash is configured
   * only on the API server; a successful check receives the same short-lived
   * ADMIN tokens as a seeded admin account. */
  async adminPinLogin(
    pin: string,
  ): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
    const storedHash = this.config.get<string>("ADMIN_MASTER_PIN_HASH");
    if (!storedHash || !verifyPassword(pin, storedHash)) {
      throw new UnauthorizedException({
        code: "INVALID_CREDENTIALS",
        message: "Invalid PIN",
      });
    }

    const admin = await this.prisma.user.findFirst({
      where: { role: UserRole.ADMIN },
      orderBy: { createdAt: "asc" },
      select: { id: true, role: true },
    });
    if (!admin) {
      throw new UnauthorizedException({
        code: "INVALID_CREDENTIALS",
        message: "Invalid PIN",
      });
    }
    return this.issueTokens(admin.id, admin.role);
  }

  async businessLogin(
    email: string,
    password: string,
  ): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { businessMemberships: { take: 1 } },
    });
    const valid =
      user !== null &&
      (user.role === UserRole.BUSINESS || user.role === UserRole.ADMIN) &&
      user.passwordHash !== null &&
      (user.role === UserRole.ADMIN || user.businessMemberships.length > 0) &&
      verifyPassword(password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException({ code: "INVALID_CREDENTIALS", message: "Invalid email or password" });
    }
    return this.issueTokens(user.id, user.role);
  }

  /**
   * Local device testing only. It issues ordinary short-lived JWTs for the
   * configured Phase One driver; it is impossible to enable in production
   * because both an explicit local flag and a non-production environment are
   * required. The mobile app never receives a permanent credential.
   */
  async localTestDriverSession(): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
    if (
      this.config.get<string>("ALLOW_TEST_DRIVER_SESSION") !== "true" ||
      this.config.get<string>("NODE_ENV") === "production"
    ) {
      throw new ForbiddenException({ code: "TEST_SESSION_DISABLED", message: "Local test session is disabled" });
    }
    const phone = requiredEnv(this.config, "TEST_DRIVER_PHONE");
    const user = await this.prisma.user.findUnique({ where: { phone }, include: { driverProfile: true } });
    if (user?.role !== UserRole.DRIVER || user.driverProfile?.status !== DriverStatus.APPROVED) {
      throw new UnauthorizedException({ code: "TEST_DRIVER_UNAVAILABLE", message: "Configured test driver is unavailable" });
    }
    return this.issueTokens(user.id, user.role);
  }

  /** Local Phase One customer session, guarded exactly like the driver fixture. */
  async localTestCustomerSession(): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
    if (
      this.config.get<string>("ALLOW_TEST_CUSTOMER_SESSION") !== "true" ||
      this.config.get<string>("NODE_ENV") === "production"
    ) {
      throw new ForbiddenException({ code: "TEST_SESSION_DISABLED", message: "Local test session is disabled" });
    }
    const phone = requiredEnv(this.config, "TEST_CUSTOMER_PHONE");
    const user = await this.prisma.user.findUnique({ where: { phone }, include: { customerProfile: true } });
    if (user?.role !== UserRole.CUSTOMER || !user.customerProfile) {
      throw new UnauthorizedException({ code: "TEST_CUSTOMER_UNAVAILABLE", message: "Configured test customer is unavailable" });
    }
    return this.issueTokens(user.id, user.role);
  }

  /** Rotating refresh: validates the row server-side, revokes it, issues a new pair. */
  async refresh(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
    let claims: RefreshClaims;
    try {
      claims = await this.jwt.verifyAsync<RefreshClaims>(refreshToken, {
        secret: requiredEnv(this.config, "JWT_REFRESH_SECRET"),
      });
    } catch {
      throw new UnauthorizedException({ code: "INVALID_TOKEN", message: "Invalid refresh token" });
    }

    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
    });
    if (!row || row.revokedAt || row.expiresAt < new Date()) {
      throw new UnauthorizedException({ code: "INVALID_TOKEN", message: "Refresh token expired" });
    }

    const user = await this.prisma.user.findUnique({ where: { id: claims.sub } });
    if (!user) {
      throw new UnauthorizedException({ code: "INVALID_TOKEN", message: "Unknown subject" });
    }

    await this.prisma.refreshToken.update({
      where: { id: row.id },
      data: { revokedAt: new Date() },
    });
    return this.issueTokens(user.id, user.role);
  }

  private async issueTokens(
    userId: string,
    role: string,
  ): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
    const accessToken = await this.jwt.signAsync(
      { sub: userId, role },
      { secret: requiredEnv(this.config, "JWT_ACCESS_SECRET"), expiresIn: "15m" },
    );
    const refreshToken = await this.jwt.signAsync(
      // jti guarantees uniqueness: JWT iat has 1s resolution, so without it a
      // refresh within the same second as issuance re-signs an identical token.
      { sub: userId, typ: "refresh", jti: randomUUID() },
      { secret: requiredEnv(this.config, "JWT_REFRESH_SECRET"), expiresIn: "30d" },
    );

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    return { accessToken, refreshToken, userId };
  }
}
