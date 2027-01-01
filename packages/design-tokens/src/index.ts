/**
 * Go Foodie design tokens — single source of truth for the brand system.
 * The palette is derived from the owner-supplied Go Foodie lockup: cocoa
 * brown, roasted orange, and the brighter smile accent.
 * Consumed by apps/customer, apps/driver (RN), apps/admin (web, via
 * tokens.css) and any server-rendered surfaces.
 */

export const colors = {
  /** Primary — cocoa brown from the Go Foodie mark: headers, chrome, emphasis. */
  brandTeal: "#7A3F1C",
  tealSecondary: "#A9551D",
  /** Dark cocoa ink for readable body copy on warm surfaces. */
  bodyInk: "#2B160B",
  /** Action accent — the warm orange smile from the logo. */
  rushAmber: "#FF9718",
  amberDeep: "#CD6921",
  amberLight: "#FFB34D",
  /** Neutrals for light surfaces. */
  nearBlack: "#101418",
  white: "#FFFFFF",
  /** Customer-app surfaces — warm, quiet neutrals that let food and amber CTAs lead. */
  canvas: "#FFF9F5",
  surface: "#FFFFFF",
  surfaceMuted: "#FFF0E5",
  line: "#EFD7C5",
  muted: "#735847",
  success: "#1D7A58",
  successSurface: "#E0F3EA",
  danger: "#B3261E",
  warning: "#8A5B00",
} as const;

/** Rounded shape language from the generous curves in the Go Foodie mark. */
export const radius = {
  sm: 10,
  md: 12,
  lg: 14,
  xl: 22,
  pill: 999,
} as const;

/** Minimum touch target (PROPOSAL-v1 §1: ≥44px, large targets). */
export const touch = {
  minTarget: 44,
} as const;

/** Shared rhythm for the mobile apps. Values are density-safe on small phones. */
export const spacing = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
} as const;

export const type = {
  display: 32,
  h1: 26,
  h2: 20,
  title: 17,
  body: 15,
  small: 13,
  micro: 11,
} as const;

/**
 * Typography: final font choice is deferred to implementation but must
 * support Latin + Ethiopic (future Amharic/Afaan Oromo) — e.g. Noto Sans
 * Ethiopic in the fallback chain. Rounded geometric sans for headings,
 * system sans for body until a brand font is picked.
 */
export const fonts = {
  heading: '"Rounded Geometric Sans", "Noto Sans Ethiopic", system-ui, sans-serif',
  body: 'system-ui, -apple-system, "Noto Sans Ethiopic", sans-serif',
} as const;

/** Motion/shape motifs: a gentle forward smile / delivery movement cue. */
export const motifs = {
  speedLineAngleDeg: -8,
  mascotAsset: "apps/customer/assets/brand/go-foodie-logo.png",
} as const;

export const tokens = { colors, radius, touch, spacing, type, fonts, motifs } as const;

export type DesignTokens = typeof tokens;
