import { Redirect } from "expo-router";
import React, { useEffect } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";

import { useAuth } from "../src/auth/auth-context";
import { theme } from "../src/theme";

/**
 * Splash + §8.1.2/3 gate: after sign-in the /me role + approval decision
 * choose the destination — non-driver account → notice, PENDING/REJECTED/
 * SUSPRESSED → approval screen, APPROVED → home. Nothing here changes data.
 */
export default function Index() {
  const { status, profile, profileError, loadProfile } = useAuth();

  useEffect(() => {
    if (status === "signedIn" && !profile && !profileError) {
      void loadProfile();
    }
  }, [status, profile, profileError, loadProfile]);

  if (status === "loading" || (status === "signedIn" && !profile && !profileError)) {
    return (
      <View style={styles.splash}>
        <Image source={require("../assets-go-foodie-main-logo.png")} style={styles.logo} resizeMode="contain" accessibilityLabel="Go Foodie" />
        <Text style={styles.wordmark}>Driver</Text>
        <ActivityIndicator color={theme.colors.rushAmber} style={styles.spinner} />
      </View>
    );
  }

  if (status === "signedOut") {
    return <Redirect href="/login" />;
  }

  if (profileError) {
    // Transport failure loading /me (§21): never guess the gate — retry.
    return (
      <View style={styles.splash}>
        <Image source={require("../assets-go-foodie-main-logo.png")} style={styles.logo} resizeMode="contain" accessibilityLabel="Go Foodie" />
        <Text style={styles.wordmark}>Driver</Text>
        <Text style={styles.errorText}>Could not load your driver status.</Text>
        <Pressable onPress={() => void loadProfile()} accessibilityRole="button">
          <Text style={styles.retry}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  if (!profile) return null;

  if (profile.role !== "DRIVER") return <Redirect href="/notice" />;
  if (profile.driverStatus === null) return <Redirect href="/application" />;
  if (profile.driverStatus !== "APPROVED") return <Redirect href="/approval" />;
  return <Redirect href="/home" />;
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.white,
  },
  wordmark: {
    marginTop: 4,
    fontSize: 30,
    fontWeight: "800",
    color: theme.colors.bodyInk,
    letterSpacing: 0.5,
  },
  logo: { width: 188, height: 62 },
  spinner: {
    marginTop: 24,
  },
  errorText: {
    marginTop: 16,
    color: theme.colors.bodyInk,
    fontSize: 15,
    textAlign: "center",
    paddingHorizontal: 32,
  },
  retry: {
    marginTop: 16,
    fontSize: 16,
    fontWeight: "700",
    color: theme.colors.rushAmber,
    textDecorationLine: "underline",
  },
});
