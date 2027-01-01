import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";

import { colors, fonts, radius, touch } from "@go-foodie/design-tokens";

import AnalyticsProvider from "./analytics-provider";

import "./globals.css";

export const metadata: Metadata = {
  title: "Go Foodie Delivery Management",
  description: "Go Foodie's single delivery management dashboard for payment, orders, dispatch, drivers and delivery quality.",
};

/**
 * Root layout: publishes the approved brand tokens (PROPOSAL-v1 §1) as CSS
 * variables so globals.css and every screen style from the same source the
 * customer/driver apps use — no second palette for the dashboard.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  const tokenVars = {
    "--c-teal": colors.brandTeal,
    "--c-teal-2": colors.tealSecondary,
    "--c-ink": colors.bodyInk,
    "--c-amber": colors.rushAmber,
    "--c-amber-deep": colors.amberDeep,
    "--c-black": colors.nearBlack,
    "--c-white": colors.white,
    "--c-surface": "#FFF9F5",
    "--c-line": "#EFD7C5",
    "--c-muted": "#735847",
    "--c-danger": "#B3261E",
    "--radius-sm": `${radius.sm}px`,
    "--radius-md": `${radius.md}px`,
    "--radius-lg": `${radius.lg}px`,
    "--touch-min": `${touch.minTarget}px`,
    "--font-heading": fonts.heading,
    "--font-body": fonts.body,
  } as CSSProperties;

  return (
    <html lang="en" style={tokenVars}>
      <body>
        <AnalyticsProvider>{children}</AnalyticsProvider>
      </body>
    </html>
  );
}
