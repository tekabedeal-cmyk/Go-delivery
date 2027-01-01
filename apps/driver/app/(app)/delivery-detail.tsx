import { useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import type { Delivery, DeliveryEvent } from "../../src/api/client";
import { getDelivery, getDeliveryEvents } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import { formatFee } from "../../src/jobs/offer-model";
import { theme } from "../../src/theme";

/**
 * §8.1.14 Job Detail — the same data as the live job screen, read-only:
 * addresses, item, dates, problem records (event timeline) and cancellation
 * reasons. Pure viewer — it renders server state and performs no transitions.
 */

function dateLabel(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

const EVENT_LABELS: Record<string, string> = {
  DELIVERY_CONFIRMED: "Delivery confirmed",
  DRIVER_ASSIGNED: "Driver assigned",
  OFFER_CREATED: "Offer sent",
  OFFER_EXPIRED: "Offer expired",
  DRIVER_EN_ROUTE: "Driver en route",
  ARRIVED_AT_PICKUP: "Driver arrived at pickup",
  DELIVERED: "Delivered (proof captured)",
  DELIVERY_COMPLETED: "Delivery completed",
  DELIVERY_CANCELLED: "Delivery cancelled",
  DELIVERY_FAILED: "Delivery failed",
  ASSIGNMENT_WATCHDOG: "Awaiting driver assignment",
};

export default function DeliveryDetailScreen() {
  const { accessToken } = useAuth();
  const { id, shareCents, shareLabel } = useLocalSearchParams<{
    id: string;
    shareCents?: string;
    shareLabel?: string;
  }>();
  const token = accessToken ?? "";

  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [events, setEvents] = useState<DeliveryEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [d, e] = await Promise.all([
        getDelivery(id, { accessToken: token }),
        getDeliveryEvents(id, { accessToken: token }),
      ]);
      setDelivery(d.data);
      setEvents(e.data);
      setError(null);
      setOffline(false);
    } catch (err) {
      setError("Couldn't load this delivery. Pull down to retry.");
      setOffline(Boolean(err));
    } finally {
      setRefreshing(false);
    }
  }, [id, token]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!delivery && !error) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={theme.colors.brandTeal} />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load()} />}
    >
      {offline ? <Text style={styles.offline}>You're offline — showing the last loaded data.</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {delivery ? (
        <>
          <View style={styles.card}>
            <Text style={styles.code}>{delivery.code}</Text>
            <Text style={styles.status}>{delivery.status.replace(/_/g, " ")}</Text>
            <Text style={styles.line}>Placed {dateLabel(delivery.placedAt)}</Text>
            <Text style={styles.line}>Delivered {dateLabel(delivery.deliveredAt)}</Text>
            <Text style={styles.line}>Cancelled {dateLabel(delivery.cancelledAt)}</Text>
            {delivery.cancellationReason ? (
              <Text style={[styles.line, styles.reason]}>Reason: {delivery.cancellationReason}</Text>
            ) : null}
            {shareCents !== undefined ? (
              <View style={styles.shareBox}>
                <Text style={styles.shareLabel}>{shareLabel ?? "Your fee"} · pending settlement</Text>
                <Text style={styles.shareValue}>{formatFee(Number(shareCents))}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Route</Text>
            <Text style={styles.line}>Pickup: {delivery.pickup.address}</Text>
            <Text style={styles.line}>Contact: {delivery.pickup.contactName}</Text>
            <Text style={styles.line}>Drop-off: {delivery.dropoff.address}</Text>
            <Text style={styles.line}>Contact: {delivery.dropoff.contactName}</Text>
            <Text style={styles.line}>Item: {delivery.itemDescription}</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Timeline & problem records</Text>
            {events.length === 0 ? <Text style={styles.line}>No events yet.</Text> : null}
            {events.map((ev) => (
              <View key={ev.id} style={styles.eventRow}>
                <Text style={styles.eventType}>{EVENT_LABELS[ev.type] ?? ev.type.replace(/_/g, " ")}</Text>
                <Text style={styles.eventDate}>{dateLabel(ev.createdAt)}</Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.driverBackground },
  body: { padding: 16, gap: 12, paddingBottom: 32 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  card: {
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 6,
    backgroundColor: theme.colors.driverSurface,
  },
  code: { fontSize: 18, fontWeight: "800", color: theme.colors.driverText },
  status: { fontSize: 13, fontWeight: "700", color: theme.colors.driverCyan },
  heading: { fontSize: 15, fontWeight: "800", color: theme.colors.driverText, marginBottom: 4 },
  line: { fontSize: 14, color: theme.colors.driverText },
  reason: { color: "#B00020", fontWeight: "600" },
  shareBox: { marginTop: 8, padding: 12, borderRadius: theme.radius.sm, backgroundColor: theme.colors.rushAmber },
  shareLabel: { fontSize: 13, fontWeight: "600", color: theme.colors.nearBlack },
  shareValue: { fontSize: 20, fontWeight: "800", color: theme.colors.nearBlack },
  eventRow: { paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.driverLine },
  eventType: { fontSize: 14, color: theme.colors.driverText, fontWeight: "600" },
  eventDate: { fontSize: 12, color: theme.colors.driverMuted },
  offline: { color: "#8A6D3B", fontSize: 13, textAlign: "center" },
  error: { color: "#B00020", fontSize: 14, textAlign: "center" },
});
