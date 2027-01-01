import { HttpException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { RateLimitService, tierForPath } from "./rate-limit";

/** Minimal ConfigService stand-in: plain env map. */
function configOf(env: Record<string, string>) {
  return { get: (key: string) => env[key] } as never;
}

describe("tierForPath (C7 tiered structure)", () => {
  it("maps routes to tiers", () => {
    expect(tierForPath("/api/v1/auth/otp/request")).toBe("otp");
    expect(tierForPath("/api/v1/auth/otp/verify")).toBe("verify");
    expect(tierForPath("/api/v1/auth/admin/login")).toBe("login");
    expect(tierForPath("/api/v1/auth/refresh")).toBe("standard");
    expect(tierForPath("/api/v1/deliveries")).toBe("standard");
  });
});

describe("RateLimitService", () => {
  it("allows up to the tier max inside the window, then 429 RATE_LIMITED", () => {
    const svc = new RateLimitService(configOf({ RATE_LIMIT_LOGIN_MAX: "3" }));
    svc.hit("login", "ip-1");
    svc.hit("login", "ip-1");
    svc.hit("login", "ip-1"); // exactly max → allowed
    try {
      svc.hit("login", "ip-1");
      expect.unreachable("4th attempt should throw");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const response = (error as HttpException).getResponse() as { code: string };
      expect(response.code).toBe("RATE_LIMITED");
      expect((error as HttpException).getStatus()).toBe(429);
    }
  });

  it("keeps buckets separate per key and per tier", () => {
    const svc = new RateLimitService(configOf({ RATE_LIMIT_LOGIN_MAX: "1" }));
    svc.hit("login", "ip-1");
    svc.hit("login", "ip-2"); // different key → still allowed
    svc.hit("otp", "ip-1"); // different tier → own budget (default 5)
    expect(() => svc.hit("login", "ip-1")).toThrow(HttpException);
  });

  it("fails safe when deploy-time env values are garbage (C7)", () => {
    const svc = new RateLimitService(
      configOf({ RATE_LIMIT_LOGIN_MAX: "not-a-number", RATE_LIMIT_LOGIN_WINDOW_S: "" }),
    );
    // falls back to default max 5 → 6th attempt blocked
    for (let i = 0; i < 5; i += 1) svc.hit("login", "ip-x");
    expect(() => svc.hit("login", "ip-x")).toThrow(HttpException);
  });

  it("resets after the window elapses", () => {
    vi.useFakeTimers();
    try {
      const svc = new RateLimitService(configOf({ RATE_LIMIT_STD_MAX: "1" }));
      svc.hit("standard", "ip-y");
      expect(() => svc.hit("standard", "ip-y")).toThrow(HttpException);
      vi.advanceTimersByTime(61_000);
      expect(() => svc.hit("standard", "ip-y")).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });
});
