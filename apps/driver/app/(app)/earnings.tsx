import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import type { EarningsSummary } from "../../src/api/client";
import { getEarnings } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import { formatFee } from "../../src/jobs/offer-model";
import {
  periodRange,
  rangeParam,
  summarize,
  toRows,
  type EarningsPeriod,
} from "../../src/earnings/earnings-view-model";
import { theme } from "../../src/theme";

/**
 * §8.1.15 Earnings / History: today / week / month totals + per-delivery
 * breakdown, all server-computed (§12.3 — the client never multiplies).
 * Every figure shows the "pending settlement" label until admin records the
 * remittance; no payout automation exists in MVP (§5.3).
 */

const PERIODS: EarningsPeriod[] = ["today", "week", "month"];

export default function EarningsScreen() {
  const router = useRouter();
  const { accessToken } = useAuth();
  const token = accessToken ?? "";

  const [period, setPeriod] = useState<EarningsPeriod>("today");
  const [summary, setSummary] = useState<EarningsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    async (p: EarningsPeriod, refresh: boolean) => {
      if (refresh) setRefreshing(true);
      try {
        const { from, to } = rangeParam(periodRange(p, Date.now()));
        const res = await getEarnings(from, to, { accessToken: token });
        setSummary(res.data);
        setError(null);
      } catch {
        setError("Couldn't load earnings. Pull down to retry.");
      } finally {
        setRefreshing(false);
      }
    },
    [token],
  );

  useEffect(() => {
    void load(period, false);
  }, [period, load]);

  const totals = summary ? summarize(summary) : null;
  const rows = summary ? toRows(summary.deliveries) : [];

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void load(period, true)}
        />
      }
    >
      <View style={styles.chips}>
        {PERIODS.map((p) => (
          <Pressable
            key={p}
            onPress={() => setPeriod(p)}
            style={[styles.chip, period === p && styles.chipActive]}
            accessibilityRole="button"
            accessibilityLabel={`Period ${p}`}
          >
            <Text style={[styles.chipLabel, period === p && styles.chipLabelActive]}>
              {p === "today" ? "Today" : p === "week" ? "This week" : "This month"}
            </Text>
          </Pressable>
        ))}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <View style={styles.totalsCard}>
        <Text style={styles.totalsValue}>
          {totals ? formatFee(totals.driverTotalCents) : "—"}
        </Text>
        <Text style={styles.pending}>Pending settlement (approved 70/30 rules, §12.3)</Text>
        {totals ? (
          <Text style={styles.totalsLine}>
            {totals.completedCount} completed · {totals.failedAttemptsCount} attempt
            {totals.failedAttemptsCount === 1 ? "" : "s"} · {totals.cancelledCount} cancelled
          </Text>
        ) : null}
      </View>

      {rows.length === 0 && !error ? (
        <Text style={styles.empty}>No completed work in this period yet</Text>
      ) : null}

      {rows.map((row) => (
        <Pressable
          key={row.deliveryId}
          style={styles.card}
          accessibilityRole="button"
          accessibilityLabel={`Open ${row.code}`}
          onPress={() =>
            router.push({
              pathname: "/delivery-detail",
              params: {
                id: row.deliveryId,
                shareCents: String(row.shareCents),
                shareLabel:
                  row.basis === "ATTEMPT_FEE"
                    ? "Attempt fee"
                    : row.basis === "SHARE"
                      ? "Delivered earnings"
                      : undefined,
              },
            })
          }
        >
          <View style={styles.cardRow}>
            <Text style={styles.code}>{row.code}</Text>
            <Text style={styles.share}>{formatFee(row.shareCents)}</Text>
          </View>
          <Text style={styles.meta}>
            {new Date(row.placedAt).toLocaleString()} · {row.status.replace(/_/g, " ").toLowerCase()}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.driverBackground },
  body: { padding: 16, gap: 12, paddingBottom: 32 },
  chips: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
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
  totalsCard: {
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 4,
    backgroundColor: theme.colors.driverSurfaceRaised,
  },
  totalsValue: { fontSize: 32, fontWeight: "800", color: theme.colors.driverText },
  pending: { fontSize: 13, fontWeight: "700", color: "#8A6D3B" },
  totalsLine: { fontSize: 14, color: theme.colors.driverMuted },
  card: {
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    borderRadius: theme.radius.lg,
    padding: 14,
    gap: 2,
    backgroundColor: theme.colors.driverSurface,
  },
  cardRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  code: { fontSize: 15, fontWeight: "800", color: theme.colors.driverText },
  share: { fontSize: 15, fontWeight: "800", color: theme.colors.driverCyan },
  meta: { fontSize: 12, color: theme.colors.driverMuted },
  empty: { textAlign: "center", color: theme.colors.driverMuted, marginTop: 24, fontSize: 15 },
  error: { color: "#B00020", fontSize: 14, textAlign: "center" },
});
