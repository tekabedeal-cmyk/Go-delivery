import { Stack } from "expo-router";
import React from "react";

import { theme } from "../../src/theme";

/** Authenticated flow (§8 screens 2 and 4–13). Teal headers, white surfaces. */
export default function AppLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: theme.colors.brandTeal },
        headerTintColor: theme.colors.white,
      }}
    >
      <Stack.Screen name="home" options={{ title: "Go Foodie Driver", headerShown: false }} />
      <Stack.Screen name="approval" options={{ title: "Driver status" }} />
      <Stack.Screen name="job" options={{ title: "Active delivery" }} />
      {/* §8.1.14–16 driver screens — pushed Stacks, back returns to Home. */}
      <Stack.Screen name="history" options={{ title: "Delivery history" }} />
      <Stack.Screen name="earnings" options={{ title: "Earnings" }} />
      <Stack.Screen name="profile" options={{ title: "Profile & settings" }} />
      <Stack.Screen name="delivery-detail" options={{ title: "Job detail" }} />
    </Stack>
  );
}
