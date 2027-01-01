import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";

import {
  ApiError,
  advanceDelivery,
  uploadProofPhoto,
  getDelivery,
  getDeliveryEvents,
  isNetworkError,
  newIdempotencyKey,
  reportDeliveryIssue,
} from "../../src/api/client";
import type { Delivery, DeliveryEvent, DriverIssueInput, DriverIssueType, DriverPhase } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import { TULU_DIMTU_TEST_START } from "../../src/demo/demo-api";
import {
  eventLabel,
  jobView,
  mapsDestination,
  mapsDirUrl,
} from "../../src/jobs/job-view-model";
import { formatFee } from "../../src/jobs/offer-model";
import { DeliveryMap } from "../../src/maps/delivery-map";
import { theme } from "../../src/theme";

/**
 * §8.1 screens 6–12 — Active Job. One dominant action per phase, driven
 * entirely by jobView() (§8.3), with navigation handed off to Google Maps
 * (§8.0, never in-app) and the mandatory proof photo on confirm delivery
 * (MUST §5.1).
 *
 * Offline behaviour follows §21's classes: never-loaded + failure → blocking
 * retry; a failed pickup/delivery confirm keeps its key and queues as a
 * visible pending chip with backoff auto-retry; every other phase action
 * disables behind the reconnecting banner (§8.1.6). Nothing advances the
 * displayed status until the server ACKs (`setDelivery` only takes server
 * responses).
 */

const JOB_POLL_MS = 10_000;
const QUEUE_RETRY_MS = 5_000;
/** §21: confirms queue as visible pending — auto-retry with a flat backoff. */
const QUEUE_PHASES: DriverPhase[] = ["pickup", "deliver"];
const ISSUE_TYPES: Array<{ value: DriverIssueType; label: string }> = [
  { value: "CUSTOMER_UNREACHABLE", label: "Customer unreachable" },
  { value: "WRONG_ADDRESS", label: "Wrong address" },
  { value: "ITEM_DAMAGED", label: "Item damaged or not as described" },
  { value: "SUSPICIOUS_OR_PROHIBITED", label: "Suspicious or prohibited item" },
  { value: "CANNOT_COMPLETE", label: "Cannot complete delivery" },
  { value: "OTHER", label: "Other" },
];

interface QueuedIssue extends DriverIssueInput {
  idempotencyKey: string;
}

interface QueuedAction {
  phase: DriverPhase;
  photoUri?: string;
  fileName?: string;
  mimeType?: string;
  proofPhotoUrl?: string;
}

function friendlyActionError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return "This action doesn't match the delivery's current status.";
    if (error.status === 403) return "This delivery isn't assigned to you.";
    if (error.code === "RATE_LIMITED") return error.message;
    return error.message;
  }
  return "Something went wrong — please try again.";
}

export default function JobScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { accessToken, isDemo } = useAuth();
  const token = accessToken ?? "";

  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [events, setEvents] = useState<DeliveryEvent[]>([]);
  const [blockedError, setBlockedError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [queued, setQueued] = useState<QueuedAction | null>(null);
  const [issueFormOpen, setIssueFormOpen] = useState(false);
  const [issueType, setIssueType] = useState<DriverIssueType>("CUSTOMER_UNREACHABLE");
  const [issueDescription, setIssueDescription] = useState("");
  const [issueError, setIssueError] = useState<string | null>(null);
  const [queuedIssue, setQueuedIssue] = useState<QueuedIssue | null>(null);
  const [issueBusy, setIssueBusy] = useState(false);
  /** Kept across transport failures so a retried action replays (§18.0). */
  const keyRef = useRef<string | null>(null);
  const uploadKeyRef = useRef<string | null>(null);
  const issueKeyRef = useRef<string | null>(null);
  const pendingProof = useRef<QueuedAction | null>(null);
  /** §21 class 1 needs "nothing ever loaded" — a ref keeps refresh stable. */
  const loadedRef = useRef(false);

  const refresh = useCallback(
    async (silent = false): Promise<void> => {
      if (!id || !token) return;
      try {
        const [detail, timeline] = await Promise.all([
          getDelivery(id, { accessToken: token }),
          getDeliveryEvents(id, { accessToken: token }),
        ]);
        loadedRef.current = true;
        setDelivery(detail.data);
        setEvents(timeline.data);
        setBlockedError(null);
        setOffline(false);
      } catch (error) {
        if (isNetworkError(error)) setOffline(true);
        if (!loadedRef.current) {
          // Nothing ever loaded → blocking retry view, never a guess (§21).
          setBlockedError(
            isNetworkError(error)
              ? "You're offline — this delivery can't load until you reconnect."
              : friendlyActionError(error),
          );
        } else if (silent) {
          // Already-loaded + a refresh failure = stale banner (§21 class 1),
          // handled by the offline banner; no blocking view.
        }
      }
    },
    [id, token],
  );

  // Poll (§8 conventions): one combined tick so the timeline and status
  // never disagree; ticks pause while an action is in flight so a stale
  // response can't overwrite the transition we just rendered.
  useEffect(() => {
    if (!loadedRef.current && !blockedError) void refresh();
    let cancelled = false;
    const tick = () => {
      if (!cancelled && !actionBusy) void refresh(true);
    };
    const timer = setInterval(tick, JOB_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [refresh, actionBusy, blockedError]);

  const runPhase = useCallback(
    async (
      phase: DriverPhase,
      proofPhotoUrl?: string,
      proofFile?: QueuedAction,
    ): Promise<void> => {
      if (!id || !token) return;
      setActionBusy(true);
      setActionError(null);
      const key = keyRef.current ?? newIdempotencyKey();
      try {
        let uploadedProofUrl = proofPhotoUrl;
        const capturedProof = proofFile ?? (phase === "deliver" ? pendingProof.current ?? undefined : undefined);
        if (
          phase === "deliver" && capturedProof?.photoUri &&
          capturedProof.fileName && capturedProof.mimeType
        ) {
          const uploadKey = uploadKeyRef.current ?? newIdempotencyKey();
          uploadKeyRef.current = uploadKey;
          const uploaded = await uploadProofPhoto(id, {
            uri: capturedProof.photoUri,
            name: capturedProof.fileName,
            type: capturedProof.mimeType,
          }, { accessToken: token, idempotencyKey: uploadKey });
          uploadedProofUrl = uploaded.data.proofPhotoUrl;
        }
        const { data } = await advanceDelivery(id, phase, {
          accessToken: token,
          idempotencyKey: key,
          proofPhotoUrl: uploadedProofUrl,
        });
        keyRef.current = null;
        uploadKeyRef.current = null;
        pendingProof.current = null;
        setQueued(null);
        setDelivery(data); // server-owned status only (§10 single writer)
        setOffline(false);
        await refresh(true);
      } catch (error) {
        if (error instanceof ApiError && error.code === "IDEMPOTENCY_IN_PROGRESS") {
          keyRef.current = key;
          if (QUEUE_PHASES.includes(phase)) {
            setQueued((current) => current ?? pendingProof.current ?? { phase });
            setActionError("This action is still processing — we'll retry it shortly.");
          } else {
            setActionError("This action is still processing — retry when the current request finishes.");
          }
        } else if (isNetworkError(error)) {
          keyRef.current = key; // §21 class 2: same key on every replay
          setOffline(true);
          if (QUEUE_PHASES.includes(phase)) {
            // A proof upload may have succeeded before the connection dropped.
            // Persist the captured local file so retry replays its upload key.
            setQueued((current) => current ?? pendingProof.current ?? { phase });
          } else {
            setActionError("Reconnecting — this action is disabled until you're back online.");
          }
        } else {
          keyRef.current = null;
          uploadKeyRef.current = null;
          pendingProof.current = null;
          setQueued(null);
          setActionError(friendlyActionError(error));
          await refresh(true); // the server's state wins, always
        }
      } finally {
        setActionBusy(false);
      }
    },
    [id, token, refresh],
  );

  // §21 queued-with-backoff: re-send the pending confirm until the server
  // ACKs; the displayed status only advances in runPhase's success path.
  useEffect(() => {
    if (!queued) return;
    const timer = setInterval(() => {
      if (!actionBusy) void runPhase(queued.phase, queued.proofPhotoUrl, queued);
    }, QUEUE_RETRY_MS);
    return () => clearInterval(timer);
  }, [queued, actionBusy, runPhase]);

  const sendIssue = useCallback(async (report: QueuedIssue): Promise<void> => {
    if (!id || !token) return;
    setIssueBusy(true);
    setIssueError(null);
    try {
      await reportDeliveryIssue(id, report, {
        accessToken: token,
        idempotencyKey: report.idempotencyKey,
      });
      issueKeyRef.current = null;
      setQueuedIssue(null);
      setIssueFormOpen(false);
      setIssueDescription("");
      setOffline(false);
      await refresh(true); // server-owned PROBLEM overlay + event are authoritative
    } catch (error) {
      if (isNetworkError(error) || (error instanceof ApiError && error.code === "IDEMPOTENCY_IN_PROGRESS")) {
        issueKeyRef.current = report.idempotencyKey;
        setQueuedIssue(report);
        if (isNetworkError(error)) setOffline(true);
        setIssueError(
          isNetworkError(error)
            ? "Report pending — we'll retry automatically when the connection returns."
            : "Your report is still processing — we'll safely retry it shortly.",
        );
      } else {
        issueKeyRef.current = null;
        setQueuedIssue(null);
        setIssueError(friendlyActionError(error));
        await refresh(true);
      }
    } finally {
      setIssueBusy(false);
    }
  }, [id, token, refresh]);

  useEffect(() => {
    if (!queuedIssue) return;
    const timer = setInterval(() => {
      if (!issueBusy) void sendIssue(queuedIssue);
    }, QUEUE_RETRY_MS);
    return () => clearInterval(timer);
  }, [queuedIssue, issueBusy, sendIssue]);

  function submitIssue(): void {
    const description = issueDescription.trim();
    if (description.length < 3 || queuedIssue || issueBusy) return;
    const report: QueuedIssue = {
      type: issueType,
      description,
      idempotencyKey: issueKeyRef.current ?? newIdempotencyKey(),
    };
    issueKeyRef.current = report.idempotencyKey;
    void sendIssue(report);
  }

  async function captureAndDeliver(): Promise<void> {
    if (isDemo) {
      await runPhase("deliver", "demo://proof-photo");
      return;
    }
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setActionError(
        "Camera access is required to take the proof-of-delivery photo (MUST §5.1). Enable it in Settings.",
      );
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 0.4,
      base64: false,
      allowsEditing: true,
      aspect: [4, 3],
    });
    if (result.canceled || !result.assets?.[0]) return; // user backed out
    const asset = result.assets[0];
    if (!asset.uri) {
      setActionError("Could not read that photo — please take it again.");
      return;
    }
    const mimeType = asset.mimeType ?? "image/jpeg";
    const capturedProof: QueuedAction = {
      phase: "deliver",
      photoUri: asset.uri,
      fileName: asset.fileName ?? `proof-${id}.jpg`,
      mimeType,
    };
    pendingProof.current = capturedProof;
    uploadKeyRef.current = null;
    await runPhase("deliver", undefined, capturedProof);
  }

  async function primaryAction(): Promise<void> {
    if (!delivery || actionBusy || offline) return;
    const view = jobView(delivery);

    // §8.1.7/8.1.10: navigation is a handoff to the maps app, and the first
    // tap books the server event as well (en-route / in-transit).
    if (view.opensMaps) {
      const destination = mapsDestination(view.opensMaps, delivery);
      void Linking.openURL(mapsDirUrl(destination)).catch(() => undefined);
    }
    if (!view.phase) return;
    if (view.requiresProofPhoto) {
      await captureAndDeliver();
      return;
    }
    await runPhase(view.phase);
  }

  if (!delivery && blockedError) {
    // §21 class 1: nothing ever loaded → blocking retry view, never a guess.
    return (
      <View style={styles.blocked}>
        <Text style={styles.blockedTitle}>Couldn't load this delivery</Text>
        <Text style={styles.blockedBody}>{blockedError}</Text>
        <Pressable
          style={styles.cta}
          onPress={() => void refresh()}
          accessibilityRole="button"
          accessibilityLabel="Retry"
        >
          <Text style={styles.ctaLabel}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  if (!delivery) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.colors.rushAmber} />
      </View>
    );
  }

  const view = jobView(delivery);
  const actionable = view.kind === "navigate" || view.kind === "confirm";
  const disabled = actionBusy || offline;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
      {offline ? (
        <View style={styles.offlineBanner}>
          <Text style={styles.offlineText}>Reconnecting — check your connection.</Text>
        </View>
      ) : null}

      <View style={styles.headerCard}>
        <View style={styles.headerGlow} />
        <Text style={styles.code}>{delivery.code}</Text>
        <Text style={styles.title}>{view.title}</Text>
        <Text style={styles.headerSubline}>{view.focus === "dropoff" ? "Customer destination is ready" : "Pickup details are ready"}</Text>
        {view.kind === "locked" ? (
          <View style={styles.lockedBox}>
            <Text style={styles.lockedText}>{view.reason}</Text>
          </View>
        ) : null}
      </View>

        <DeliveryMap
          delivery={delivery}
          focus={view.focus}
          testStart={isDemo ? { point: TULU_DIMTU_TEST_START, label: "Tulu Dimtu Square" } : undefined}
        />

      {/* Endpoint cards — the phase's focus is visually first (§8.1.6). */}
      <View
        style={[styles.endpoint, view.focus === "pickup" && styles.endpointFocused]}
      >
        <Text style={styles.endpointKicker}>Pickup</Text>
        <Text style={styles.endpointAddress}>{delivery.pickup.address}</Text>
        <Text style={styles.endpointContact}>
          {delivery.pickup.contactName} · {delivery.pickup.contactPhone}
        </Text>
        {delivery.notes ? <Text style={styles.notes}>Note: {delivery.notes}</Text> : null}
        <Text style={styles.item}>Item: {delivery.itemDescription}</Text>
      </View>

      <View
        style={[styles.endpoint, view.focus === "dropoff" && styles.endpointFocused]}
      >
        <Text style={styles.endpointKicker}>Drop-off</Text>
        <Text style={styles.endpointAddress}>{delivery.dropoff.address}</Text>
        <Text style={styles.endpointContact}>
          {delivery.dropoff.contactName} · {delivery.dropoff.contactPhone}
        </Text>
        <Text style={styles.fee}>Delivery fee: {formatFee(delivery.finalPrice)}</Text>
      </View>

      {/* §8.1.6 status timeline — server events only. */}
      <View style={styles.timeline}>
        <Text style={styles.timelineHeading}>Activity</Text>
        {events.length === 0 ? (
          <Text style={styles.timelineEmpty}>No events yet.</Text>
        ) : (
          events.map((event) => (
            <View key={event.id} style={styles.timelineRow}>
              <Text style={styles.timelineLabel}>{eventLabel(event.type)}</Text>
              <Text style={styles.timelineTime}>
                {new Date(event.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </Text>
            </View>
          ))
        )}
      </View>

      {queued ? (
        <View style={styles.pendingChip}>
          <Text style={styles.pendingText}>
            Pending — will send when reconnected (status won't change until the server confirms)
          </Text>
        </View>
      ) : null}
      {actionError ? <Text style={styles.error}>{actionError}</Text> : null}

      {!delivery.problemFlag && !["COMPLETED", "CANCELLED", "FAILED"].includes(delivery.status) ? (
        <View style={styles.issueCard}>
          <Text style={styles.issueHeading}>Need help with this delivery?</Text>
          {issueFormOpen || queuedIssue ? (
            <>
              <Text style={styles.issueHint}>Choose what happened and describe the problem. Support will review your report.</Text>
              <View style={styles.issueTypes}>
                {ISSUE_TYPES.map((option) => (
                  <Pressable
                    key={option.value}
                    style={[styles.issueType, issueType === option.value && styles.issueTypeSelected]}
                    onPress={() => setIssueType(option.value)}
                    disabled={!!queuedIssue || issueBusy}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: issueType === option.value }}
                  >
                    <Text style={[styles.issueTypeLabel, issueType === option.value && styles.issueTypeLabelSelected]}>{option.label}</Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                style={styles.issueInput}
                value={issueDescription}
                onChangeText={setIssueDescription}
                placeholder="Describe the issue (at least 3 characters)"
                placeholderTextColor={theme.colors.tealSecondary}
                multiline
                maxLength={2000}
                editable={!queuedIssue && !issueBusy}
                accessibilityLabel="Describe the issue"
                textAlignVertical="top"
              />
              {issueError ? <Text style={styles.error}>{issueError}</Text> : null}
              {!queuedIssue ? (
                <Pressable
                  style={[styles.issueSubmit, (issueBusy || issueDescription.trim().length < 3) && styles.ctaDisabled]}
                  onPress={submitIssue}
                  disabled={issueBusy || issueDescription.trim().length < 3}
                  accessibilityRole="button"
                  accessibilityLabel="Send problem report"
                >
                  {issueBusy ? <ActivityIndicator color={theme.colors.white} /> : <Text style={styles.issueSubmitLabel}>Send to support</Text>}
                </Pressable>
              ) : null}
            </>
          ) : (
            <Pressable
              style={styles.issueOpenButton}
              onPress={() => { setIssueError(null); setIssueFormOpen(true); }}
              accessibilityRole="button"
              accessibilityLabel="Report a problem"
            >
              <Text style={styles.issueOpenLabel}>Report a problem</Text>
            </Pressable>
          )}
        </View>
      ) : null}

      {actionable ? (
        <Pressable
          style={[styles.cta, disabled && styles.ctaDisabled]}
          onPress={() => void primaryAction()}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={view.label}
        >
          {actionBusy ? (
            <ActivityIndicator color={theme.colors.nearBlack} />
          ) : (
            <Text style={styles.ctaLabel}>
              {view.requiresProofPhoto ? `${view.label} (photo)` : view.label}
            </Text>
          )}
        </Pressable>
      ) : null}

      {view.kind === "done" || view.kind === "ended" ? (
        <Pressable
          style={styles.cta}
          onPress={() => router.replace("/home")}
          accessibilityRole="button"
        >
          <Text style={styles.ctaLabel}>{view.label}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.driverBackground },
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.white,
  },
  blocked: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: theme.colors.white,
  },
  blockedTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: theme.colors.bodyInk,
  },
  blockedBody: {
    marginTop: 10,
    fontSize: 15,
    lineHeight: 22,
    color: theme.colors.tealSecondary,
    textAlign: "center",
  },
  body: {
    padding: 20,
    paddingTop: 24,
    paddingBottom: 48,
    gap: 14,
  },
  offlineBanner: {
    backgroundColor: theme.colors.rushAmber,
    borderRadius: theme.radius.sm,
    padding: 12,
  },
  offlineText: {
    color: theme.colors.nearBlack,
    fontSize: 14,
    fontWeight: "600",
    textAlign: "center",
  },
  headerCard: {
    overflow: "hidden",
    backgroundColor: theme.colors.driverForest,
    borderRadius: theme.radius.xl,
    padding: 22,
    shadowColor: theme.colors.bodyInk,
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  headerGlow: {
    position: "absolute",
    width: 160,
    height: 160,
    borderRadius: 80,
    backgroundColor: "rgba(242,183,5,0.16)",
    right: -54,
    top: -74,
  },
  code: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 1,
    color: theme.colors.rushAmber,
  },
  title: {
    marginTop: 6,
    fontSize: 22,
    fontWeight: "800",
    color: theme.colors.white,
  },
  headerSubline: {
    marginTop: 7,
    color: "rgba(255,255,255,0.72)",
    fontSize: 14,
    lineHeight: 20,
  },
  lockedBox: {
    marginTop: 12,
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.sm,
    padding: 12,
  },
  lockedText: {
    fontSize: 14,
    lineHeight: 20,
    color: theme.colors.bodyInk,
  },
  endpoint: {
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    borderRadius: theme.radius.lg,
    padding: 18,
    backgroundColor: theme.colors.driverSurface,
    shadowColor: theme.colors.bodyInk,
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  endpointFocused: {
    borderColor: theme.colors.rushAmber,
    borderWidth: 2,
    backgroundColor: "#202F40",
  },
  endpointKicker: {
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1,
    textTransform: "uppercase",
    color: theme.colors.driverMuted,
  },
  endpointAddress: {
    marginTop: 6,
    fontSize: 17,
    fontWeight: "700",
    color: theme.colors.driverText,
  },
  endpointContact: {
    marginTop: 4,
    fontSize: 15,
    color: theme.colors.driverMuted,
  },
  notes: {
    marginTop: 8,
    fontSize: 14,
    fontStyle: "italic",
    color: theme.colors.driverMuted,
  },
  item: {
    marginTop: 8,
    fontSize: 15,
    color: theme.colors.driverText,
  },
  fee: {
    marginTop: 8,
    fontSize: 16,
    fontWeight: "800",
    color: theme.colors.driverCyan,
  },
  timeline: {
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    borderRadius: theme.radius.lg,
    padding: 16,
    backgroundColor: theme.colors.driverSurface,
  },
  timelineHeading: {
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1,
    textTransform: "uppercase",
    color: theme.colors.driverMuted,
    marginBottom: 8,
  },
  timelineEmpty: {
    fontSize: 14,
    color: theme.colors.driverMuted,
  },
  timelineRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: "#E4EEF0",
  },
  timelineLabel: {
    fontSize: 15,
    color: theme.colors.driverText,
  },
  timelineTime: {
    fontSize: 13,
    color: theme.colors.driverMuted,
  },
  issueCard: {
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 10,
    backgroundColor: theme.colors.driverSurface,
  },
  issueHeading: {
    fontSize: 16,
    fontWeight: "800",
    color: theme.colors.driverText,
  },
  issueHint: {
    fontSize: 13,
    lineHeight: 19,
    color: theme.colors.driverMuted,
  },
  issueOpenButton: {
    minHeight: 48,
    borderWidth: 1.5,
    borderColor: theme.colors.driverCyan,
    borderRadius: theme.radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  issueOpenLabel: {
    color: theme.colors.driverCyan,
    fontSize: 15,
    fontWeight: "700",
  },
  issueTypes: {
    gap: 6,
  },
  issueType: {
    minHeight: 44,
    paddingHorizontal: 12,
    justifyContent: "center",
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
  },
  issueTypeSelected: {
    backgroundColor: theme.colors.brandTeal,
    borderColor: theme.colors.brandTeal,
  },
  issueTypeLabel: {
    color: theme.colors.driverText,
    fontSize: 14,
  },
  issueTypeLabelSelected: {
    color: theme.colors.white,
    fontWeight: "700",
  },
  issueInput: {
    minHeight: 96,
    borderWidth: 1,
    borderColor: "#C9DBDF",
    borderRadius: theme.radius.sm,
    padding: 12,
    color: theme.colors.bodyInk,
    fontSize: 15,
  },
  issueSubmit: {
    minHeight: 48,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.driverCyan,
    alignItems: "center",
    justifyContent: "center",
  },
  issueSubmitLabel: {
    color: theme.colors.nearBlack,
    fontSize: 15,
    fontWeight: "800",
  },
  pendingChip: {
    backgroundColor: theme.colors.rushAmber,
    borderRadius: theme.radius.sm,
    padding: 12,
  },
  pendingText: {
    fontSize: 13,
    fontWeight: "600",
    color: theme.colors.nearBlack,
    textAlign: "center",
  },
  error: {
    color: "#B00020",
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
  cta: {
    height: 56,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.rushAmber,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaDisabled: {
    opacity: 0.5,
  },
  ctaLabel: {
    fontSize: 18,
    fontWeight: "800",
    color: theme.colors.nearBlack,
  },
});
