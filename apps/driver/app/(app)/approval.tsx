import { useRouter } from "expo-router";
import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { useAuth } from "../../src/auth/auth-context";
import { theme } from "../../src/theme";

const COPY: Record<string, { title: string; body: string }> = {
  PENDING: {
    title: "Application under review",
    body: "Our team is reviewing your driver application. You will be contacted once a decision is made — you can check back here at any time.",
  },
  REJECTED: {
    title: "Application not approved",
    body: "Your driver application was not approved. If you believe this is a mistake, contact support and we will look into it.",
  },
  SUSPENDED: {
    title: "Account disabled",
    body: "This driver account is suspended. Contact Go Foodie support for details.",
  },
};

/**
 * §8.1 screen 2 — Driver approval gate. Covers PENDING (review), REJECTED and
 * SUSPENDED; offline it renders from the cached /me result. "Refresh" re-runs
 * GET /me so an admin approval shows up without a new login.
 */
export default function ApprovalScreen() {
  const router = useRouter();
  const { profile, loadProfile, signOut } = useAuth();
  const [refreshing, setRefreshing] = useState(false);

  const key = profile?.driverStatus ?? "PENDING";
  const copy = COPY[key] ?? COPY.PENDING!;

  async function refresh() {
    setRefreshing(true);
    const updated = await loadProfile();
    setRefreshing(false);
    if (updated?.role === "DRIVER" && updated.driverStatus === "APPROVED") {
      router.replace("/home");
    }
  }

  async function out() {
    await signOut();
    router.replace("/login");
  }

  return (
    <View style={styles.container}>
      <Text style={styles.badge}>{key}</Text>
      <Text style={styles.title}>{copy.title}</Text>
      <Text style={styles.body}>{copy.body}</Text>

      <Pressable
        style={[styles.cta, refreshing && styles.ctaDisabled]}
        onPress={() => void refresh()}
        disabled={refreshing}
        accessibilityRole="button"
        accessibilityLabel="Refresh approval status"
      >
        {refreshing ? (
          <ActivityIndicator color={theme.colors.nearBlack} />
        ) : (
          <Text style={styles.ctaLabel}>Refresh status</Text>
        )}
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
    backgroundColor: theme.colors.driverBackground,
    padding: 24,
    paddingTop: 48,
  },
  badge: {
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.rushAmber,
    color: theme.colors.nearBlack,
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 1,
  },
  title: {
    marginTop: 20,
    fontSize: 26,
    fontWeight: "800",
    color: theme.colors.driverText,
  },
  body: {
    marginTop: 14,
    fontSize: 16,
    lineHeight: 24,
    color: theme.colors.driverMuted,
  },
  cta: {
    marginTop: 32,
    height: 52,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.rushAmber,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaDisabled: {
    opacity: 0.6,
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
    color: theme.colors.driverMuted,
    textDecorationLine: "underline",
  },
});
