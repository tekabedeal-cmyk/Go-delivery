import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React from "react";

import { AuthProvider } from "../src/auth/auth-context";
import { theme } from "../src/theme";

/**
 * Root layout (§8.0): one light navigation stack, teal chrome, auth gate via
 * AuthProvider. Route-level gates (approval / non-driver) live in app/index.
 */
export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.colors.brandTeal },
          headerTintColor: theme.colors.white,
          headerTitleStyle: { fontFamily: "System", fontWeight: "700" },
          contentStyle: { backgroundColor: theme.colors.driverBackground },
        }}
      />
    </AuthProvider>
  );
}
