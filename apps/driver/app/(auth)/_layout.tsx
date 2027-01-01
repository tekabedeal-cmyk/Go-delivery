import { Stack } from "expo-router";
import React from "react";

/** Unauthenticated flow: phone → OTP (§8.1.3, same auth as the customer app). */
export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}