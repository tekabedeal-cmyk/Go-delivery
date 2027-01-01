import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import type { Delivery, EarningsSummary } from "../../src/api/client";
import { getEarnings, listDeliveries } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import { formatFee } from "../../src/jobs/offer-model";
import { historyRows, shareIndex } from "../../src/earnings/earnings-view-model";
import { theme } from "../../src/theme";

/**
 * §8.1.14 Delivery History: code, date, status badge, fee; the active job (or
 * any problem-flagged delivery) pinned on top; tap → read-only Job Detail.
 * Cached list keeps viewable offline — the screen renders whatever the last
 * successful poll returned and shows an offline banner otherwise (§21 class 1).
 */

type HistoryFilter = "ALL" | "COMPLETED" | "CANCELLED" | "FAILED";

const FILTERS: HistoryFilter[] = ["ALL", "COMPLETED", "CANCELLED", "FAILED"];

/** Share lookup window — comfortably inside the server's bounded range cap. */
const SHARE_WINDOW_DAYS = 180;

export default function HistoryScreen() {
  const router = useRouter();
  const { accessToken } = useAuth();
  const token = accessToken ?? "";

  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [summary, setSummary] = useState<EarningsSummary | null>(null);
  const [filter, setFilter] = useState<HistoryFilter>("ALL");
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    async (status: HistoryFilter) => {
      try {
        const { data } = await listDeliveries({
          accessToken: token,
          limit: 50,
          ...(status !== "ALL" ? { status } : {}),
        });
        setDeliveries(data);
        // Fee lines come from the server-computed earnings window (§12.1 —
        // the client never derives money itself).
        const to = new Date();
        const from = new Date(to.getTime() - SHARE_WINDOW_DAYS * 24 * 3600 * 1000);
        const earnings = await getEarnings(from.toISOString(), to.toISOString(), { accessToken: token });
        setSummary(earnings.data);
        setError(null);
        setOffline(false);
      } catch {
        setError("Couldn't load history. Pull down to retry.");
        setOffline(true);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token],
  );

  useEffect(() => {
    setLoading(true);
    void load(filter);
  }, [filter, load]);

  // Server returns the rows for the selected status; historyRows applies the
  // §8.1.14 pinning. Active-job chips refetch — no client-side status guessing.
  const rows = historyRows(deliveries);
  const shares = shareIndex(summary);

  return (
    <View style={styles.screen}>
      <View style={styles.chips}>
        {FILTERS.map((f) => (
          <Pressable
            key={f}
            onPress={() => setFilter(f)}
            style={[styles.chip, filter === f && styles.chipActive]}
            accessibilityRole="button"
            accessibilityLabel={`Filter ${f}`}
          >
            <Text style={[styles.chipLabel, filter === f && styles.chipLabelActive]}>
              {f === "ALL" ? "All" : f.replace(/_/g, " ")}
            </Text>
          </Pressable>
        ))}
      </View>

      {offline ? <Text style={styles.offline}>You're offline — showing your last cached jobs.</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {loading && rows.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.colors.brandTeal} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.body}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load(filter);
              }}
            />
          }
        >
          {rows.length === 0 ? <Text style={styles.empty}>No deliveries yet</Text> : null}
          {rows.map((d) => (
            <Pressable
              key={d.id}
              style={styles.card}
              accessibilityRole="button"
              accessibilityLabel={`Open ${d.code}`}
              onPress={() =>
                router.push({
                  pathname: "/delivery-detail",
                  params: {
                    id: d.id,
                    ...(shares.has(d.id) ? { shareCents: String(shares.get(d.id)) } : {}),
                  },
                })
              }
            >
              <View style={styles.cardRow}>
                <Text style={styles.code}>{d.code}</Text>
                <Text style={[styles.badge, d.status.startsWith("COMPLETED") && styles.badgeDone]}>
                  {d.status.replace(/_/g, " ")}
                </Text>
              </View>
              <Text style={styles.meta}>{new Date(d.placedAt).toLocaleString()}</Text>
              <Text style={styles.fee}>
                {shares.has(d.id)
                  ? `Your fee: ${formatFee(shares.get(d.id)!)} (pending settlement)`
                  : `Cash total: ${formatFee(d.finalPrice)}`}
              </Text>
              {d.problemFlag ? <Text style={styles.flag}>Support is handling this delivery</Text> : null}
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.driverBackground },
  chips: { flexDirection: "row", gap: 8, padding: 12, flexWrap: "wrap" },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    backgroundColor: theme.colors.driverSurface,
    justifyContent: "center",
  },
  chipActive: { backgroundColor: theme.colors.driverForest, borderColor: theme.colors.driverForest },
  chipLabel: { fontSize: 13, color: theme.colors.driverText, fontWeight: "600" },
  chipLabelActive: { color: theme.colors.white },
  body: { padding: 16, gap: 10, paddingBottom: 32 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  card: {
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    borderRadius: theme.radius.lg,
    padding: 14,
    gap: 4,
    backgroundColor: theme.colors.driverSurface,
  },
  cardRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  code: { fontSize: 15, fontWeight: "800", color: theme.colors.driverText },
  badge: { fontSize: 12, fontWeight: "700", color: theme.colors.driverMuted, textTransform: "capitalize" },
  badgeDone: { color: theme.colors.driverOnline },
  meta: { fontSize: 12, color: theme.colors.driverMuted },
  fee: { fontSize: 14, fontWeight: "700", color: theme.colors.driverText },
  flag: { fontSize: 13, fontWeight: "700", color: "#B00020" },
  empty: { textAlign: "center", color: theme.colors.driverMuted, marginTop: 24, fontSize: 15 },
  offline: { color: "#8A6D3B", fontSize: 13, textAlign: "center", paddingHorizontal: 16, paddingTop: 4 },
  error: { color: "#B00020", fontSize: 14, textAlign: "center" },
});
