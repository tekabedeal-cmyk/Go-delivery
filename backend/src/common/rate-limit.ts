import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

/**
 * Tiered rate limiting for auth surfaces (MVP-SPEC §17.5, §24 C7 approved:
 * tiered structure, exact numbers set at deploy → all limits env-configurable).
 * Fixed window, in-memory (single-node MVP; Redis-backed limiter arrives with
 * horizontal scaling). Error code RATE_LIMITED per §18.
 */

export type RateLimitTier = "otp" | "verify" | "login" | "standard";

interface Bucket {
  count: number;
  resetAt: number;
}

const TIER_ENV: Record<RateLimitTier, { maxKey: string; windowKey: string; maxDefault: number }> = {
  otp: { maxKey: "RATE_LIMIT_OTP_MAX", windowKey: "RATE_LIMIT_OTP_WINDOW_S", maxDefault: 5 },
  verify: { maxKey: "RATE_LIMIT_VERIFY_MAX", windowKey: "RATE_LIMIT_VERIFY_WINDOW_S", maxDefault: 10 },
  login: { maxKey: "RATE_LIMIT_LOGIN_MAX", windowKey: "RATE_LIMIT_LOGIN_WINDOW_S", maxDefault: 5 },
  standard: { maxKey: "RATE_LIMIT_STD_MAX", windowKey: "RATE_LIMIT_STD_WINDOW_S", maxDefault: 30 },
};

/** Path → tier mapping (mounted under the /api/v1 prefix). */
export function tierForPath(path: string): RateLimitTier {
  if (path.endsWith("/auth/otp/request") || path.endsWith("/auth/driver/otp/request")) return "otp";
  if (path.endsWith("/auth/otp/verify") || path.endsWith("/auth/driver/otp/verify")) return "verify";
  if (path.endsWith("/auth/admin/login") || path.endsWith("/auth/admin/pin")) return "login";
  return "standard";
}

@Injectable()
export class RateLimitService {
  private readonly buckets = new Map<string, Bucket>();

  // Explicit @Inject: esbuild (tsx) does not emit decorator metadata.
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  /** Returns remaining attempts; throws 429 RATE_LIMITED when exhausted. */
  hit(tier: RateLimitTier, key: string): void {
    const spec = TIER_ENV[tier];
    const maxRaw = Number(this.config.get(spec.maxKey) ?? NaN);
    const windowRaw = Number(this.config.get(spec.windowKey) ?? NaN);
    // Deploy-time values are env-set (C7); garbage must fail SAFE, not open.
    const max = Number.isFinite(maxRaw) && maxRaw > 0 ? maxRaw : spec.maxDefault;
    const windowSec = Number.isFinite(windowRaw) && windowRaw > 0 ? windowRaw : 60;
    const windowMs = windowSec * 1000;
    const now = Date.now();

    const bucketKey = `${tier}:${key}`;
    let bucket = this.buckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      this.buckets.set(bucketKey, bucket);
    }
    bucket.count += 1;

    // Opportunistic pruning so the map cannot grow unbounded.
    if (this.buckets.size > 10_000) {
      for (const [k, b] of this.buckets) {
        if (b.resetAt <= now) this.buckets.delete(k);
      }
    }

    if (bucket.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      throw new HttpException(
        { code: "RATE_LIMITED", message: `Too many attempts; retry in ${retryAfterSec}s` },
        429,
      );
    }
  }
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  // Explicit @Inject: esbuild (tsx) does not emit decorator metadata.
  constructor(@Inject(RateLimitService) private readonly limiter: RateLimitService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      url?: string;
      ip?: string;
      socket?: { remoteAddress?: string };
    }>();
    const tier = tierForPath(request.url ?? "");
    const clientIp = request.ip ?? request.socket?.remoteAddress ?? "anon";
    // Only the limiter's own 429 leaves via exception; anything unexpected
    // surfaces as a normal 500 with logs — never silently converted.
    this.limiter.hit(tier, `${tier}:${clientIp}`);
    return true;
  }
}
