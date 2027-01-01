import { useRouter, useSegments } from "expo-router";
import React from "react";
import { Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";

import { theme } from "./theme";

export function Wordmark({ inverse = false }: { inverse?: boolean }) {
  return <Text style={[styles.wordmark, inverse && styles.wordmarkInverse]} accessibilityRole="header">Go <Text style={inverse ? styles.wordmarkRushInverse : styles.wordmarkRush}>Foodie</Text></Text>;
}

export function PrimaryButton({ label, onPress, disabled = false, accessibilityLabel }: { label: string; onPress: () => void; disabled?: boolean; accessibilityLabel?: string }) {
  return <Pressable style={({ pressed }) => [styles.primaryButton, disabled && styles.disabled, pressed && !disabled && styles.pressed]} onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}><Text style={styles.primaryButtonLabel}>{label}</Text><Text style={styles.primaryButtonArrow}>→</Text></Pressable>;
}

export function SectionHeading({ title, action }: { title: string; action?: React.ReactNode }) {
  return <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{title}</Text>{action}</View>;
}

/** Food-first navigation for the dedicated Go Foodie customer app. */
export function CustomerTabBar() {
  const router = useRouter();
  const segment = useSegments().at(-1);
  const tabs = [
    { key: "home", label: "Home", icon: "⌂", href: "/home" },
    { key: "restaurant", label: "Menu", icon: "⌑", href: "/restaurant/go-foodie" },
    { key: "history", label: "Orders", icon: "◷", href: "/history" },
    { key: "profile", label: "You", icon: "◉", href: "/profile" },
  ] as const;
  return <View style={styles.tabBar} accessibilityLabel="Customer navigation">{tabs.map((tab) => {
    const active = segment === tab.key;
    return <Pressable key={tab.key} style={({ pressed }) => [styles.tab, active && styles.tabActive, pressed && styles.tabPressed]} onPress={() => router.replace(tab.href)} accessibilityRole="tab" accessibilityState={{ selected: active }} accessibilityLabel={tab.label}><Text style={[styles.tabIcon, active && styles.tabIconActive]}>{tab.icon}</Text><Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{tab.label}</Text></Pressable>;
  })}</View>;
}

export const cardShadow: ViewStyle = { shadowColor: "#5B2A10", shadowOpacity: 0.13, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 4 };

const styles = StyleSheet.create({
  wordmark: { fontSize: 24, fontWeight: "900", letterSpacing: -1.1, color: theme.colors.brandTeal }, wordmarkInverse: { color: theme.colors.white }, wordmarkRush: { color: theme.colors.amberDeep }, wordmarkRushInverse: { color: theme.colors.rushAmber },
  primaryButton: { minHeight: 56, paddingHorizontal: theme.spacing.lg, borderRadius: theme.radius.md, backgroundColor: theme.colors.rushAmber, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: theme.spacing.sm }, primaryButtonLabel: { fontSize: theme.type.title, fontWeight: "800", color: theme.colors.nearBlack }, primaryButtonArrow: { fontSize: 24, lineHeight: 25, color: theme.colors.nearBlack }, disabled: { opacity: 0.5 }, pressed: { transform: [{ scale: 0.985 }], opacity: 0.9 },
  sectionHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: theme.spacing.md }, sectionTitle: { fontSize: theme.type.h2, fontWeight: "800", letterSpacing: -0.35, color: theme.colors.bodyInk },
  tabBar: { flexDirection: "row", backgroundColor: theme.colors.surface, borderTopWidth: 1, borderTopColor: theme.colors.line, paddingHorizontal: theme.spacing.sm, paddingTop: 10, paddingBottom: 12, shadowColor: "#5B2A10", shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: -4 }, elevation: 12 }, tab: { flex: 1, minHeight: 54, borderRadius: 16, alignItems: "center", justifyContent: "center", gap: 2 }, tabActive: { backgroundColor: "#FFF0E5" }, tabPressed: { opacity: 0.72, transform: [{ scale: 0.97 }] }, tabIcon: { fontSize: 20, color: theme.colors.muted, lineHeight: 22 }, tabIconActive: { color: theme.colors.amberDeep, fontWeight: "900" }, tabLabel: { fontSize: 11, color: theme.colors.muted, fontWeight: "700" }, tabLabelActive: { color: theme.colors.brandTeal, fontWeight: "900" },
});
