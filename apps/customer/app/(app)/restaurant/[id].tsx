import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useCart } from "../../../src/food/cart-context";

import { goFoodieCategories, goFoodieMenu, type MenuItem } from "../../../src/food/go-foodie-menu";
import { restaurants } from "../../../src/food/mock-data";
import { theme } from "../../../src/theme";

const ALL_CATEGORIES = "All";

/** Go Foodie's direct menu and cart. No third-party restaurants are listed. */
export default function RestaurantMenuScreen() {
  const router = useRouter();
  const { id, category } = useLocalSearchParams<{ id: string; category?: string }>();
  const restaurant = restaurants.find((candidate) => candidate.id === id);
  const [selectedCategory, setSelectedCategory] = useState(category ?? ALL_CATEGORIES);
  const [cartOpen, setCartOpen] = useState(false);
  const [addedItem, setAddedItem] = useState<string | null>(null);
  const [addedName, setAddedName] = useState("");
  const cartPulse = useRef(new Animated.Value(0)).current;
  const addTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { lines, count, subtotal, add, removeOne } = useCart();
  const isGoFoodie = restaurant?.id === "go-foodie";
  const restaurantMenu = goFoodieMenu;
  const restaurantCategories = goFoodieCategories;
  const categories = [ALL_CATEGORIES, ...restaurantCategories];
  useEffect(() => { if (category && restaurantCategories.includes(category)) setSelectedCategory(category); }, [category, restaurantCategories]);
  const menuItems = useMemo(
    () => selectedCategory === ALL_CATEGORIES ? restaurantMenu : restaurantMenu.filter((item) => item.category === selectedCategory),
    [restaurantMenu, selectedCategory],
  );
  useEffect(() => () => { if (addTimer.current) clearTimeout(addTimer.current); }, []);
  function addWithFeedback(item: MenuItem): void {
    add(item); setAddedItem(item.id); setAddedName(item.name);
    cartPulse.setValue(0); Animated.sequence([Animated.timing(cartPulse, { toValue: 1, duration: 170, easing: Easing.out(Easing.back(2)), useNativeDriver: true }), Animated.timing(cartPulse, { toValue: 0, duration: 250, easing: Easing.inOut(Easing.quad), useNativeDriver: true })]).start();
    if (addTimer.current) clearTimeout(addTimer.current);
    addTimer.current = setTimeout(() => { setAddedItem(null); setAddedName(""); }, 1500);
  }

  if (!restaurant || !isGoFoodie) {
    return <View style={styles.unavailable}><Text style={styles.unavailableTitle}>Go Foodie menu</Text><Text style={styles.unavailableCopy}>Return home to order directly from our kitchen.</Text><Pressable style={styles.backButton} onPress={() => router.replace("/home")} accessibilityRole="button"><Text style={styles.backButtonLabel}>Back to Go Foodie</Text></Pressable></View>;
  }

  return (
    <View style={styles.screen}>
      <View style={styles.hero}>
        <Pressable style={styles.back} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back to Go Foodie home"><Text style={styles.backLabel}>‹</Text></Pressable>
        <Image source={require("../../../assets/brand/go-foodie-main-logo.png")} style={styles.goFoodieLogo} resizeMode="contain" accessibilityLabel="Go Foodie logo" />
        <View style={styles.heroCopy}><Text style={styles.name}>{restaurant.name}</Text><Text style={styles.meta}>★ {restaurant.rating}  ·  {restaurant.eta}  ·  {restaurant.deliveryFee}</Text></View>
      </View>

      <View style={styles.menuIntro}><Text style={styles.menuTitle}>Menu</Text><Text style={styles.itemCount}>{selectedCategory === ALL_CATEGORIES ? `${restaurantMenu.length} items` : `${menuItems.length} items`}</Text></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryBar} style={styles.categoryScroll}>
        {categories.map((category) => { const selected = selectedCategory === category; return <Pressable key={category} style={[styles.categoryChip, selected && styles.categoryChipSelected]} onPress={() => setSelectedCategory(category)} accessibilityRole="tab" accessibilityState={{ selected }}><Text style={[styles.categoryChipLabel, selected && styles.categoryChipLabelSelected]}>{category}</Text></Pressable>; })}
      </ScrollView>
      <FlatList style={styles.menuList} data={menuItems} keyExtractor={(item) => item.id} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false} renderItem={({ item, index }) => <MenuRow item={item} onAdd={addWithFeedback} added={addedItem === item.id} pulse={cartPulse} showCategory={selectedCategory === ALL_CATEGORIES && (index === 0 || menuItems[index - 1]?.category !== item.category)} />} />
      {addedName ? <Animated.View style={[styles.addedToast, { opacity: cartPulse.interpolate({ inputRange: [0, .2, 1], outputRange: [.9, 1, .94] }), transform: [{ translateY: cartPulse.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }]}><Text style={styles.addedToastCheck}>✓</Text><Text style={styles.addedToastText}>{addedName} added</Text></Animated.View> : null}
      <Animated.View style={[styles.cartMotion, { transform: [{ scale: cartPulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] }) }] }]}><Pressable style={styles.cartButton} onPress={() => setCartOpen(true)} accessibilityRole="button" accessibilityLabel={`Open cart, ${count} items`}>
        <Text style={styles.cartIcon}>⌑</Text>{count ? <View style={styles.cartBadge}><Text style={styles.cartBadgeText}>{count}</Text></View> : null}
      </Pressable></Animated.View>
      <Modal visible={cartOpen} transparent animationType="slide" onRequestClose={() => setCartOpen(false)}>
        <View style={styles.cartOverlay}><View style={styles.cartSheet}>
          <View style={styles.cartHandle} /><View style={styles.cartHead}><View><Text style={styles.cartTitle}>Your order</Text><Text style={styles.cartSub}>{restaurant.name}</Text></View><Pressable onPress={() => setCartOpen(false)}><Text style={styles.close}>×</Text></Pressable></View>
          {lines.length ? <ScrollView style={styles.cartLines}>{lines.map((line) => <View key={line.id} style={styles.cartLine}><View style={styles.cartCopy}><Text style={styles.cartItem}>{line.name}</Text><Text style={styles.cartPrice}>{line.price?.toFixed(2)} ETB each</Text></View><View style={styles.quantity}><Pressable onPress={() => removeOne(line.id)}><Text style={styles.qtyButton}>−</Text></Pressable><Text style={styles.qty}>{line.quantity}</Text><Pressable onPress={() => add(line)}><Text style={styles.qtyButton}>+</Text></Pressable></View></View>)}</ScrollView> : <Text style={styles.emptyCart}>Select menu items to start your order.</Text>}
          <View style={styles.cartFooter}><View><Text style={styles.cartTotalLabel}>Food subtotal</Text><Text style={styles.cartTotal}>{subtotal.toFixed(2)} ETB</Text></View><Pressable style={[styles.checkout, !lines.length && styles.checkoutDisabled]} disabled={!lines.length} onPress={() => { setCartOpen(false); router.push("/payment"); }}><Text style={styles.checkoutLabel}>Pay now</Text></Pressable></View>
        </View></View>
      </Modal>
    </View>
  );
}

function MenuRow({ item, showCategory, onAdd, added, pulse }: { item: MenuItem; showCategory: boolean; onAdd: (item: MenuItem) => void; added: boolean; pulse: Animated.Value }) {
  const exactPrice = item.price?.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const unavailable = item.priceNeedsConfirmation || item.price === undefined;
  return <>{showCategory ? <Text style={styles.groupTitle}>{item.category}</Text> : null}<Pressable style={[styles.item, unavailable && styles.itemPending, added && styles.itemAdded]} onPress={() => onAdd(item)} disabled={unavailable} accessibilityRole="button" accessibilityLabel={`${unavailable ? "Unavailable" : "Add"} ${item.name}, ${item.category}${exactPrice ? `, ${exactPrice} ETB` : ""}`}><Animated.View style={[styles.itemDot, { transform: [{ scale: added ? pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.25] }) : 1 }] }]}><Text style={styles.itemDotMark}>{unavailable ? "?" : added ? "✓" : "+"}</Text></Animated.View><View style={styles.itemCopy}><Text style={styles.itemName}>{item.name}</Text><Text style={styles.itemCategory}>{unavailable ? "Price variant to be confirmed" : added ? "Added to your bag" : item.category}</Text></View>{unavailable ? <Text style={styles.pendingPrice}>Details pending</Text> : <Text style={styles.price}>{exactPrice} ETB</Text>}</Pressable></>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.canvas }, hero: { minHeight: 170, backgroundColor: theme.colors.brandTeal, paddingHorizontal: theme.spacing.xl, paddingTop: 54, paddingBottom: theme.spacing.lg, flexDirection: "row", alignItems: "center" },
  back: { position: "absolute", top: 48, left: theme.spacing.lg, width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center", zIndex: 1 }, backLabel: { color: theme.colors.white, fontSize: 32, fontWeight: "300", lineHeight: 34, marginTop: -3 },
  goFoodieLogo: { width: 132, height: 74, marginLeft: -8, marginRight: 8, backgroundColor: theme.colors.white, borderRadius: 16 }, heroCopy: { flex: 1, paddingTop: theme.spacing.sm }, name: { color: theme.colors.white, fontSize: 21, lineHeight: 26, fontWeight: "900", letterSpacing: -0.5 }, meta: { color: "#FFE4CA", fontSize: 12, marginTop: 6, fontWeight: "700" },
  menuIntro: { paddingHorizontal: theme.spacing.xl, paddingTop: theme.spacing.xl, paddingBottom: theme.spacing.md, flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }, menuTitle: { color: theme.colors.bodyInk, fontSize: 25, fontWeight: "900", letterSpacing: -0.5 }, itemCount: { color: theme.colors.muted, fontSize: 12, fontWeight: "700" },
  categoryScroll: { maxHeight: 51, borderBottomWidth: 1, borderBottomColor: theme.colors.line }, categoryBar: { paddingHorizontal: theme.spacing.xl, gap: theme.spacing.sm, paddingBottom: theme.spacing.md }, categoryChip: { minHeight: 34, paddingHorizontal: theme.spacing.md, borderRadius: theme.radius.pill, backgroundColor: theme.colors.surfaceMuted, justifyContent: "center" }, categoryChipSelected: { backgroundColor: theme.colors.brandTeal }, categoryChipLabel: { color: theme.colors.bodyInk, fontSize: 12, fontWeight: "800" }, categoryChipLabelSelected: { color: theme.colors.white },
  menuList: { flex: 1, minHeight: 0 }, list: { paddingHorizontal: theme.spacing.xl, paddingTop: theme.spacing.md, paddingBottom: 130 }, groupTitle: { color: theme.colors.brandTeal, fontSize: 13, fontWeight: "900", letterSpacing: 0.3, marginTop: theme.spacing.md, marginBottom: theme.spacing.xs }, item: { minHeight: 66, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: theme.colors.line }, itemAdded: { backgroundColor: "#FFF8F1", borderRadius: 12, paddingHorizontal: 8, marginHorizontal: -8, borderBottomColor: "transparent" }, itemPending: { opacity: 0.7 }, itemDot: { width: 30, height: 30, borderRadius: 15, backgroundColor: "#FFF3D2", alignItems: "center", justifyContent: "center", marginRight: theme.spacing.md }, itemDotMark: { color: "#B47B00", fontSize: 19, lineHeight: 21, fontWeight: "500" }, itemCopy: { flex: 1 }, itemName: { color: theme.colors.bodyInk, fontSize: 15, fontWeight: "800" }, itemCategory: { color: theme.colors.muted, fontSize: 11, marginTop: 2 }, chevron: { color: theme.colors.muted, fontSize: 25, lineHeight: 28 }, price: { color: theme.colors.brandTeal, fontSize: 13, fontWeight: "900", marginLeft: theme.spacing.sm }, pendingPrice: { maxWidth: 86, color: theme.colors.muted, fontSize: 10, lineHeight: 13, fontWeight: "800", textAlign: "right", marginLeft: theme.spacing.sm },
  unavailable: { flex: 1, alignItems: "center", justifyContent: "center", padding: theme.spacing.xl, backgroundColor: theme.colors.canvas }, unavailableTitle: { color: theme.colors.bodyInk, fontSize: 22, fontWeight: "900" }, unavailableCopy: { color: theme.colors.muted, fontSize: theme.type.body, textAlign: "center", marginTop: theme.spacing.sm }, backButton: { marginTop: theme.spacing.lg, backgroundColor: theme.colors.brandTeal, borderRadius: theme.radius.pill, paddingHorizontal: theme.spacing.lg, minHeight: 46, justifyContent: "center" }, backButtonLabel: { color: theme.colors.white, fontWeight: "800" },
  addedToast: { position: "absolute", right: 93, bottom: 39, flexDirection: "row", alignItems: "center", gap: 7, backgroundColor: theme.colors.bodyInk, borderRadius: 20, paddingHorizontal: 13, minHeight: 40, shadowColor: theme.colors.nearBlack, shadowOpacity: .18, shadowRadius: 8, elevation: 5 }, addedToastCheck: { color: theme.colors.rushAmber, fontWeight: "900", fontSize: 16 }, addedToastText: { color: theme.colors.white, maxWidth: 160, fontSize: 12, fontWeight: "800" }, cartMotion: { position: "absolute", right: 20, bottom: 24 }, cartButton: { width: 60, height: 60, borderRadius: 30, backgroundColor: theme.colors.brandTeal, alignItems: "center", justifyContent: "center", shadowColor: theme.colors.nearBlack, shadowOpacity: 0.25, shadowRadius: 12, elevation: 6 }, cartIcon: { color: theme.colors.white, fontSize: 27, fontWeight: "900" }, cartBadge: { position: "absolute", right: -2, top: -3, minWidth: 21, height: 21, borderRadius: 11, paddingHorizontal: 4, backgroundColor: theme.colors.rushAmber, alignItems: "center", justifyContent: "center" }, cartBadgeText: { color: theme.colors.nearBlack, fontSize: 11, fontWeight: "900" },
  cartOverlay: { flex: 1, backgroundColor: "rgba(8,35,39,0.42)", justifyContent: "flex-end" }, cartSheet: { maxHeight: "78%", backgroundColor: theme.colors.white, borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: theme.spacing.lg, paddingBottom: 26 }, cartHandle: { alignSelf: "center", width: 38, height: 4, borderRadius: 2, backgroundColor: theme.colors.line, marginBottom: theme.spacing.md }, cartHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: theme.spacing.md }, cartTitle: { color: theme.colors.bodyInk, fontSize: 23, fontWeight: "900" }, cartSub: { color: theme.colors.muted, fontSize: 13, marginTop: 3 }, close: { color: theme.colors.brandTeal, fontSize: 30, lineHeight: 32 }, cartLines: { maxHeight: 310 }, cartLine: { minHeight: 62, borderBottomWidth: 1, borderBottomColor: theme.colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }, cartCopy: { flex: 1 }, cartItem: { color: theme.colors.bodyInk, fontSize: 14, fontWeight: "800" }, cartPrice: { color: theme.colors.muted, fontSize: 12, marginTop: 3 }, quantity: { flexDirection: "row", alignItems: "center", gap: 12 }, qtyButton: { color: theme.colors.brandTeal, fontSize: 24, fontWeight: "700" }, qty: { color: theme.colors.bodyInk, fontSize: 15, minWidth: 16, textAlign: "center", fontWeight: "800" }, emptyCart: { color: theme.colors.muted, textAlign: "center", paddingVertical: 40 }, orderMessage: { color: theme.colors.brandTeal, fontSize: 13, fontWeight: "700", marginTop: theme.spacing.sm }, cartFooter: { borderTopWidth: 1, borderTopColor: theme.colors.line, paddingTop: theme.spacing.md, marginTop: theme.spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }, cartTotalLabel: { color: theme.colors.muted, fontSize: 12, fontWeight: "700" }, cartTotal: { color: theme.colors.bodyInk, fontSize: 19, fontWeight: "900", marginTop: 2 }, checkout: { minHeight: 48, paddingHorizontal: 22, borderRadius: theme.radius.pill, backgroundColor: theme.colors.rushAmber, alignItems: "center", justifyContent: "center" }, checkoutDisabled: { opacity: 0.45 }, checkoutLabel: { color: theme.colors.nearBlack, fontSize: 15, fontWeight: "900" },
});
