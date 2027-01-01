/**
 * Theme re-exports the approved brand tokens (PROPOSAL-v1 §1) for the
 * driver app. Screens import from here; nothing invents colors or
 * metrics — those live only in @go-foodie/design-tokens.
 */
import { colors, fonts, motifs, radius, touch } from "@go-foodie/design-tokens";

/**
 * Driver-only operational palette. It deliberately layers on top of the
 * shared Go Foodie brand tokens rather than changing them, so the customer app
 * keeps its warmer food-led appearance.
 */
const driverColors = {
  ...colors,
  driverBackground: "#FFF9F5",
  driverSurface: "#FFFFFF",
  driverSurfaceRaised: "#FFF0E5",
  driverLine: "#EFD7C5",
  driverForest: "#7A3F1C",
  driverText: "#2B160B",
  driverMuted: "#735847",
  driverOnline: "#169B62",
  driverCyan: "#CD6921",
  driverCoral: "#B3261E",
} as const;

export const theme = { colors: driverColors, fonts, motifs, radius, touch } as const;

export type Theme = typeof theme;
