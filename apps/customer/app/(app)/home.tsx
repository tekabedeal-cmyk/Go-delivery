import { useRouter } from "expo-router";
import React, { useEffect, useRef } from "react";
import { Animated, Easing, Image, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";

import { foodCategories } from "../../src/food/mock-data";
import { theme } from "../../src/theme";
import { cardShadow, CustomerTabBar } from "../../src/ui";

const restaurantPath = { pathname: "/restaurant/[id]", params: { id: "go-foodie" } } as const;
const yummyMark = require("../../assets/brand/go-foodie-yummy-mark.png");

/** Go Foodie's dedicated ordering home: one kitchen, one menu, one delivery promise. */
export default function HomeScreen() {
  const router = useRouter();
  const entrance = useRef(new Animated.Value(0)).current;
  const shimmer = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.timing(entrance, { toValue: 1, duration: 620, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); const loop = Animated.loop(Animated.sequence([Animated.timing(shimmer,{toValue:1,duration:1900,easing:Easing.inOut(Easing.sin),useNativeDriver:true}),Animated.timing(shimmer,{toValue:0,duration:1900,easing:Easing.inOut(Easing.sin),useNativeDriver:true})])); loop.start(); return () => loop.stop(); }, [entrance, shimmer]);
  const reveal = (from: number, to: number) => ({ opacity: entrance.interpolate({ inputRange:[from,to], outputRange:[0,1], extrapolate:"clamp" }), transform:[{ translateY: entrance.interpolate({inputRange:[from,to],outputRange:[18,0],extrapolate:"clamp"}) }] });

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Image source={require("../../assets/brand/go-foodie-main-logo.png")} style={styles.wordmark} resizeMode="contain" accessibilityLabel="Go Foodie" />
        <Pressable style={styles.location} onPress={() => router.push(restaurantPath)} accessibilityRole="button" accessibilityLabel="Browse the Go Foodie menu">
          <Text style={styles.locationPin}>⌖</Text><View><Text style={styles.locationLabel}>DELIVERING TO</Text><Text style={styles.locationValue}>Addis Ababa</Text></View><Text style={styles.locationChevron}>⌄</Text>
        </Pressable>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        <Animated.View style={[styles.hero, cardShadow, reveal(0, .55)]}>
          <View style={styles.heroGlow} />
          <Animated.Image source={yummyMark} style={[styles.heroMark, { transform: [{ rotate: "-7deg" }, { translateY: shimmer.interpolate({ inputRange: [0, 1], outputRange: [0, -8] }) }, { scale: shimmer.interpolate({ inputRange: [0, 1], outputRange: [1, 1.035] }) }] }]} resizeMode="contain" accessibilityLabel="Go Foodie happy mark" />
          <Animated.View style={[styles.heroDot, { transform:[{ translateY: shimmer.interpolate({ inputRange:[0,1],outputRange:[0,-12] }) }] }]} />
          <Text style={styles.heroTitle}>Made in our kitchen.{`\n`}Brought to your door.</Text>
          <View style={styles.heroStatus}><View style={styles.liveDot} /><Text style={styles.heroStatusText}>OPEN · DELIVERY AVAILABLE</Text></View>
        </Animated.View>

        <Animated.View style={[styles.section, reveal(.18,.72)]}>
          <View style={styles.categoryGrid}>
            {foodCategories.map((category) => <Pressable key={category.id} style={styles.category} onPress={() => router.push({ pathname: "/restaurant/[id]", params: { id: "go-foodie", category: category.menuCategory } })} accessibilityRole="button" accessibilityLabel={`Browse ${category.label} on the Go Foodie menu`}><View style={[styles.categoryIcon, { backgroundColor: category.surface }]}><Text style={[styles.categorySymbol, { color: category.accent }]}>{category.icon}</Text></View><Text style={styles.categoryLabel}>{category.label}</Text></Pressable>)}
          </View>
        </Animated.View>

        <Animated.View style={[styles.promise, cardShadow, reveal(.56,1)]}><Text style={styles.promiseIcon}>✓</Text><View><Text style={styles.promiseTitle}>Fresh food, clear delivery updates</Text><Text style={styles.promiseCopy}>Follow your order from our kitchen until it arrives.</Text></View></Animated.View>
      </ScrollView>
      <CustomerTabBar />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#FFFFFF" },
  header: { minHeight: 84, paddingHorizontal: theme.spacing.xl, paddingTop: theme.spacing.sm, paddingBottom: theme.spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#FFFFFF" },
  wordmark: { width: 126, height: 52 }, location: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor:"#FFF7F0",borderRadius:16,paddingHorizontal:9,paddingVertical:7 }, locationPin: { color: theme.colors.brandTeal, fontSize: 19, fontWeight: "900" }, locationLabel: { color: theme.colors.muted, fontSize: 8, lineHeight: 10, letterSpacing: 0.7, fontWeight: "900" }, locationValue: { color: theme.colors.bodyInk, fontSize: 12, lineHeight: 15, fontWeight: "800" }, locationChevron: { color: theme.colors.bodyInk, fontSize: 16 },
  content: { paddingBottom: theme.spacing.xxl }, hero: { marginHorizontal: theme.spacing.xl, borderRadius: 30, overflow: "hidden", backgroundColor: theme.colors.brandTeal, padding: theme.spacing.xl, minHeight: 184 }, heroGlow: { position: "absolute", right: -80, top: -75, width: 230, height: 230, borderRadius: 115, backgroundColor: theme.colors.amberDeep, opacity: 0.42 }, heroMark: { position: "absolute", zIndex: 1, width: 142, height: 142, right: -13, top: 12, shadowColor: "#2B160B", shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 6 } }, heroDot:{position:"absolute",width:18,height:18,borderRadius:9,right:142,top:30,backgroundColor:"#FFC06A"}, heroTitle: { color: theme.colors.white, fontSize: 29, lineHeight: 34, letterSpacing: -0.8, fontWeight: "900", maxWidth: 214, zIndex: 2 }, heroStatus: { position: "absolute", right: 18, bottom: 17, flexDirection: "row", alignItems: "center", gap: 5, zIndex: 2 }, liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: theme.colors.rushAmber }, heroStatusText: { color: "#FFE4CA", fontSize: 8, letterSpacing: 0.7, fontWeight: "900" },
  section: { marginTop: theme.spacing.lg }, categoryGrid: { marginHorizontal: theme.spacing.xl, flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: theme.spacing.md }, category: { width: "30%", alignItems: "center", gap: theme.spacing.xs, minHeight: 74 }, categoryIcon: { width: 60, height: 60, borderRadius: 30, justifyContent: "center", alignItems: "center" }, categorySymbol: { fontSize: 28 }, categoryLabel: { color: theme.colors.bodyInk, fontSize: 11, fontWeight: "800", textAlign: "center" },
  promise: { marginHorizontal: theme.spacing.xl, marginTop: theme.spacing.xl, borderRadius: theme.radius.lg, backgroundColor: theme.colors.surfaceMuted, padding: theme.spacing.md, flexDirection: "row", gap: theme.spacing.sm, alignItems: "center" }, promiseIcon: { color: theme.colors.success, fontSize: 19, fontWeight: "900" }, promiseTitle: { color: theme.colors.bodyInk, fontSize: 13, fontWeight: "900" }, promiseCopy: { color: theme.colors.muted, fontSize: 11, marginTop: 2 },
});
