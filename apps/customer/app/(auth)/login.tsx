import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { isValidPhone } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import { theme } from "../../src/theme";

/** §7 screen 4 — Login: phone entry, one dominant action (amber CTA). */
export default function LoginScreen() {
  const router = useRouter();
  const { requestCode, signInTestCustomer } = useAuth();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = isValidPhone(phone) && !busy;

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      if (await signInTestCustomer(phone.trim())) {
        router.replace("/home");
        return;
      }
      await requestCode(phone.trim());
      router.push({ pathname: "/verify", params: { phone: phone.trim() } });
    } catch {
      setError("Could not send the code. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={styles.header}>
        <View style={styles.glow} />
        <Image source={require("../../assets/brand/go-foodie-main-logo.png")} style={styles.logo} resizeMode="contain" accessibilityLabel="Go Foodie" />
        <Text style={styles.tagline}>Good food, delivered across Addis Ababa</Text>
      </View>

      <View style={styles.form}>
        <Text style={styles.label}>Phone number</Text>
        <TextInput
          style={styles.input}
          value={phone}
          onChangeText={setPhone}
          placeholder="09xxxxxxxx"
          placeholderTextColor={theme.colors.tealSecondary}
          keyboardType="phone-pad"
          autoComplete="tel"
          accessibilityLabel="Phone number"
        />
        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable
          style={[styles.cta, !canSubmit && styles.ctaDisabled]}
          onPress={submit}
          disabled={!canSubmit}
          accessibilityRole="button"
          accessibilityLabel="Continue with phone number"
        >
          <Text style={styles.ctaLabel}>{busy ? "Continuing…" : "Continue"}</Text>
        </Pressable>
        <Text style={styles.hint}>
          We will text you a 6-digit code. Standard SMS rates apply.
        </Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.white,
  },
  header: {
    backgroundColor: theme.colors.white,
    minHeight: 310,
    paddingTop: 68,
    paddingBottom: 44,
    paddingHorizontal: 24,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  glow: { position: "absolute", right: -80, top: -90, width: 250, height: 250, borderRadius: 125, backgroundColor: theme.colors.rushAmber, opacity: 0.2 },
  logo: { width: 205, height: 86, alignSelf: "flex-start" },
  wordmark: {
    fontSize: 34,
    fontWeight: "800",
    color: theme.colors.white,
  },
  tagline: {
    marginTop: 18,
    fontSize: 15,
    color: theme.colors.bodyInk,
  },
  form: {
    marginHorizontal: 20,
    marginTop: -24,
    padding: 22,
    borderRadius: 22,
    backgroundColor: theme.colors.surface,
    shadowColor: "#5B2A10",
    shadowOpacity: 0.14,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 5,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: theme.colors.bodyInk,
    marginBottom: 8,
  },
  input: {
    height: 52,
    borderWidth: 1,
    borderColor: theme.colors.line,
    borderRadius: 16,
    paddingHorizontal: 14,
    fontSize: 18,
    color: theme.colors.bodyInk,
  },
  error: {
    marginTop: 12,
    color: "#B00020",
    fontSize: 14,
  },
  cta: {
    marginTop: 24,
    height: 52,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.rushAmber,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaDisabled: {
    opacity: 0.5,
  },
  ctaLabel: {
    fontSize: 17,
    fontWeight: "700",
    color: theme.colors.nearBlack,
  },
  hint: {
    marginTop: 16,
    fontSize: 13,
    color: theme.colors.tealSecondary,
    textAlign: "center",
  },
});
