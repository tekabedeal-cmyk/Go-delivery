import * as DocumentPicker from "expo-document-picker";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import {
  ApiError,
  getDriverApplication,
  listDriverApplicationZones,
  newIdempotencyKey,
  submitDriverApplication,
  uploadDriverDocument,
} from "../../src/api/client";
import type { DriverApplication, DriverZone, LocalUploadFile } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import { theme } from "../../src/theme";

type DocumentKind = "id_card" | "drivers_license" | "vehicle_registration";
const REQUIRED_DOCUMENTS: Array<{ kind: DocumentKind; label: string }> = [
  { kind: "id_card", label: "Identity card" },
  { kind: "drivers_license", label: "Driver's license" },
  { kind: "vehicle_registration", label: "Vehicle registration" },
];
type SelectedDocument = { file: LocalUploadFile; uploaded: boolean; busy: boolean };
type ApplicationForm = { name: string; city: string; vehicleType: "bike" | "motorcycle" | "scooter"; vehiclePlate: string; preferredZoneId: string; consent: boolean };

const EMPTY_FORM: ApplicationForm = { name: "", city: "", vehicleType: "motorcycle", vehiclePlate: "", preferredZoneId: "", consent: false };

function asUploadFile(asset: DocumentPicker.DocumentPickerAsset, kind: DocumentKind): LocalUploadFile {
  const extensionType: Record<string, string> = {
    pdf: "application/pdf",
    png: "image/png",
    webp: "image/webp",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
  };
  const extension = asset.name.split(".").at(-1)?.toLowerCase() ?? "";
  return {
    uri: asset.uri,
    name: asset.name || `${kind}.${extension || "jpg"}`,
    type: asset.mimeType ?? extensionType[extension] ?? "image/jpeg",
  };
}

export default function DriverApplicationScreen() {
  const router = useRouter();
  const { accessToken, profile, loadProfile } = useAuth();
  const token = accessToken ?? "";
  const [form, setForm] = useState(EMPTY_FORM);
  const [zones, setZones] = useState<DriverZone[]>([]);
  const [documents, setDocuments] = useState<Partial<Record<DocumentKind, SelectedDocument>>>({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [application, setApplication] = useState<DriverApplication | null>(null);
  const [submitKey, setSubmitKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      listDriverApplicationZones({ accessToken: token }),
      getDriverApplication({ accessToken: token }),
    ]).then(([zoneResult, applicationResult]) => {
      if (!active) return;
      setZones(zoneResult.data);
      const saved = applicationResult.data.application;
      if (saved) {
        setForm({
          name: saved.name,
          city: saved.city,
          vehicleType: saved.vehicleType,
          vehiclePlate: saved.vehiclePlate,
          preferredZoneId: saved.preferredZoneId ?? "",
          consent: false,
        });
        setApplication(saved);
      }
      const uploaded = new Set(applicationResult.data.documents.map((document) => document.kind));
      setDocuments(Object.fromEntries(REQUIRED_DOCUMENTS
        .filter(({ kind }) => uploaded.has(kind))
        .map(({ kind }) => [kind, { file: { uri: "", name: "", type: "" }, uploaded: true, busy: false }])));
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not load application details.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [token]);

  async function chooseDocument(kind: DocumentKind): Promise<void> {
    setError(null);
    const picked = await DocumentPicker.getDocumentAsync({
      type: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    const selected = asUploadFile(asset, kind);
    if (asset.size !== undefined && asset.size > 5 * 1024 * 1024) {
      setError("Each document must be no larger than 5 MB.");
      return;
    }
    setDocuments((current) => ({ ...current, [kind]: { file: selected, uploaded: false, busy: true } }));
    try {
      await uploadDriverDocument(kind, selected, { accessToken: token, idempotencyKey: newIdempotencyKey() });
      setDocuments((current) => ({ ...current, [kind]: { file: selected, uploaded: true, busy: false } }));
    } catch (cause) {
      setDocuments((current) => ({ ...current, [kind]: { file: selected, uploaded: false, busy: false } }));
      setError(cause instanceof ApiError ? cause.message : "Document upload failed. Tap that document to retry.");
    }
  }

  const valid = form.name.trim().length >= 2 && form.city.trim().length >= 2 &&
    form.vehiclePlate.trim().length >= 2 && zones.length > 0 && !!form.preferredZoneId &&
    REQUIRED_DOCUMENTS.every(({ kind }) => documents[kind]?.uploaded) &&
    form.consent && !busy && !loading;

  async function submit(): Promise<void> {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const key = submitKey ?? newIdempotencyKey();
    setSubmitKey(key);
    try {
      const { data } = await submitDriverApplication({ ...form, name: form.name.trim(), city: form.city.trim(), vehiclePlate: form.vehiclePlate.trim(), consent: true }, {
        accessToken: token,
        idempotencyKey: key,
      });
      setApplication(data);
      setSubmitKey(null);
      await loadProfile();
      router.replace("/");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status < 500 && cause.code !== "IDEMPOTENCY_IN_PROGRESS") {
        setSubmitKey(null);
      }
      setError(cause instanceof Error ? cause.message : "Application could not be submitted. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (profile?.driverStatus && profile.driverStatus !== "PENDING") {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Application already submitted</Text>
        <Text style={styles.body}>This driver account is {profile.driverStatus.toLowerCase()}. Contact Go Foodie operations if you need help with your application.</Text>
        <Pressable style={styles.secondary} onPress={() => router.replace("/")} accessibilityRole="button">
          <Text style={styles.secondaryText}>Continue</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>DRIVER REGISTRATION</Text>
      <Text style={styles.title}>Apply to drive with Go Foodie</Text>
      <Text style={styles.body}>Complete your profile and upload the required documents. Your application will be reviewed before you can receive deliveries.</Text>
      {loading ? <ActivityIndicator color={theme.colors.brandTeal} /> : null}

      <Text style={styles.label}>Full name</Text>
      <TextInput style={styles.input} value={form.name} onChangeText={(name) => setForm((current) => ({ ...current, name }))} autoCapitalize="words" accessibilityLabel="Full name" />
      <Text style={styles.label}>City</Text>
      <TextInput style={styles.input} value={form.city} onChangeText={(city) => setForm((current) => ({ ...current, city }))} autoCapitalize="words" accessibilityLabel="City" />
      <Text style={styles.label}>Vehicle type</Text>
      <View style={styles.choices}>
        {(["bike", "motorcycle", "scooter"] as const).map((vehicleType) => (
          <Pressable key={vehicleType} style={[styles.choice, form.vehicleType === vehicleType && styles.choiceSelected]} onPress={() => setForm((current) => ({ ...current, vehicleType }))} accessibilityRole="button" accessibilityState={{ selected: form.vehicleType === vehicleType }}>
            <Text style={[styles.choiceText, form.vehicleType === vehicleType && styles.choiceTextSelected]}>{vehicleType}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.label}>Vehicle plate</Text>
      <TextInput style={styles.input} value={form.vehiclePlate} onChangeText={(vehiclePlate) => setForm((current) => ({ ...current, vehiclePlate }))} autoCapitalize="characters" accessibilityLabel="Vehicle plate" />
      <Text style={styles.label}>Preferred service area</Text>
      {zones.length === 0 ? <Text style={styles.note}>There are no active service areas available yet. You can complete your application later.</Text> : null}
      <View style={styles.choices}>
        {zones.map((zone) => (
          <Pressable key={zone.id} style={[styles.choice, form.preferredZoneId === zone.id && styles.choiceSelected]} onPress={() => setForm((current) => ({ ...current, preferredZoneId: zone.id }))} accessibilityRole="button" accessibilityState={{ selected: form.preferredZoneId === zone.id }}>
            <Text style={[styles.choiceText, form.preferredZoneId === zone.id && styles.choiceTextSelected]}>{zone.name}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.sectionTitle}>Required documents</Text>
      <Text style={styles.note}>Choose a clear JPEG, PNG, WebP, or PDF for each item (maximum 5 MB). Files are private and visible only to you and authorized operations staff.</Text>
      {REQUIRED_DOCUMENTS.map(({ kind, label }) => {
        const selected = documents[kind];
        return (
          <Pressable key={kind} style={styles.document} onPress={() => void chooseDocument(kind)} disabled={selected?.busy || busy} accessibilityRole="button" accessibilityLabel={`Upload ${label}`}>
            <View style={styles.documentCopy}>
              <Text style={styles.documentTitle}>{label}</Text>
              <Text style={styles.note}>{selected?.busy ? "Uploading…" : selected?.uploaded ? "Uploaded securely · tap to replace" : selected?.file.name ? "Upload failed · tap to retry" : "Required · choose photo or PDF"}</Text>
            </View>
            {selected?.busy ? <ActivityIndicator color={theme.colors.brandTeal} /> : <Text style={styles.documentAction}>{selected?.uploaded ? "✓" : "Upload"}</Text>}
          </Pressable>
        );
      })}

      <Pressable
        style={styles.consentRow}
        onPress={() => setForm((current) => ({ ...current, consent: !current.consent }))}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: form.consent }}
        accessibilityLabel="I confirm that the information and documents are accurate and agree to the driver application review"
      >
        <View style={[styles.checkbox, form.consent && styles.checkboxChecked]}>
          {form.consent ? <Text style={styles.checkboxMark}>✓</Text> : null}
        </View>
        <Text style={styles.consentText}>I confirm my information is accurate and agree to the driver application review.</Text>
      </Pressable>
      <Pressable style={[styles.consent, !valid && styles.disabled]} onPress={() => void submit()} disabled={!valid} accessibilityRole="button" accessibilityLabel="Submit driver application">
        {busy ? <ActivityIndicator color={theme.colors.nearBlack} /> : <Text style={styles.ctaText}>Submit application</Text>}
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {application ? <Text style={styles.note}>Current application status: {application.status} · Documents: {application.docsStatus}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.driverBackground },
  container: { flexGrow: 1, padding: 24, paddingTop: 32, paddingBottom: 48, backgroundColor: theme.colors.driverBackground },
  eyebrow: { color: theme.colors.driverCyan, fontWeight: "800", letterSpacing: 1.2, fontSize: 12 },
  title: { marginTop: 8, fontSize: 27, fontWeight: "800", color: theme.colors.driverText },
  body: { marginTop: 10, marginBottom: 22, fontSize: 15, lineHeight: 22, color: theme.colors.driverMuted },
  label: { marginTop: 14, marginBottom: 7, fontSize: 14, fontWeight: "700", color: theme.colors.driverText },
  input: { minHeight: 50, borderWidth: 1.5, borderColor: theme.colors.driverLine, borderRadius: theme.radius.md, paddingHorizontal: 12, fontSize: 16, color: theme.colors.driverText, backgroundColor: theme.colors.driverSurface },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { minHeight: 44, justifyContent: "center", borderWidth: 1, borderColor: theme.colors.driverLine, borderRadius: theme.radius.md, paddingHorizontal: 14, backgroundColor: theme.colors.driverSurface },
  choiceSelected: { borderColor: theme.colors.driverForest, backgroundColor: theme.colors.driverForest },
  choiceText: { color: theme.colors.driverText, fontSize: 14, fontWeight: "600", textTransform: "capitalize" },
  choiceTextSelected: { color: theme.colors.white },
  sectionTitle: { marginTop: 24, fontSize: 18, fontWeight: "800", color: theme.colors.driverText },
  note: { marginTop: 8, fontSize: 13, lineHeight: 18, color: theme.colors.driverMuted },
  document: { minHeight: 68, marginTop: 10, padding: 12, borderWidth: 1, borderColor: theme.colors.tealSecondary, borderRadius: theme.radius.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  documentCopy: { flex: 1 },
  documentTitle: { fontSize: 15, fontWeight: "700", color: theme.colors.driverText },
  documentAction: { color: theme.colors.driverCyan, fontWeight: "800", fontSize: 14 },
  consentRow: { minHeight: 48, marginTop: 22, flexDirection: "row", alignItems: "center", gap: 10 },
  checkbox: { width: 24, height: 24, borderWidth: 1.5, borderColor: theme.colors.tealSecondary, borderRadius: 4, alignItems: "center", justifyContent: "center" },
  checkboxChecked: { borderColor: theme.colors.brandTeal, backgroundColor: theme.colors.brandTeal },
  checkboxMark: { color: theme.colors.white, fontWeight: "800" },
  consentText: { flex: 1, fontSize: 14, lineHeight: 20, color: theme.colors.driverText },
  consent: { minHeight: 52, marginTop: 16, borderRadius: theme.radius.md, backgroundColor: theme.colors.rushAmber, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  disabled: { opacity: 0.5 },
  ctaText: { fontSize: 16, fontWeight: "800", color: theme.colors.nearBlack, textAlign: "center" },
  error: { marginTop: 14, color: "#B00020", fontSize: 14, lineHeight: 20 },
  secondary: { marginTop: 24, minHeight: 48, borderWidth: 1, borderColor: theme.colors.driverCyan, borderRadius: theme.radius.md, justifyContent: "center", alignItems: "center" },
  secondaryText: { color: theme.colors.driverCyan, fontWeight: "700" },
});
