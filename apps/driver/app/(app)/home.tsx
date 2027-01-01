import * as Location from "expo-location";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import {
  ApiError,
  acceptOffer,
  declineOffer,
  getEarnings,
  isNetworkError,
  listDeliveries,
  listOffers,
  newIdempotencyKey,
  setAvailability,
} from "../../src/api/client";
import type { Delivery, Offer } from "../../src/api/client";
import { useAuth } from "../../src/auth/auth-context";
import { TULU_DIMTU_TEST_START } from "../../src/demo/demo-api";
import { isDriverActiveJob, jobView } from "../../src/jobs/job-view-model";
import { periodRange, rangeParam, summarize } from "../../src/earnings/earnings-view-model";
import { formatDistance, formatFee, offerCountdown, primaryOffer } from "../../src/jobs/offer-model";
import { theme } from "../../src/theme";

/**
 * §8.1 screen 4 — Driver Home: the explicit ONLINE/OFFLINE control, the offer
 * sheet (§8.1.5) with its server-driven countdown, and the active job card.
 *
 * Rules encoded here:
 * - online is explicit and requires APPROVED + a GPS fix (§8.1.4, B22: the
 *   coarse fix captured on this very toggle is what the engine ranks by);
 * - offers are polled only while online (§8.1.5: they cannot arrive offline);
 * - the job list is polled regardless (§8.1 overnight interruption safety);
 * - no screen shows a status the server did not return (§10 single writer).
 */

/** Poll cadences stay inside the standard rate tier (30 req/min, §17.5). */
const OFFER_POLL_MS = 5_000;
const JOB_POLL_MS = 10_000;
const CLOCK_TICK_MS = 1_000;

function availabilityMessage(error: unknown): string {
  if (isNetworkError(error)) {
    return "You're offline — availability needs a connection. Your job list keeps retrying.";
  }
  if (error instanceof ApiError) {
    if (error.code === "DRIVER_BUSY") {
      return "You have an active delivery — you can't go offline until it's delivered or reassigned.";
    }
    if (error.code === "DRIVER_NOT_ELIGIBLE") return error.message;
    if (error.code === "VALIDATION_ERROR") return error.message;
    return error.message;
  }
  return "Something went wrong — please try again.";
}

function offerMessage(error: unknown): string {
  if (isNetworkError(error)) {
    return "Connection lost — we'll resubmit with the same confirmation once you're back online.";
  }
  if (error instanceof ApiError) {
    if (error.code === "CONFLICT" || error.status === 409) {
      return "This offer is no longer available.";
    }
    if (error.code === "RATE_LIMITED") return error.message;
    return error.message;
  }
  return "Something went wrong — please try again.";
}

function firstName(name: string | null | undefined): string {
  return name?.trim().split(/\s+/)[0] || "Driver";
}

export default function HomeScreen() {
  const router = useRouter();
  const { accessToken, profile, signOut, isDemo } = useAuth();
  const token = accessToken ?? "";

  const [online, setOnline] = useState(profile?.isOnline ?? false);
  const [toggling, setToggling] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const [offers, setOffers] = useState<Offer[]>([]);
  const [job, setJob] = useState<Delivery | null>(null);
  /** §8.1.4 home info: today's earnings summary (simple; details in Earnings). */
  const [todayCents, setTodayCents] = useState<number | null>(null);

  const [offerBusy, setOfferBusy] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);
  /** Kept across transport failures so an accept replays instead of duplicating (§18.0). */
  const [acceptKey, setAcceptKey] = useState<string | null>(null);

  const [now, setNow] = useState(() => Date.now());

  // Local 1 s tick only while an offer is visible — the countdown itself is
  // server-driven (§8.1.5), the client just renders what expiresAt says.
  useEffect(() => {
    if (offers.length === 0) return;
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, [offers.length]);

  // Offers: polled only while online, so nothing is shown that the server
  // has not offered to this driver (§11.1 exclusive offer).
  useEffect(() => {
    if (!token || !online) {
      setOffers([]);
      return;
    }
    let cancelled = false;
    let inFlight = false;
    async function tick() {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const { data } = await listOffers({ accessToken: token });
        if (!cancelled) {
          setOffers(data);
          setOffline(false);
        }
      } catch (error) {
        if (!cancelled && isNetworkError(error)) setOffline(true);
        // Server rejections (401/429) resolve on the next tick or by the
        // gate on next launch — the sheet only ever renders server rows.
      } finally {
        inFlight = false;
      }
    }
    void tick();
    const timer = setInterval(() => void tick(), OFFER_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token, online]);

  // Today's earnings line (§8.1.4): one server-computed number per poll cycle,
  // fetched with the job list so a single offline state covers both.
  useEffect(() => {
    if (!token) {
      setTodayCents(null);
      return;
    }
    let cancelled = false;
    async function tick() {
      try {
        const { from, to } = rangeParam(periodRange("today", Date.now()));
        const { data } = await getEarnings(from, to, { accessToken: token });
        if (!cancelled) setTodayCents(summarize(data).driverTotalCents);
      } catch {
        // The offline banner above already owns the message; earnings just stays stale.
      }
    }
    void tick();
    const timer = setInterval(() => void tick(), JOB_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token]);

  // Active job (§8.1.4 card, §8.0 overnight safety): keeps working offline
  // too, so an accepted job survives a network loss — refreshed, not guessed.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let inFlight = false;
    async function tick() {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const { data } = await listDeliveries({ accessToken: token, limit: 50 });
        if (!cancelled) {
          setJob(data.find((d) => isDriverActiveJob(d.status)) ?? null);
          setOffline(false);
        }
      } catch (error) {
        if (!cancelled && isNetworkError(error)) setOffline(true);
      } finally {
        inFlight = false;
      }
    }
    void tick();
    const timer = setInterval(() => void tick(), JOB_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token]);

  async function toggle(): Promise<void> {
    const next = !online;
    setToggling(true);
    setToggleError(null);
    try {
      let position;
      if (next) {
        if (isDemo) {
          // Phase-one test origin: Tulu Dimtu Main Toll Plaza (Square).
          // This avoids asking a reviewer to share device location.
          position = { lat: TULU_DIMTU_TEST_START.lat, lng: TULU_DIMTU_TEST_START.lng };
        } else {
        // §8.1.4 just-in-time permission: GPS is required to go online
        // because this one coarse fix is what the offer engine ranks by (B22).
        const permission = await Location.requestForegroundPermissionsAsync();
        if (permission.status !== "granted") {
          setToggleError(
            "Location permission is required to go online — offers are ranked by your position. Enable it in Settings, then try again.",
          );
          return;
        }
        try {
          const fix = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          });
          position = { lat: fix.coords.latitude, lng: fix.coords.longitude };
        } catch {
          setToggleError("Couldn't get a location fix — step outside and try again. You're still offline.");
          return;
        }
        }
      }
      const { data } = await setAvailability(next, position, { accessToken: token });
      setOnline(data.isOnline);
    } catch (error) {
      if (!next && isNetworkError(error)) {
        // §8.1.4 "offline toggle works locally": going offline while the
        // device is offline flips locally (there are no offers to receive
        // offline anyway) and says so — never silently.
        setOnline(false);
        setToggleError("You're offline — you won't receive offers; availability will resync when reconnected.");
      } else {
        setToggleError(availabilityMessage(error));
        if (error instanceof ApiError && error.code === "DRIVER_NOT_ELIGIBLE") {
          // Approval changed under us — the gate re-checks on next launch.
          router.replace("/approval");
        }
      }
    } finally {
      setToggling(false);
    }
  }

  async function accept(): Promise<void> {
    const offer = primaryOffer(offers);
    if (!offer || offerBusy) return;
    setOfferBusy(true);
    setOfferError(null);
    const key = acceptKey ?? newIdempotencyKey();
    try {
      const { data } = await acceptOffer(offer.id, { accessToken: token, idempotencyKey: key });
      setAcceptKey(null);
      setOffers([]);
      setJob(data);
      router.push({ pathname: "/job", params: { id: data.id } });
    } catch (error) {
      if (isNetworkError(error)) {
        // §21 class 2: keep the key — the retry replays, never duplicates.
        setAcceptKey(key);
        setOfferError(offerMessage(error));
      } else {
        setAcceptKey(null);
        setOfferError(offerMessage(error));
        if (error instanceof ApiError && error.status === 409) setOffers([]);
      }
    } finally {
      setOfferBusy(false);
    }
  }

  async function reject(): Promise<void> {
    const offer = primaryOffer(offers);
    if (!offer || offerBusy) return;
    setOfferBusy(true);
    setOfferError(null);
    try {
      // Naturally idempotent (§18.4) — no key required.
      await declineOffer(offer.id, undefined, { accessToken: token });
      setOffers((current) => current.filter((o) => o.id !== offer.id));
    } catch (error) {
      setOfferError(offerMessage(error));
    } finally {
      setOfferBusy(false);
    }
  }

  async function signOutNow(): Promise<void> {
    await signOut();
    router.replace("/login");
  }

  const offer = primaryOffer(offers);
  const countdown = offer ? offerCountdown(offer.expiresAt, now) : null;
  const activeView = job ? jobView(job) : null;

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.brandCopy}>
            <Image source={require("../../assets-go-foodie-main-logo.png")} style={styles.logo} resizeMode="contain" accessibilityLabel="Go Foodie" />
            <Text style={styles.wordmark}>Hello, {firstName(profile?.name)}</Text>
          </View>
          <Pressable
            style={styles.profileButton}
            onPress={() => router.push("/profile")}
            accessibilityRole="button"
            accessibilityLabel="Open profile"
          >
            <Text style={styles.profileInitial}>{firstName(profile?.name).slice(0, 1).toUpperCase()}</Text>
          </Pressable>
        </View>
        <View style={styles.headerLinks}>
          <Pressable
            onPress={() => router.push("/history")}
            accessibilityRole="button"
            accessibilityLabel="Open delivery history"
          >
            <Text style={styles.headerLink}>History</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push("/earnings")}
            accessibilityRole="button"
            accessibilityLabel="Open earnings"
          >
            <Text style={styles.headerLink}>Earnings</Text>
          </Pressable>
          <Pressable onPress={() => void signOutNow()} accessibilityRole="button" accessibilityLabel="Sign out">
            <Text style={styles.headerLink}>Sign out</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        {offline ? (
          <View style={styles.offlineBanner}>
            <Text style={styles.offlineText}>
              You're offline — updates will resume when reconnected.
            </Text>
          </View>
        ) : null}

        {/* Availability card — exactly one dominant action (§8.0). */}
        <View style={[styles.availabilityHero, online && styles.availabilityHeroOnline]}>
          <View style={styles.heroGlowOne} />
          <View style={styles.heroGlowTwo} />
          <View style={styles.statusRow}>
            <View style={styles.statusPill}>
              <View style={[styles.statusDot, online && styles.statusDotOnline]} />
              <Text style={styles.statusPillText}>{online ? "AVAILABLE" : "OFF DUTY"}</Text>
            </View>
            <Text style={styles.zoneText}>Tulu Dimtu</Text>
          </View>
          <Text style={styles.stateLabel}>{online ? "Ready for your next rush." : "Ready when you are."}</Text>
          <Text style={styles.stateLine}>
            {online
              ? "You’re visible to nearby customers and can receive delivery offers."
              : "Go online when you’re ready to receive delivery offers."}
          </Text>
          {toggleError ? <Text style={styles.error}>{toggleError}</Text> : null}
          <Pressable
            style={[styles.heroCta, toggling && styles.ctaDisabled]}
            onPress={() => void toggle()}
            disabled={toggling}
            accessibilityRole="button"
            accessibilityLabel={online ? "Go offline" : "Go online"}
          >
            {toggling ? (
              <ActivityIndicator color={theme.colors.nearBlack} />
            ) : (
              <Text style={styles.ctaLabel}>{online ? "Go offline" : "Go online"}</Text>
            )}
          </Pressable>
          <Text style={styles.hint}>
            {offline
              ? "You appear to be offline — going online needs a connection."
              : "Going online shares your current location once — it's what offers are ranked by."}
          </Text>
        </View>

        {/* Home info: today's earnings summary — details live in Earnings (§8.1.4). */}
        <View style={styles.insightRow}>
          <Pressable style={styles.insightCard} onPress={() => router.push("/earnings")} accessibilityRole="button" accessibilityLabel="Open today's earnings">
            <Text style={styles.cardKicker}>Today’s earnings</Text>
            <Text style={styles.earningsValue}>{todayCents === null ? "—" : formatFee(todayCents)}</Text>
            <Text style={styles.insightLink}>View earnings  →</Text>
          </Pressable>
          <Pressable style={[styles.insightCard, styles.historyCard]} onPress={() => router.push("/history")} accessibilityRole="button" accessibilityLabel="Open delivery history">
            <Text style={styles.cardKicker}>Delivery log</Text>
            <Text style={styles.historyGlyph}>↗</Text>
            <Text style={styles.insightLink}>View history  →</Text>
          </Pressable>
        </View>

        {/* Active job card — deep-links into the job screen (§8.1.4). */}
        {job && activeView ? (
          <View style={styles.activeCard}>
            <View style={styles.activeTopline}>
              <Text style={styles.activeKicker}>ACTIVE DELIVERY</Text>
              <View style={styles.livePill}><View style={styles.liveDot} /><Text style={styles.liveText}>LIVE</Text></View>
            </View>
            <Text style={styles.jobCode}>{job.code}</Text>
            <Text style={styles.jobStatus}>{activeView.title}</Text>
            <Pressable
              style={styles.activeButton}
              onPress={() => router.push({ pathname: "/job", params: { id: job.id } })}
              accessibilityRole="button"
            >
              <Text style={styles.activeButtonLabel}>Continue delivery  →</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.empty}>
            <View style={styles.emptySymbol}><Text style={styles.emptySymbolText}>+</Text></View>
            <Text style={styles.emptyTitle}>
              {online ? "Waiting for deliveries" : "You're offline"}
            </Text>
            <Text style={styles.emptyBody}>
              {online
                ? "New offers appear here — keep the app open while online."
                : "Go online to start receiving delivery offers."}
            </Text>
          </View>
        )}
      </ScrollView>

      {/* §8.1 screen 5 — Delivery offer: the only two-choice moment (§8.0). */}
      <Modal visible={offer !== null} transparent animationType="slide" onRequestClose={() => undefined}>
        {offer && countdown ? (
          <View style={styles.overlay}>
            <View style={styles.sheet}>
              <Text style={styles.sheetKicker}>New delivery offer</Text>
              <Text style={styles.countdown}>
                {countdown.secondsLeft === null
                  ? "Respond soon"
                  : countdown.expired
                    ? "Offer expired"
                    : `Expires in ${countdown.secondsLeft}s`}
              </Text>

              <Text style={styles.sheetCode}>{offer.delivery.code}</Text>
              <Text style={styles.sheetRow}>
                Pickup → {offer.delivery.pickup.address}
              </Text>
              <Text style={styles.sheetRow}>
                Drop-off → {offer.delivery.dropoff.address}
              </Text>
              <Text style={styles.sheetMeta}>
                {offer.delivery.category?.name ?? "Delivery"}
                {offer.delivery.distanceKm !== null ? ` · ${formatDistance(offer.delivery.distanceKm)}` : ""}
                {` · ${formatFee(offer.delivery.finalPrice)}`}
              </Text>
              <Text style={styles.sheetItem}>{offer.delivery.itemDescription}</Text>

              {offerError ? <Text style={styles.error}>{offerError}</Text> : null}

              <Pressable
                style={[styles.cta, (offerBusy || countdown.expired) && styles.ctaDisabled]}
                onPress={() => void accept()}
                disabled={offerBusy || countdown.expired}
                accessibilityRole="button"
                accessibilityLabel="Accept delivery"
              >
                {offerBusy ? (
                  <ActivityIndicator color={theme.colors.nearBlack} />
                ) : (
                  <Text style={styles.ctaLabel}>Accept</Text>
                )}
              </Pressable>
              <Pressable
                style={[styles.decline, offerBusy && styles.ctaDisabled]}
                onPress={() => void reject()}
                disabled={offerBusy || countdown.expired}
                accessibilityRole="button"
                accessibilityLabel="Reject delivery"
              >
                <Text style={styles.declineLabel}>Reject</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.driverBackground,
  },
  header: {
    backgroundColor: theme.colors.driverForest,
    paddingTop: 58,
    paddingBottom: 18,
    paddingHorizontal: 24,
    borderBottomLeftRadius: theme.radius.xl,
    borderBottomRightRadius: theme.radius.xl,
    shadowColor: theme.colors.bodyInk,
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 5,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brandCopy: { flex: 1 },
  logo: { width: 126, height: 39, backgroundColor: theme.colors.white, borderRadius: 10 },
  eyebrow: {
    color: "#FFE4CA",
    fontSize: 10,
    lineHeight: 14,
    fontWeight: "900",
    letterSpacing: 2.2,
  },
  wordmark: {
    marginTop: 6,
    fontSize: 23,
    fontWeight: "900",
    color: theme.colors.white,
    letterSpacing: -0.5,
  },
  profileButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.35)",
    backgroundColor: theme.colors.rushAmber,
    alignItems: "center",
    justifyContent: "center",
  },
  profileInitial: {
    color: theme.colors.nearBlack,
    fontSize: 18,
    fontWeight: "900",
  },
  headerLinks: {
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
    marginTop: 18,
  },
  headerLink: {
    fontSize: 13,
    fontWeight: "800",
    color: "rgba(255,255,255,0.82)",
  },
  body: {
    padding: 20,
    paddingTop: 24,
    paddingBottom: 40,
    gap: 18,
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
  availabilityHero: {
    overflow: "hidden",
    padding: 22,
    borderRadius: theme.radius.xl,
    backgroundColor: theme.colors.driverForest,
    shadowColor: theme.colors.bodyInk,
    shadowOpacity: 0.2,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 5,
  },
  availabilityHeroOnline: {
    backgroundColor: theme.colors.driverForest,
  },
  heroGlowOne: {
    position: "absolute",
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: "rgba(242,183,5,0.14)",
    right: -72,
    top: -65,
  },
  heroGlowTwo: {
    position: "absolute",
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 20,
    borderColor: "rgba(255,255,255,0.05)",
    right: 35,
    bottom: -72,
  },
  statusRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: "#AFC1C3",
  },
  statusDotOnline: { backgroundColor: theme.colors.driverOnline },
  statusPillText: {
    color: theme.colors.white,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.1,
  },
  zoneText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
    fontWeight: "700",
  },
  stateLabel: {
    marginTop: 24,
    fontSize: 27,
    lineHeight: 33,
    fontWeight: "900",
    color: theme.colors.white,
    letterSpacing: -0.7,
  },
  stateLine: {
    marginTop: 6,
    fontSize: 15,
    maxWidth: "88%",
    lineHeight: 21,
    color: "rgba(255,255,255,0.76)",
  },
  error: {
    marginTop: 12,
    color: "#B00020",
    fontSize: 14,
    lineHeight: 20,
  },
  heroCta: {
    marginTop: 18,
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
  hint: {
    marginTop: 12,
    fontSize: 13,
    lineHeight: 18,
    color: "rgba(255,255,255,0.64)",
  },
  insightRow: { flexDirection: "row", gap: 12 },
  insightCard: {
    flex: 1,
    minHeight: 142,
    padding: 16,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.driverSurfaceRaised,
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    justifyContent: "space-between",
  },
  historyCard: { backgroundColor: theme.colors.driverSurfaceRaised },
  cardKicker: {
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.1,
    color: theme.colors.driverMuted,
    textTransform: "uppercase",
  },
  earningsValue: { marginTop: 8, color: theme.colors.driverText, fontSize: 24, fontWeight: "900", letterSpacing: -0.8 },
  insightLink: { color: theme.colors.driverCyan, fontSize: 12, fontWeight: "800" },
  historyGlyph: { marginTop: 3, color: theme.colors.driverCyan, fontSize: 36, lineHeight: 40, fontWeight: "300" },
  jobCode: {
    marginTop: 8,
    fontSize: 20,
    fontWeight: "800",
    color: theme.colors.driverText,
  },
  jobStatus: {
    marginTop: 4,
    fontSize: 15,
    color: theme.colors.driverMuted,
  },
  activeCard: {
    borderRadius: theme.radius.xl,
    padding: 20,
    backgroundColor: theme.colors.driverSurfaceRaised,
    borderWidth: 1,
    borderColor: theme.colors.driverLine,
    shadowColor: theme.colors.bodyInk,
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
  activeTopline: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  activeKicker: { color: theme.colors.driverMuted, fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  livePill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 5, borderRadius: theme.radius.pill, backgroundColor: theme.colors.successSurface },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.driverOnline },
  liveText: { color: theme.colors.driverOnline, fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
  activeButton: { marginTop: 18, height: 52, borderRadius: theme.radius.pill, backgroundColor: theme.colors.driverCyan, alignItems: "center", justifyContent: "center" },
  activeButtonLabel: { color: theme.colors.white, fontSize: 16, fontWeight: "800" },
  emptySymbol: { width: 58, height: 58, borderRadius: 29, backgroundColor: theme.colors.driverSurfaceRaised, alignItems: "center", justifyContent: "center", marginBottom: 14 },
  emptySymbolText: { color: theme.colors.driverCyan, fontSize: 30, lineHeight: 34, fontWeight: "300" },
  cta: {
    marginTop: 18,
    height: 56,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.rushAmber,
    alignItems: "center",
    justifyContent: "center",
  },
  empty: {
    alignItems: "center",
    paddingVertical: 40,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: theme.colors.driverText,
  },
  emptyBody: {
    marginTop: 8,
    fontSize: 15,
    color: theme.colors.driverMuted,
    textAlign: "center",
  },
  overlay: {
    flex: 1,
    backgroundColor: "rgba(11, 59, 68, 0.72)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: theme.colors.white,
    borderTopLeftRadius: theme.radius.lg,
    borderTopRightRadius: theme.radius.lg,
    padding: 24,
    paddingBottom: 32,
  },
  sheetKicker: {
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 1,
    color: theme.colors.rushAmber,
    textTransform: "uppercase",
  },
  countdown: {
    marginTop: 6,
    fontSize: 22,
    fontWeight: "800",
    color: theme.colors.brandTeal,
  },
  sheetCode: {
    marginTop: 14,
    fontSize: 17,
    fontWeight: "800",
    color: theme.colors.bodyInk,
  },
  sheetRow: {
    marginTop: 8,
    fontSize: 15,
    lineHeight: 21,
    color: theme.colors.bodyInk,
  },
  sheetMeta: {
    marginTop: 10,
    fontSize: 14,
    fontWeight: "600",
    color: theme.colors.tealSecondary,
  },
  sheetItem: {
    marginTop: 4,
    fontSize: 14,
    color: theme.colors.tealSecondary,
  },
  decline: {
    marginTop: 12,
    height: 52,
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    borderColor: theme.colors.brandTeal,
    alignItems: "center",
    justifyContent: "center",
  },
  declineLabel: {
    fontSize: 17,
    fontWeight: "700",
    color: theme.colors.brandTeal,
  },
});
