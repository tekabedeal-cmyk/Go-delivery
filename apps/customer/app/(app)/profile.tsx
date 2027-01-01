import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { ApiError, getMe, updateMe, type Me } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import {
  FAQ,
  initials,
  profileRows,
  validateName,
} from "../../src/profile/profile-view-model";
import { theme } from "../../src/theme";

/**
 * §7 screens 20–22 — Profile / Settings / Help, backed by the real
 * GET /me (§18.2): identity rows (phone read-only — it *is* the identity,
 * §15.3), name editing through PATCH /me, the offline FAQ-lite, and sign-out.
 * Saved addresses and account deletion stay out: the address API (§18.7) and
 * the deletion policy (§24 C5) do not exist yet.
 */
export default function ProfileScreen() {
  const router = useRouter();
  const { accessToken, signOut } = useAuth();

  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  async function load(): Promise<void> {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getMe({ accessToken });
      setMe(res.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  async function saveName(): Promise<void> {
    if (!accessToken) return;
    const problem = validateName(name);
    setNameError(problem);
    if (problem) return;
    setSaving(true);
    try {
      const res = await updateMe(name.trim(), { accessToken });
      setMe(res.data);
      setEditing(false);
      setName("");
    } catch (err) {
      // Unsaved input is preserved (§7 screen 20 error rule).
      setNameError(
        err instanceof ApiError ? err.message : "Couldn't save your name — check your connection.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut(): Promise<void> {
    // Local session clear works offline (§7.1.21); tokens die at expiry anyway.
    await signOut();
    router.replace("/login");
  }

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={theme.colors.brandTeal} />
        <Text style={styles.centeredText}>Loading your profile…</Text>
      </View>
    );
  }

  if (error || !me) {
    return (
      <View style={styles.centered}>
        <Text style={styles.stateTitle}>Couldn't load your profile</Text>
        <Text style={styles.stateDetail}>
          {error instanceof ApiError ? error.message : "Check your connection and try again."}
        </Text>
        <Pressable style={styles.retry} onPress={() => void load()} accessibilityRole="button">
          <Text style={styles.retryLabel}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  const rows = profileRows(me);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials(me.name)}</Text>
        </View>
        <Text style={styles.name}>{me.name?.trim() || "Set your name"}</Text>
        <Text style={styles.phone}>{me.phone}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Profile</Text>
        {rows.map((row) => (
          <View key={row.label} style={styles.row}>
            <Text style={styles.rowLabel}>{row.label}</Text>
            <Text style={[styles.rowValue, row.readOnly && styles.rowReadOnly]}>{row.value}</Text>
          </View>
        ))}

        {editing ? (
          <View style={styles.editBox}>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={(text) => {
                setName(text);
                setNameError(null);
              }}
              placeholder="Your name"
              placeholderTextColor={theme.colors.tealSecondary}
              accessibilityLabel="Your name"
              autoFocus
            />
            {nameError ? <Text style={styles.error}>{nameError}</Text> : null}
            <View style={styles.editActions}>
              <Pressable
                style={[styles.save, saving && styles.disabled]}
                onPress={() => void saveName()}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel="Save name"
              >
                <Text style={styles.saveLabel}>{saving ? "Saving…" : "Save"}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setEditing(false);
                  setNameError(null);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.cancel}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable
            style={styles.editButton}
            onPress={() => {
              setName(me.name ?? "");
              setEditing(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Edit name"
          >
            <Text style={styles.editLabel}>Edit name</Text>
          </Pressable>
        )}
        <Text style={styles.hint}>
          Your phone number is your sign-in identity, so it can't be edited here.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Help</Text>
        {FAQ.map((entry) => (
          <View key={entry.question} style={styles.faq}>
            <Text style={styles.faqQuestion}>{entry.question}</Text>
            <Text style={styles.faqAnswer}>{entry.answer}</Text>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>About</Text>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Version</Text>
          <Text style={styles.rowValue}>0.0.1 (MVP)</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Region</Text>
          <Text style={styles.rowValue}>Addis Ababa</Text>
        </View>
      </View>

      <Pressable style={styles.signOut} onPress={() => void handleSignOut()} accessibilityRole="button">
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.white,
  },
  content: {
    padding: 24,
    paddingBottom: 32,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 28,
    backgroundColor: theme.colors.white,
  },
  centeredText: {
    marginTop: 12,
    fontSize: 14,
    color: theme.colors.tealSecondary,
  },
  header: {
    alignItems: "center",
    backgroundColor: theme.colors.brandTeal,
    borderRadius: theme.radius.lg,
    paddingVertical: 24,
    paddingHorizontal: 16,
    marginBottom: 20,
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: theme.colors.rushAmber,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 24,
    fontWeight: "800",
    color: theme.colors.nearBlack,
  },
  name: {
    marginTop: 12,
    fontSize: 20,
    fontWeight: "800",
    color: theme.colors.white,
    textAlign: "center",
  },
  phone: {
    marginTop: 4,
    fontSize: 14,
    color: theme.colors.rushAmber,
  },
  card: {
    borderWidth: 1,
    borderColor: "#E7EEEE",
    borderRadius: theme.radius.md,
    padding: 16,
    marginBottom: 16,
    backgroundColor: "#F7FAFA",
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: theme.colors.brandTeal,
    marginBottom: 10,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E7EEEE",
  },
  rowLabel: {
    fontSize: 14,
    color: theme.colors.tealSecondary,
  },
  rowValue: {
    fontSize: 14,
    fontWeight: "600",
    color: theme.colors.bodyInk,
    flexShrink: 1,
    textAlign: "right",
  },
  rowReadOnly: {
    color: theme.colors.tealSecondary,
    fontWeight: "400",
  },
  editBox: {
    marginTop: 14,
  },
  input: {
    height: 48,
    borderWidth: 1.5,
    borderColor: theme.colors.tealSecondary,
    borderRadius: theme.radius.md,
    paddingHorizontal: 14,
    fontSize: 16,
    color: theme.colors.bodyInk,
    backgroundColor: theme.colors.white,
  },
  error: {
    marginTop: 8,
    color: "#B00020",
    fontSize: 13,
  },
  editActions: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  save: {
    minHeight: 44,
    paddingHorizontal: 24,
    justifyContent: "center",
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.rushAmber,
  },
  saveLabel: {
    fontSize: 15,
    fontWeight: "700",
    color: theme.colors.nearBlack,
  },
  cancel: {
    fontSize: 15,
    color: theme.colors.tealSecondary,
    textDecorationLine: "underline",
  },
  editButton: {
    marginTop: 14,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    borderColor: theme.colors.brandTeal,
  },
  editLabel: {
    fontSize: 15,
    fontWeight: "600",
    color: theme.colors.brandTeal,
  },
  hint: {
    marginTop: 12,
    fontSize: 12,
    color: theme.colors.tealSecondary,
  },
  faq: {
    marginBottom: 12,
  },
  faqQuestion: {
    fontSize: 14,
    fontWeight: "700",
    color: theme.colors.bodyInk,
  },
  faqAnswer: {
    marginTop: 4,
    fontSize: 14,
    color: theme.colors.tealSecondary,
    lineHeight: 20,
  },
  retry: {
    marginTop: 18,
    minHeight: 44,
    paddingHorizontal: 24,
    justifyContent: "center",
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.rushAmber,
  },
  retryLabel: {
    fontSize: 15,
    fontWeight: "700",
    color: theme.colors.nearBlack,
  },
  stateTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: theme.colors.bodyInk,
    textAlign: "center",
  },
  stateDetail: {
    marginTop: 8,
    fontSize: 14,
    color: theme.colors.tealSecondary,
    textAlign: "center",
  },
  signOut: {
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    borderColor: theme.colors.brandTeal,
  },
  signOutText: {
    fontSize: 16,
    fontWeight: "700",
    color: theme.colors.brandTeal,
  },
  disabled: {
    opacity: 0.5,
  },
});
