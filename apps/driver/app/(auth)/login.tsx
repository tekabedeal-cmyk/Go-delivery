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

/**
 * §8.1 screen 3 — Driver login: identical phone → OTP flow as the customer
 * app (§15.2 same auth system, DRIVER role); the approval gate runs after
 * verify in app/index.
 */
export default function LoginScreen() {
  const router = useRouter();
  const { requestCode } = useAuth();
  const [phone, setPhone] = useState("");
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = isValidPhone(phone) && !busy;

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await requestCode(phone.trim(), registering);
      router.push({ pathname: "/verify", params: { phone: phone.trim(), registration: registering ? "1" : "0" } });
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
        <Image source={require("../../assets-go-foodie-main-logo.png")} style={styles.logo} resizeMode="contain" accessibilityLabel="Go Foodie" />
        <Text style={styles.wordmark}>Driver delivery partner</Text>
        <Text style={styles.tagline}>Drive, deliver, earn</Text>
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
          style={styles.switchMode}
          onPress={() => setRegistering((value) => !value)}
          accessibilityRole="button"
          accessibilityLabel={registering ? "Switch to sign in" : "Start driver registration"}
        >
          <Text style={styles.switchModeText}>
            {registering ? "Already have an account? Sign in" : "New driver? Apply to join"}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.cta, !canSubmit && styles.ctaDisabled]}
          onPress={submit}
          disabled={!canSubmit}
          accessibilityRole="button"
          accessibilityLabel="Send verification code"
        >
          <Text style={styles.ctaLabel}>{busy ? "Sending…" : "Send code"}</Text>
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
    paddingTop: 96,
    paddingBottom: 40,
    paddingHorizontal: 24,
  },
  wordmark: {
    marginTop: 8,
    fontSize: 32,
    fontWeight: "800",
    color: theme.colors.bodyInk,
  },
  logo: { width: 210, height: 70 },
  tagline: {
    marginTop: 8,
    fontSize: 15,
    color: theme.colors.tealSecondary,
  },
  form: {
    padding: 24,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: theme.colors.bodyInk,
    marginBottom: 8,
  },
  input: {
    height: 52,
    borderWidth: 1.5,
    borderColor: theme.colors.tealSecondary,
    borderRadius: theme.radius.md,
    paddingHorizontal: 14,
    fontSize: 18,
    color: theme.colors.bodyInk,
  },
  error: {
    marginTop: 12,
    color: "#B00020",
    fontSize: 14,
  },
  switchMode: {
    marginTop: 20,
    alignItems: "center",
  },
  switchModeText: {
    color: theme.colors.brandTeal,
    fontSize: 15,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  cta: {
    marginTop: 24,
    height: 52,
    borderRadius: theme.radius.md,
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
