import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The dashboard's analytics contract: nothing leaves the browser before an
 * admin consents, the SDK config never records sessions on PII-heavy ops
 * screens, admins are identified by opaque id only, and App Router navigation
 * produces one `$pageview` per route so funnels line up.
 */

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  identify: vi.fn(),
  reset: vi.fn(),
  optOut: vi.fn(),
  optIn: vi.fn(),
  init: vi.fn(),
}));

vi.mock("posthog-js", () => ({
  default: {
    init: mocks.init,
    capture: mocks.capture,
    identify: mocks.identify,
    reset: mocks.reset,
    opt_out_capturing: mocks.optOut,
    opt_in_capturing: mocks.optIn,
  },
}));

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

/** Fresh module instance per test — the SDK client is module state. */
async function loadAnalytics() {
  vi.resetModules();
  return import("./analytics");
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockClear();
  vi.stubGlobal("window", {
    localStorage: memoryStorage(),
    location: { href: "http://ops.local/zones" },
  });
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_key");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://us.i.posthog.com");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("consent (§14.1 data minimisation)", () => {
  it("sends nothing while the admin has not answered", async () => {
    const analytics = await loadAnalytics();

    analytics.track("zone_created", { zone_id: "zone-1" });
    analytics.identifyUser("admin-1", { role: "ADMIN" });

    expect(analytics.getConsent()).toBe("undecided");
    expect(mocks.init).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(mocks.identify).not.toHaveBeenCalled();
  });

  it("stays silent when the admin declines", async () => {
    const analytics = await loadAnalytics();
    analytics.setConsent("denied");

    analytics.track("admin_signed_in");

    expect(analytics.getConsent()).toBe("denied");
    expect(mocks.init).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("stays silent when no project key is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    const analytics = await loadAnalytics();

    analytics.setConsent("granted");
    analytics.track("admin_signed_in");

    expect(analytics.analyticsConfigured()).toBe(false);
    expect(mocks.init).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("remembers the choice for the next visit", async () => {
    const first = await loadAnalytics();
    first.setConsent("granted");

    const second = await loadAnalytics();

    expect(second.getConsent()).toBe("granted");
  });
});

describe("SDK setup", () => {
  it("initialises once consent is granted, with session recording off", async () => {
    const analytics = await loadAnalytics();

    analytics.setConsent("granted");
    analytics.track("zone_created", { zone_id: "zone-1" });

    expect(mocks.init).toHaveBeenCalledTimes(1);
    const [key, config] = mocks.init.mock.calls[0]!;
    expect(key).toBe("phc_test_key");
    expect(config?.api_host).toBe("https://us.i.posthog.com");
    expect(config?.person_profiles).toBe("identified_only");
    expect(config?.capture_pageview).toBe(false);
    expect(config?.disable_session_recording).toBe(true);
    expect(mocks.capture).toHaveBeenCalledWith("zone_created", { zone_id: "zone-1" });
  });

  it("does not re-init on every event", async () => {
    const analytics = await loadAnalytics();
    analytics.setConsent("granted");

    analytics.track("zone_created");
    analytics.track("pricing_rule_created");
    analytics.capturePageview("/pricing");

    expect(mocks.init).toHaveBeenCalledTimes(1);
    expect(mocks.capture).toHaveBeenCalledTimes(3);
  });

  it("sends one pageview per route with the current path", async () => {
    const analytics = await loadAnalytics();
    analytics.setConsent("granted");

    analytics.capturePageview("/zones");

    expect(mocks.capture).toHaveBeenCalledWith("$pageview", {
      path: "/zones",
      $current_url: "http://ops.local/zones",
    });
  });
});

describe("identity", () => {
  it("identifies the signed-in admin by opaque id and role only", async () => {
    const analytics = await loadAnalytics();
    analytics.setConsent("granted");

    analytics.identifyUser("admin-42", { role: "ADMIN" });

    expect(mocks.identify).toHaveBeenCalledWith("admin-42", { role: "ADMIN" });
  });

  it("applies an identify that happened before consent", async () => {
    const analytics = await loadAnalytics();

    analytics.identifyUser("admin-7", { role: "ADMIN" });
    expect(mocks.identify).not.toHaveBeenCalled();

    analytics.setConsent("granted");
    expect(mocks.identify).toHaveBeenCalledWith("admin-7");
  });

  it("forgets the person on sign-out", async () => {
    const analytics = await loadAnalytics();
    analytics.setConsent("granted");
    analytics.identifyUser("admin-9", { role: "ADMIN" });

    analytics.resetAnalytics();

    expect(mocks.reset).toHaveBeenCalled();
    expect(mocks.reset.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.identify.mock.invocationCallOrder[0]!,
    );
  });

  it("opts an initialised client back in when consent returns", async () => {
    const analytics = await loadAnalytics();
    analytics.setConsent("granted");

    analytics.setConsent("denied");
    analytics.setConsent("granted");

    expect(mocks.optOut).toHaveBeenCalled();
    expect(mocks.optIn).toHaveBeenCalled();
  });
});
