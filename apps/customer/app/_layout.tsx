import { Stack } from "expo-router";
import { Head } from "expo-router/head";
import { useEffect } from "react";
import { Platform } from "react-native";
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
  useEffect(() => {
    if (Platform.OS !== "web" || !("serviceWorker" in navigator)) return;
    const base = process.env.EXPO_BASE_URL || "";
    void navigator.serviceWorker.register(`${base}/sw.js`, { scope: `${base}/` });
  }, []);

  return (
    <AuthProvider>
      <DeliveryLocationProvider>
        <CartProvider>
          <Head>
            <title>Go Foodie — Café &amp; Restaurant Delivery</title>
            <meta name="theme-color" content="#7A3F1C" />
            <meta name="apple-mobile-web-app-capable" content="yes" />
            <meta name="apple-mobile-web-app-status-bar-style" content="default" />
            <meta name="apple-mobile-web-app-title" content="Go Foodie" />
            <link rel="manifest" href={`${process.env.EXPO_BASE_URL || ""}/manifest.webmanifest`} />
            <link rel="apple-touch-icon" href={`${process.env.EXPO_BASE_URL || ""}/icons/gofoodie-192.png`} />
          </Head>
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
