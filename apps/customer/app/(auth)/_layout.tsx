import { Stack } from "expo-router";
import React from "react";

/** Unauthenticated flow: phone → OTP (§7.1.2–7.1.4). */
export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
