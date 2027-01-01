import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { getDriverApplication, getMe, listDriverApplicationZones, updateMe } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import { theme } from "../../src/theme";

/**
 * §8.1.16 Driver Profile / Settings: identity, vehicle, document status,
 * zones served, language rows (Amharic/Afaan Oromo placeholders per spec),
 * and logout. Name is editable (PATCH /me server-validated); the phone is
 * read-only — phone changes are an admin-assisted flow (§15.3). Logout works
 * offline: it clears the local session only, and the §10 server state (job
 * locks, availability) keeps its server value until the driver returns.
 */

const DOCS_LABEL: Record<string, string> = {
  PENDING: "Documents pending review",
  APPROVED: "Documents verified",
  REJECTED: "Documents rejected — contact support",
};

export default function ProfileScreen() {
  const router = useRouter();
  const { accessToken, profile, signOut } = useAuth();
  const token = accessToken ?? "";

  const [name, setName] = useState(profile?.name ?? "");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [vehicle, setVehicle] = useState("");
  const [zoneName, setZoneName] = useState<string | null>(null);
  const [docsStatus, setDocsStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [me, app] = await Promise.all([
        getMe({ accessToken: token }),
        getDriverApplication({ accessToken: token }),
      ]);
      setName(me.data.name ?? "");
      setDocsStatus(me.data.docsStatus);
      const application = app.data.application;
      if (application) {
        setVehicle(
          `${application.vehicleType.replace(/_/g, " ")} · ${application.vehiclePlate} · ${application.city ?? ""}`.trim(),
        );
        const zones = await listDriverApplicationZones({ accessToken: token });
        setZoneName(
          zones.data.find((z) => z.id === application.preferredZoneId)?.name ?? null,
        );
      }
      setError(null);
    } catch {
      setError("Couldn't load your profile. Pull down to retry.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveName(): Promise<void> {
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setSaveMsg("Name must be at least 2 characters.");
      return;
    }
    setSaving(true);
    setSaveMsg(null);
    try {
      await updateMe({ name: trimmed }, { accessToken: token });
      setSaveMsg("Saved.");
    } catch {
      setSaveMsg("Couldn't save — try again when connected.");
    } finally {
      setSaving(false);
    }
  }

  async function signOutNow(): Promise<void> {
    await signOut();
    router.replace("/login");
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
      {loading ? <ActivityIndicator size="large" color={theme.colors.brandTeal} /> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable onPress={() => void load()} accessibilityRole="button">
        <Text style={styles.refresh}>Refresh from server</Text>
      </Pressable>

      <View style={styles.card}>
        <Text style={styles.heading}>Identity</Text>
        <Text style={styles.tag}>Name</Text>
        <TextInput
          accessibilityLabel="Name"
          value={name}
          onChangeText={setName}
          style={styles.input}
        />
        <Pressable
          onPress={() => void saveName()}
          disabled={saving}
          style={[styles.saveBtn, saving && styles.busy]}
          accessibilityRole="button"
        >
          <Text style={styles.saveLabel}>Save name</Text>
        </Pressable>
        {saveMsg ? <Text style={styles.msg}>{saveMsg}</Text> : null}
        <Text style={styles.tag}>Phone (read-only)</Text>
        <Text style={styles.value}>{profile?.phone ?? "—"}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Vehicle</Text>
        <Text style={styles.value}>{vehicle || "Not submitted yet"}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Documents</Text>
        <Text style={styles.value}>{DOCS_LABEL[docsStatus ?? "PENDING"]}</Text>
        <Text style={styles.note}>Vehicle changes may require re-verification.</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Zones served</Text>
        <Text style={styles.value}>{zoneName ?? "Preferred zone not set"}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Language</Text>
        <Text style={styles.value}>English ✓</Text>
        <Text style={styles.note}>Amharic · Afaan Oromo — coming soon</Text>
      </View>

      <Pressable style={styles.signOut} onPress={() => void signOutNow()} accessibilityRole="button">
        <Text style={styles.signOutLabel}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.driverBackground },
  body: { padding: 16, gap: 12, paddingBottom: 32 },
  card: {
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 6,
    backgroundColor: theme.colors.driverSurface,
  },
  heading: { fontSize: 15, fontWeight: "800", color: theme.colors.driverText },
  tag: { fontSize: 12, fontWeight: "700", color: theme.colors.driverMuted, marginTop: 4 },
  value: { fontSize: 15, color: theme.colors.driverText },
  note: { fontSize: 12, color: theme.colors.driverMuted },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    borderRadius: theme.radius.sm,
    padding: 10,
    color: theme.colors.driverText,
    fontSize: 15,
  },
  saveBtn: {
    minHeight: 44,
    borderRadius: theme.radius.sm,
    borderWidth: 1.5,
    borderColor: theme.colors.driverCyan,
    alignItems: "center",
    justifyContent: "center",
  },
  saveLabel: { color: theme.colors.driverCyan, fontWeight: "700", fontSize: 14 },
  busy: { opacity: 0.5 },
  msg: { fontSize: 13, color: theme.colors.driverOnline },
  signOut: {
    minHeight: 48,
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    borderColor: "#B00020",
    alignItems: "center",
    justifyContent: "center",
  },
  signOutLabel: { color: "#B00020", fontWeight: "700", fontSize: 15 },
  refresh: { color: theme.colors.driverCyan, fontWeight: "700", textAlign: "center" },
  error: { color: "#B00020", fontSize: 14, textAlign: "center" },
});
