import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import {
  ApiError,
  cancelDelivery,
  confirmReceipt,
  getDelivery,
  getDeliveryEvents,
  newIdempotencyKey,
  type Delivery,
  type DeliveryEvent,
} from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import {
  buildTrackingViewModel,
  nextPollDelay,
  shouldContinuePolling,
} from "../../src/tracking/tracking-view-model";
import { theme } from "../../src/theme";

/**
 * §7 screen 12 + §21 live tracking: polls delivery + events, presents server
 * status through the view-model (offline banner vs blocking retry, B12 problem
 * overlay), and offers only the actions the CAN/CANNOT table allows — cancel
 * (pre-pickup) and confirm receipt (at DELIVERED), both idempotent.
 */
export default function TrackingScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { accessToken } = useAuth();

  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [events, setEvents] = useState<DeliveryEvent[]>([]);
  const [lastFetchError, setLastFetchError] = useState<unknown>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const turnRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One idempotency key per delivery-session per action (§18.0): key survives
  // network retries of the *same* logical attempt.
  const cancelKeyRef = useRef(newIdempotencyKey());
  const confirmKeyRef = useRef(newIdempotencyKey());

  const vm = buildTrackingViewModel({
    delivery,
    events,
    lastFetchError,
    hasLoaded,
    lastUpdated,
  });

  const poll = useCallback(async () => {
    if (!id || !accessToken) return;
    try {
      const res = await getDelivery(id, { accessToken });
      const ev = await getDeliveryEvents(id, { accessToken }).catch(() => ({ data: [] }));
      setDelivery(res.data);
      setEvents(ev.data);
      setLastFetchError(null);
      setHasLoaded(true);
      setLastUpdated(new Date().toISOString());
      turnRef.current = 0;
      timerRef.current = setTimeout(
        () => void poll(),
        shouldContinuePolling(res.data, 0) ? 10_000 : Number.MAX_SAFE_INTEGER,
      );
    } catch (err) {
      setLastFetchError(err);
      const wait = nextPollDelay(turnRef.current);
      turnRef.current += 1;
      timerRef.current = setTimeout(
        () => void poll(),
        shouldContinuePolling(delivery, turnRef.current) ? wait : Number.MAX_SAFE_INTEGER,
      );
    }
  }, [id, accessToken, delivery]);

  useEffect(() => {
    void poll();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, accessToken]);

  async function retry() {
    turnRef.current = 0;
    if (timerRef.current) clearTimeout(timerRef.current);
    await poll();
  }

  async function submitCancel() {
    if (!id || !accessToken || !cancelReason.trim() || actionPending) return;
    setActionPending(true);
    try {
      const res = await cancelDelivery(id, cancelReason.trim(), {
        accessToken,
        idempotencyKey: cancelKeyRef.current,
      });
      setDelivery(res.data);
      setCancelOpen(false);
      setCancelReason("");
      // Fresh key only after the server accepted this attempt.
      cancelKeyRef.current = newIdempotencyKey();
    } catch (err) {
      if (err instanceof ApiError) {
        Alert.alert("Couldn't cancel", err.message);
      } else {
        // §21 class 2: transport failure — retry reuses the same key (safe).
        Alert.alert("You're offline", "Your cancel wasn't sent. It stays queued with the same key — retry when connected.");
      }
    } finally {
      setActionPending(false);
    }
  }

  async function submitConfirm() {
    if (!id || !accessToken || actionPending) return;
    setActionPending(true);
    try {
      const res = await confirmReceipt(id, {
        accessToken,
        idempotencyKey: confirmKeyRef.current,
      });
      setDelivery(res.data);
      confirmKeyRef.current = newIdempotencyKey();
      Alert.alert("Receipt confirmed", "Thanks — the delivery is complete.");
    } catch (err) {
      if (err instanceof ApiError) {
        Alert.alert("Couldn't confirm", err.message);
      } else {
        Alert.alert("You're offline", "Confirmation wasn't sent — tap confirm again when connected; it won't double-submit.");
      }
    } finally {
      setActionPending(false);
    }
  }

  if (vm.blocked) {
    return (
      <View style={styles.blocked}>
        <Text style={styles.blockedTitle}>Can't load this delivery</Text>
        <Text style={styles.blockedBody}>
          {vm.banner ?? "Check your connection and try again."}
        </Text>
        {/* §21 class 1: blocking error with retry, not a stale banner */}
        <Pressable style={styles.cta} onPress={() => void retry()} accessibilityRole="button">
          <Text style={styles.ctaLabel}>Retry</Text>
        </Pressable>
        <Pressable onPress={() => router.back()} accessibilityRole="button">
          <Text style={styles.link}>Go back</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.statusCard}>
          <View style={styles.statusRow}>
            <Text style={styles.status}>{vm.label}</Text>
            {vm.problem ? (
              <View style={styles.problemBadge}>
                <Text style={styles.problemLabel}>{vm.problemLabel}</Text>
              </View>
            ) : null}
          </View>
          {delivery ? <Text style={styles.code}>#{delivery.code}</Text> : null}
          {vm.banner ? <Text style={styles.banner}>{vm.banner}</Text> : null}
          {vm.lastUpdated ? (
            <Text style={styles.updated}>Updated {new Date(vm.lastUpdated).toLocaleTimeString()}</Text>
          ) : null}
        </View>

        {!delivery ? (
          <ActivityIndicator color={theme.colors.brandTeal} style={{ marginTop: 24 }} />
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Route</Text>
              <Text style={styles.cardLine}>From: {delivery.pickup.address}</Text>
              <Text style={styles.cardLine}>To: {delivery.dropoff.address}</Text>
              <Text style={styles.cardLine}>{delivery.itemDescription}</Text>
              <Text style={styles.cardTotal}>
                {(delivery.finalPrice / 100).toFixed(2)} ETB
              </Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Timeline</Text>
              {events.length ? (
                events.map((e) => (
                  <View key={e.id} style={styles.eventRow}>
                    <Text style={styles.eventTime}>
                      {new Date(e.createdAt).toLocaleTimeString()}
                    </Text>
                    <Text style={styles.eventText}>{e.type}</Text>
                  </View>
                ))
              ) : (
                <Text style={styles.cardLine}>No updates yet.</Text>
              )}
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {vm.canCancel ? (
          <Pressable
            style={styles.secondary}
            onPress={() => setCancelOpen(true)}
            disabled={actionPending}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryLabel}>Cancel delivery</Text>
          </Pressable>
        ) : null}
        {vm.canConfirmReceipt ? (
          <Pressable
            style={[styles.cta, actionPending && styles.disabled]}
            onPress={() => void submitConfirm()}
            disabled={actionPending}
            accessibilityRole="button"
            accessibilityLabel="Confirm receipt"
          >
            <Text style={styles.ctaLabel}>Confirm receipt</Text>
          </Pressable>
        ) : null}
      </View>

      <Modal visible={cancelOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Why are you cancelling?</Text>
            <Pressable
              style={[styles.reason, cancelReason === "Ordered by mistake" && styles.reasonSelected]}
              onPress={() => setCancelReason("Ordered by mistake")}
            >
              <Text style={styles.reasonLabel}>Ordered by mistake</Text>
            </Pressable>
            <Pressable
              style={[styles.reason, cancelReason === "Too expensive" && styles.reasonSelected]}
              onPress={() => setCancelReason("Too expensive")}
            >
              <Text style={styles.reasonLabel}>Too expensive</Text>
            </Pressable>
            <Pressable
              style={[styles.reason, cancelReason === "Wrong address" && styles.reasonSelected]}
              onPress={() => setCancelReason("Wrong address")}
            >
              <Text style={styles.reasonLabel}>Wrong address</Text>
            </Pressable>
            <Pressable
              style={[styles.cta, (!cancelReason || actionPending) && styles.disabled]}
              onPress={() => void submitCancel()}
              disabled={!cancelReason || actionPending}
              accessibilityRole="button"
            >
              <Text style={styles.ctaLabel}>
                {actionPending ? "Cancelling…" : "Cancel delivery"}
              </Text>
            </Pressable>
            <Pressable onPress={() => setCancelOpen(false)} accessibilityRole="button">
              <Text style={styles.link}>Keep delivery</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.white },
  content: { padding: 20, paddingBottom: 32 },
  statusCard: {
    backgroundColor: theme.colors.brandTeal,
    borderRadius: theme.radius.md,
    padding: 20,
  },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  status: { fontSize: 24, fontWeight: "800", color: theme.colors.white },
  problemBadge: {
    backgroundColor: "#B00020",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  problemLabel: { color: theme.colors.white, fontSize: 12, fontWeight: "700" },
  code: { color: theme.colors.rushAmber, marginTop: 6, fontWeight: "600" },
  banner: { color: theme.colors.white, marginTop: 10, fontSize: 13, opacity: 0.9 },
  updated: { color: theme.colors.white, marginTop: 6, fontSize: 12, opacity: 0.7 },
  card: {
    backgroundColor: "#F7FAFA",
    borderRadius: theme.radius.md,
    padding: 16,
    marginTop: 16,
  },
  cardTitle: { fontSize: 15, fontWeight: "700", color: theme.colors.brandTeal, marginBottom: 8 },
  cardLine: { fontSize: 15, color: theme.colors.bodyInk, marginBottom: 4 },
  cardTotal: { fontSize: 20, fontWeight: "800", color: theme.colors.bodyInk, marginTop: 6 },
  eventRow: { flexDirection: "row", gap: 12, marginBottom: 6 },
  eventTime: { color: theme.colors.tealSecondary, fontSize: 13, width: 76 },
  eventText: { color: theme.colors.bodyInk, fontSize: 14 },
  footer: {
    flexDirection: "row",
    gap: 12,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: "#E7EEEE",
  },
  cta: {
    flex: 1,
    height: 52,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.rushAmber,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaLabel: { fontSize: 17, fontWeight: "700", color: theme.colors.nearBlack },
  secondary: {
    flex: 1,
    height: 52,
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    borderColor: "#B00020",
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryLabel: { fontSize: 16, fontWeight: "600", color: "#B00020" },
  disabled: { opacity: 0.5 },
  blocked: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, backgroundColor: theme.colors.white },
  blockedTitle: { fontSize: 22, fontWeight: "800", color: theme.colors.bodyInk, marginBottom: 8 },
  blockedBody: { fontSize: 15, color: theme.colors.tealSecondary, textAlign: "center", marginBottom: 24 },
  link: { marginTop: 18, fontSize: 15, color: theme.colors.brandTeal, textDecorationLine: "underline", textAlign: "center" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  modalCard: { backgroundColor: theme.colors.white, padding: 24, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  modalTitle: { fontSize: 20, fontWeight: "800", color: theme.colors.bodyInk, marginBottom: 16 },
  reason: {
    borderWidth: 1.5,
    borderColor: theme.colors.tealSecondary,
    borderRadius: theme.radius.md,
    padding: 16,
    marginBottom: 10,
  },
  reasonSelected: { borderColor: theme.colors.rushAmber, backgroundColor: "#FFF8E8" },
  reasonLabel: { fontSize: 16, fontWeight: "600", color: theme.colors.bodyInk },
});