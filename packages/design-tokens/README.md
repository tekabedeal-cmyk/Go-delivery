# Design Tokens

Status: Go Foodie brand system tokens derived from the owner-supplied Go Foodie logo.

- `src/index.ts` — source of truth (typed): deep teal `#0D4A55` primary, amber `#F2B705` action color, body ink `#0B3B44` (AA on white), neutrals, 10–14px radii, ≥44px touch targets, Latin+Ethiopic font stacks, speed-line motif angle.
- `src/tokens.css` — CSS custom-property mirror for web (admin dashboard, marketing). **Keep in sync with index.ts.**
- RN apps import the TS module directly (`import { colors } from "@go-foodie/design-tokens"`).

Rules (PROPOSAL-v1 §1): teal-on-white and white-on-teal pass contrast for large text; body text uses `bodyInk`; amber is reserved for CTAs/status/"Rush" moments; do not alter the core identity (AGENTS.md brand Stop-and-Ask).
