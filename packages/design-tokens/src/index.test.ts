import { describe, expect, it } from "vitest";

import { colors, fonts, motifs, radius, tokens, touch } from "./index";

/**
 * PROPOSAL-v1 §1 is the approved brand-fact list, and this package claims to
 * hold "the approved brand facts only; no invented colors or metrics". These
 * tests pin that claim: brand colors stay inside the logo-sampled ranges,
 * body text clears WCAG AA on white, and the interaction metrics the spec
 * states (≥44px targets, Ethiopic-capable fonts) cannot be edited down.
 */

function rgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  expect(value).toMatch(/^[0-9A-Fa-f]{6}$/);
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

/** True when every channel sits between the two sampled range endpoints. */
function withinRange(hex: string, low: string, high: string): boolean {
  const [r, g, b] = rgb(hex);
  const [r0, g0, b0] = rgb(low);
  const [r1, g1, b1] = rgb(high);
  return (
    r >= Math.min(r0, r1) && r <= Math.max(r0, r1) &&
    g >= Math.min(g0, g1) && g <= Math.max(g0, g1) &&
    b >= Math.min(b0, b1) && b <= Math.max(b0, b1)
  );
}

/** WCAG 2.1 relative luminance / contrast ratio. */
function contrastOnWhite(hex: string): number {
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(hex);
  const luminance = 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  return 1.05 / (luminance + 0.05);
}

describe("brand colors stay inside the logo-sampled ranges (§1)", () => {
  it("primary teal range #0D4A55–#1B5E68", () => {
    expect(withinRange(colors.brandTeal, "#0D4A55", "#1B5E68")).toBe(true);
    expect(withinRange(colors.tealSecondary, "#0D4A55", "#1B5E68")).toBe(true);
  });

  it("amber accent range #E9A800–#FFC421", () => {
    for (const amber of [colors.rushAmber, colors.amberDeep, colors.amberLight]) {
      expect(withinRange(amber, "#E9A800", "#FFC421")).toBe(true);
    }
  });

  it("every token is a 6-digit hex value", () => {
    for (const value of Object.values(colors)) expect(value).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe("accessibility metrics", () => {
  it("body ink clears WCAG AA on white (≥4.5:1)", () => {
    expect(contrastOnWhite(colors.bodyInk)).toBeGreaterThanOrEqual(4.5);
  });

  it("brand teal clears WCAG AA on white (≥4.5:1)", () => {
    expect(contrastOnWhite(colors.brandTeal)).toBeGreaterThanOrEqual(4.5);
  });

  it("touch targets are at least 44px (§1)", () => {
    expect(touch.minTarget).toBeGreaterThanOrEqual(44);
  });
});

describe("shape + typography tokens", () => {
  it("corner radius increases sm → md → lg, all positive", () => {
    expect(radius.sm).toBeGreaterThan(0);
    expect(radius.sm).toBeLessThan(radius.md);
    expect(radius.md).toBeLessThan(radius.lg);
  });

  it("fonts can render Latin and Ethiopic (§1 localization readiness)", () => {
    expect(fonts.heading).toContain("Ethiopic");
    expect(fonts.body).toContain("Ethiopic");
  });

  it("keeps the speed-line motif (-12° diagonal) and mascot asset", () => {
    expect(motifs.speedLineAngleDeg).toBe(-12);
    expect(motifs.mascotAsset.length).toBeGreaterThan(0);
  });

  it("exports one composed token object for non-RN consumers", () => {
    expect(tokens.colors).toBe(colors);
    expect(tokens.radius).toBe(radius);
    expect(tokens.touch).toBe(touch);
  });
});
