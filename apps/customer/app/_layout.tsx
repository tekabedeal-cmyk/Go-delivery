import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React from "react";

import { AuthProvider } from "../src/auth/auth-context";
import { CartProvider } from "../src/food/cart-context";
import { DeliveryLocationProvider } from "../src/location/delivery-location-context";
import { theme } from "../src/theme";

/**
 * Root layout (§7): one light navigation stack, teal chrome, auth gate via
 * AuthProvider. Route-level guards live in app/index (post-auth routing).
 */
export default function RootLayout() {
  return (
    <AuthProvider>
      <DeliveryLocationProvider>
        <CartProvider>
          <StatusBar style="light" />
          <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.colors.brandTeal },
          headerTintColor: theme.colors.white,
          headerTitleStyle: { fontFamily: "System", fontWeight: "700" },
          contentStyle: { backgroundColor: theme.colors.white },
        }}
          />
        </CartProvider>
      </DeliveryLocationProvider>
    </AuthProvider>
  );
}
