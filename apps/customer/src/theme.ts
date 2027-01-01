/**
 * Theme re-exports the approved brand tokens (PROPOSAL-v1 §1) for the
 * customer app. Screens import from here; nothing invents colors or
 * metrics — those live only in @go-foodie/design-tokens.
 */
import { colors, fonts, motifs, radius, spacing, touch, type } from "@go-foodie/design-tokens";

export const theme = { colors, fonts, motifs, radius, spacing, touch, type } as const;

export type Theme = typeof theme;
