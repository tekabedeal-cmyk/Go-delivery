import { BadRequestException, Body, Controller, HttpCode, Inject, Post, UseGuards } from "@nestjs/common";
import { z } from "zod";

import { Public } from "../../common/auth";
import { RateLimitGuard } from "../../common/rate-limit";
import { AuthService } from "./auth.service";

const phoneSchema = z.string().regex(/^\+?[0-9]{7,15}$/);
const requestSchema = z.object({ phone: phoneSchema }).strict();
const verifySchema = z.object({
  phone: phoneSchema,
  code: z.string().regex(/^\d{6}$/),
}).strict();
const refreshSchema = z.object({ refreshToken: z.string().min(20) }).strict();
const adminLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(11),
}).strict();
const adminPinLoginSchema = z.object({ pin: z.string().regex(/^\d{4}$/) }).strict();

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: "Invalid request body",
      details: result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    });
  }
  return result.data;
}

/**
 * Auth endpoints (MVP-SPEC §15/§18): OTP request/verify + refresh.
 * zod-validated now (F5/F6 approve zod); full §18 operation contracts and
 * rate limiting (§17.5, C7) land with the Phase-1 API pass.
 */
// Tiered rate limiting on every auth surface (§17.5, C7: tier per route,
// numbers env-configurable). Guard throws 429 RATE_LIMITED (§18).
// @Public: §18.1 marks every auth operation Public (credentials are the gate).
@Public()
@UseGuards(RateLimitGuard)
@Controller("auth")
export class AuthController {
  // Explicit @Inject: esbuild (tsx) does not emit decorator metadata.
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post("otp/request")
  @HttpCode(202)
  async requestOtp(@Body() body: unknown): Promise<unknown> {
    const { phone } = parse(requestSchema, body);
    await this.auth.requestOtp(phone);
    // Uniform response — never reveals whether the phone exists (§17).
    return { data: { status: "sent" } };
  }

  @Post("driver/otp/request")
  @HttpCode(202)
  async requestDriverOtp(@Body() body: unknown): Promise<unknown> {
    const { phone } = parse(requestSchema, body);
    await this.auth.requestDriverRegistrationOtp(phone);
    return { data: { status: "sent" } };
  }

  @Post("driver/otp/verify")
  async verifyDriverOtp(@Body() body: unknown): Promise<unknown> {
    const { phone, code } = parse(verifySchema, body);
    return { data: await this.auth.verifyDriverRegistrationOtp(phone, code) };
  }

  @Post("otp/verify")
  async verifyOtp(@Body() body: unknown): Promise<unknown> {
    const { phone, code } = parse(verifySchema, body);
    return { data: await this.auth.verifyOtp(phone, code) };
  }

  @Post("refresh")
  async refresh(@Body() body: unknown): Promise<unknown> {
    const { refreshToken } = parse(refreshSchema, body);
    return { data: await this.auth.refresh(refreshToken) };
  }

  /** Admin password login (§9.1.1: admins are internal, seeded — C2). */
  @Post("admin/login")
  async adminLogin(@Body() body: unknown): Promise<unknown> {
    const { email, password } = parse(adminLoginSchema, body);
    return { data: await this.auth.adminLogin(email, password) };
  }

  /** PIN-only entry for the internal dashboard; credentials remain server-side. */
  @Post("admin/pin")
  async adminPinLogin(@Body() body: unknown): Promise<unknown> {
    const { pin } = parse(adminPinLoginSchema, body);
    return { data: await this.auth.adminPinLogin(pin) };
  }

  /** Business Web App password login. Membership is checked again per order query. */
  @Post("business/login")
  async businessLogin(@Body() body: unknown): Promise<unknown> {
    const { email, password } = parse(adminLoginSchema, body);
    return { data: await this.auth.businessLogin(email, password) };
  }

  /** Local Phase One device test only; protected by the server environment. */
  @Post("driver/test-session")
  async localTestDriverSession(): Promise<unknown> {
    return { data: await this.auth.localTestDriverSession() };
  }

  /** Local Phase One device test only; protected by the server environment. */
  @Post("customer/test-session")
  async localTestCustomerSession(): Promise<unknown> {
    return { data: await this.auth.localTestCustomerSession() };
  }
}
