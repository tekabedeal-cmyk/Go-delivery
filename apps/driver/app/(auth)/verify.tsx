import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { ApiError, isValidOtpCode } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import { theme } from "../../src/theme";

/**
 * §8.1 screen 3 — OTP verify. On success we return to "/", where the gate
 * reads GET /me: PENDING/REJECTED/SUSPENDED → approval screen, APPROVED →
 * home (§8.1.2–8.1.3), never straight to home.
 */
export default function VerifyScreen() {
  const router = useRouter();
  const { phone, registration } = useLocalSearchParams<{ phone: string; registration?: string }>();
  const { verifyCode } = useAuth();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = isValidOtpCode(code) && !busy;

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await verifyCode(code, registration === "1");
      // Driver applicants need their application form before the approval gate.
      router.replace(registration === "1" ? "/application" : "/");
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Could not verify the code. Check your connection and try again.";
      setError(message);
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={styles.body}>
        <Text style={styles.title}>Enter your code</Text>
        <Text style={styles.subtitle}>Sent to {phone ?? "your number"}</Text>

        <TextInput
          style={styles.input}
          value={code}
          onChangeText={setCode}
          placeholder="123456"
          placeholderTextColor={theme.colors.tealSecondary}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          maxLength={6}
          accessibilityLabel="Verification code"
        />
        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable
          style={[styles.cta, !canSubmit && styles.ctaDisabled]}
          onPress={submit}
          disabled={!canSubmit}
          accessibilityRole="button"
          accessibilityLabel="Verify code"
        >
          {busy ? (
            <ActivityIndicator color={theme.colors.nearBlack} />
          ) : (
            <Text style={styles.ctaLabel}>Verify</Text>
          )}
        </Pressable>

        <Pressable onPress={() => router.back()} accessibilityRole="button">
          <Text style={styles.back}>Change phone number</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.white,
  },
  body: {
    flex: 1,
    padding: 24,
    paddingTop: 80,
  },
  title: {
    fontSize: 26,
    fontWeight: "800",
    color: theme.colors.bodyInk,
  },
  subtitle: {
    marginTop: 6,
    fontSize: 15,
    color: theme.colors.tealSecondary,
    marginBottom: 28,
  },
  input: {
    height: 60,
    borderWidth: 1.5,
    borderColor: theme.colors.tealSecondary,
    borderRadius: theme.radius.md,
    paddingHorizontal: 14,
    fontSize: 26,
    letterSpacing: 10,
    textAlign: "center",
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
  back: {
    marginTop: 24,
    textAlign: "center",
    fontSize: 15,
    color: theme.colors.tealSecondary,
    textDecorationLine: "underline",
  },
});