import { Stack } from "expo-router";
import React from "react";

import { theme } from "../../src/theme";

/** Authenticated flow (§7 screens 5–22). Teal headers, white surfaces. */
export default function AppLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: theme.colors.brandTeal },
        headerTintColor: theme.colors.white,
      }}
    >
      <Stack.Screen name="home" options={{ title: "Go Foodie", headerShown: false }} />
      <Stack.Screen name="restaurant/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="restaurant-map" options={{ title: "Go Foodie location" }} />
      <Stack.Screen name="food-order-confirmation" options={{ title: "Order received", headerBackVisible: false }} />
      <Stack.Screen name="checkout" options={{ title: "Delivery details" }} />
      <Stack.Screen name="payment" options={{ title: "Pay Go Foodie" }} />
      <Stack.Screen name="tracking" options={{ title: "Track delivery" }} />
      <Stack.Screen name="history" options={{ title: "History" }} />
      <Stack.Screen name="profile" options={{ title: "Profile" }} />
    </Stack>
  );
}
