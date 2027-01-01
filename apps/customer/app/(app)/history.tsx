import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { ApiError, isNetworkError, listDeliveries, type Delivery } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import {
  buildHistoryRows,
  emptyCopy,
  filterFor,
  HISTORY_FILTERS,
  type HistoryFilterKey,
} from "../../src/history/history-view-model";
import { theme } from "../../src/theme";

/**
 * §7 screen 18 — Delivery History: the real GET /deliveries list (JWT-scoped,
 * §18.5) with status filters, code search, active deliveries pinned on top,
 * pagination, and the spec's loading / empty / error states. A row opens the
 * delivery (§7 screen 19 detail lives on the tracking timeline today).
 */
const PAGE_SIZE = 20;
/** "Active" has no server-side query (§18.5 takes one status), so it scans. */
const MAX_ACTIVE_PAGES = 10;

export default function HistoryScreen() {
  const router = useRouter();
  const { accessToken } = useAuth();

  const [filterKey, setFilterKey] = useState<HistoryFilterKey>("all");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Delivery[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const filter = filterFor(filterKey);
  const requestRef = useRef(0);

  async function load(reset: boolean): Promise<void> {
    if (!accessToken) return;
    const ticket = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      if (filter.key === "active") {
        // No multi-status query exists server-side — scan forward and keep
        // the non-terminal rows, capped so a huge history cannot hang here.
        const collected: Delivery[] = [];
        let nextPage = 1;
        let more = true;
        while (more && nextPage <= MAX_ACTIVE_PAGES) {
          const res = await listDeliveries({ accessToken, page: nextPage, limit: PAGE_SIZE });
          if (ticket !== requestRef.current) return;
          collected.push(...res.data);
          more = res.data.length === PAGE_SIZE;
          nextPage += 1;
        }
        setRows(collected);
        setPage(1);
        setHasMore(false);
      } else {
        const nextPage = reset ? 1 : page + 1;
        const res = await listDeliveries({
          accessToken,
          page: nextPage,
          limit: PAGE_SIZE,
          status: filter.status,
        });
        if (ticket !== requestRef.current) return;
        setRows((prev) => (reset ? res.data : [...prev, ...res.data]));
        setPage(nextPage);
        setHasMore(res.data.length === PAGE_SIZE);
      }
      setHasLoaded(true);
    } catch (err) {
      if (ticket === requestRef.current) setError(err);
    } finally {
      if (ticket === requestRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    setRows([]);
    setHasLoaded(false);
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, accessToken]);

  const visibleRows = buildHistoryRows(rows, filter, query);
  const empty = emptyCopy(hasLoaded && rows.length > 0, filter);

  function errorCopy(): { title: string; detail: string } {
    if (error instanceof ApiError) return { title: "Couldn't load your history", detail: error.message };
    if (isNetworkError(error)) {
      return { title: "You're offline", detail: "History needs a connection — retry when you're back." };
    }
    return { title: "Couldn't load your history", detail: "Something went wrong. Try again." };
  }

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={visibleRows}
      keyExtractor={(item) => item.id}
      ListHeaderComponent={
        <View>
          <Text style={styles.title}>Order history</Text>

          <TextInput
            style={styles.search}
            value={query}
            onChangeText={setQuery}
            placeholder="Search by code or item"
            placeholderTextColor={theme.colors.tealSecondary}
            autoCapitalize="none"
            accessibilityLabel="Search deliveries"
            clearButtonMode="while-editing"
          />

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chips}
          >
            {HISTORY_FILTERS.map((f) => {
              const selected = f.key === filterKey;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => setFilterKey(f.key)}
                  style={[styles.chip, selected && styles.chipSelected]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`Filter: ${f.label}`}
                >
                  <Text style={[styles.chipLabel, selected && styles.chipLabelSelected]}>
                    {f.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      }
      ListEmptyComponent={
        loading ? (
          <ActivityIndicator color={theme.colors.brandTeal} style={styles.loader} />
        ) : error ? (
          <View style={styles.state}>
            <Text style={styles.stateTitle}>{errorCopy().title}</Text>
            <Text style={styles.stateDetail}>{errorCopy().detail}</Text>
            <Pressable
              style={styles.retry}
              onPress={() => void load(true)}
              accessibilityRole="button"
              accessibilityLabel="Retry"
            >
              <Text style={styles.retryLabel}>Retry</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.state}>
            <Text style={styles.stateTitle}>{empty.title}</Text>
            <Text style={styles.stateDetail}>{empty.detail}</Text>
            <Pressable
              style={styles.retry}
              onPress={() => router.push("/restaurant/go-foodie")}
              accessibilityRole="button"
              accessibilityLabel="Browse the Go Foodie menu"
            >
              <Text style={styles.retryLabel}>Browse menu</Text>
            </Pressable>
          </View>
        )
      }
      renderItem={({ item: row }) => (
        <Pressable
          style={styles.card}
          onPress={() => router.push({ pathname: "/tracking", params: { id: row.id } })}
          accessibilityRole="button"
          accessibilityLabel={`Delivery ${row.code}, ${row.statusLabel}`}
        >
          <View style={styles.cardTop}>
            <Text style={styles.code}>{row.code}</Text>
            <Text style={styles.price}>{row.priceLabel}</Text>
          </View>
          <Text style={styles.status}>{row.statusLabel}</Text>
          {row.banner ? <Text style={styles.banner}>{row.banner}</Text> : null}
          <Text style={styles.route} numberOfLines={1}>
            {row.from} → {row.to}
          </Text>
          <View style={styles.cardMeta}>
            <Text style={styles.meta}>{row.dateLabel}</Text>
            <Text style={styles.meta}>{row.item}</Text>
          </View>
        </Pressable>
      )}
      ListFooterComponent={
        <View>
          {loading && hasLoaded ? (
            <ActivityIndicator color={theme.colors.brandTeal} style={styles.loader} />
          ) : null}
          {hasMore && !loading && !error ? (
            <Pressable
              style={styles.more}
              onPress={() => void load(false)}
              accessibilityRole="button"
              accessibilityLabel="Load older deliveries"
            >
              <Text style={styles.moreLabel}>Load older deliveries</Text>
            </Pressable>
          ) : null}
        </View>
      }
    />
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
  title: {
    fontSize: 22,
    fontWeight: "800",
    color: theme.colors.bodyInk,
    marginBottom: 16,
  },
  search: {
    height: 48,
    borderWidth: 1.5,
    borderColor: theme.colors.tealSecondary,
    borderRadius: theme.radius.md,
    paddingHorizontal: 14,
    fontSize: 15,
    color: theme.colors.bodyInk,
    marginBottom: 14,
  },
  chips: {
    gap: 8,
    paddingBottom: 8,
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: 14,
    justifyContent: "center",
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: theme.colors.tealSecondary,
  },
  chipSelected: {
    backgroundColor: theme.colors.brandTeal,
    borderColor: theme.colors.brandTeal,
  },
  chipLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: theme.colors.tealSecondary,
  },
  chipLabelSelected: {
    color: theme.colors.white,
  },
  card: {
    borderWidth: 1,
    borderColor: "#E7EEEE",
    borderRadius: theme.radius.md,
    padding: 16,
    marginTop: 12,
    backgroundColor: "#F7FAFA",
  },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  code: {
    fontSize: 15,
    fontWeight: "700",
    color: theme.colors.brandTeal,
  },
  price: {
    fontSize: 15,
    fontWeight: "800",
    color: theme.colors.bodyInk,
  },
  status: {
    marginTop: 6,
    fontSize: 15,
    fontWeight: "600",
    color: theme.colors.bodyInk,
  },
  banner: {
    marginTop: 4,
    fontSize: 13,
    color: theme.colors.tealSecondary,
  },
  route: {
    marginTop: 6,
    fontSize: 14,
    color: theme.colors.bodyInk,
  },
  cardMeta: {
    marginTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
  },
  meta: {
    fontSize: 13,
    color: theme.colors.tealSecondary,
    flexShrink: 1,
  },
  state: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: theme.colors.tealSecondary,
    borderRadius: theme.radius.md,
    padding: 24,
    alignItems: "center",
    marginTop: 20,
  },
  stateTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: theme.colors.bodyInk,
    textAlign: "center",
  },
  stateDetail: {
    marginTop: 6,
    fontSize: 14,
    color: theme.colors.tealSecondary,
    textAlign: "center",
  },
  retry: {
    marginTop: 16,
    minHeight: 44,
    paddingHorizontal: 22,
    justifyContent: "center",
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.rushAmber,
  },
  retryLabel: {
    fontSize: 15,
    fontWeight: "700",
    color: theme.colors.nearBlack,
  },
  more: {
    marginTop: 16,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    borderColor: theme.colors.brandTeal,
  },
  moreLabel: {
    fontSize: 15,
    fontWeight: "600",
    color: theme.colors.brandTeal,
  },
  loader: {
    marginTop: 24,
  },
});
