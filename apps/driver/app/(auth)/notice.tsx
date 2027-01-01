import { useRouter } from "expo-router";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useAuth } from "../../src/auth/auth-context";
import { theme } from "../../src/theme";

/**
 * A signed-in account with role ≠ DRIVER (a customer account can sign in on
 * any phone, §15.2 — the role came from how the account was provisioned).
 * §8.1.1 registers drivers through their application + admin approval, so
 * this screen says so honestly and offers sign-out — never a fake success.
 */
export default function NoticeScreen() {
  const router = useRouter();
  const { signOut } = useAuth();

  async function out() {
    await signOut();
    router.replace("/login");
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>This is the driver app</Text>
      <Text style={styles.body}>
        Your account is registered as a customer, so driving is not available for it. Driver
        accounts are created through the driver application and approved by Go Foodie operations
        (§8.1.1–§8.1.2).
      </Text>
      <Pressable style={styles.cta} onPress={() => void out()} accessibilityRole="button">
        <Text style={styles.ctaLabel}>Sign in with a driver account</Text>
      </Pressable>
      <Pressable onPress={() => void out()} accessibilityRole="button">
        <Text style={styles.back}>Sign out</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.white,
    padding: 24,
    paddingTop: 96,
  },
  title: {
    fontSize: 26,
    fontWeight: "800",
    color: theme.colors.bodyInk,
  },
  body: {
    marginTop: 14,
    fontSize: 16,
    lineHeight: 24,
    color: theme.colors.tealSecondary,
  },
  cta: {
    marginTop: 32,
    height: 52,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.rushAmber,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaLabel: {
    fontSize: 17,
    fontWeight: "700",
    color: theme.colors.nearBlack,
  },
  back: {
    marginTop: 24,
    textAlign: "center",
    fontSize: 15,
    color: theme.colors.tealSecondary,
    textDecorationLine: "underline",
  },
});
