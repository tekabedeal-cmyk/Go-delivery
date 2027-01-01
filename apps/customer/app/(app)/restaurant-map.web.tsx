import { useRouter } from "expo-router";
import React from "react";
import { Linking, Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";

import { restaurants } from "../../src/food/mock-data";
import { theme } from "../../src/theme";
import { useDeliveryLocation } from "../../src/location/delivery-location-context";

const restaurant = restaurants.find((item) => item.id === "go-foodie");

/** Web-safe location view; native uses the interactive react-native-maps route. */
export default function RestaurantMapWebScreen() {
  const router = useRouter();
  const { location } = useDeliveryLocation();
  const address = restaurant?.location?.address ?? "Kaliti, Addis Ababa";
  const mapsUrl = restaurant?.location?.mapsUrl ?? "https://maps.google.com/?q=Go+Foodie+Kaliti+Addis+Ababa";

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.mapPanel}>
        <Text style={styles.pin}>⌖</Text>
        <Text style={styles.panelTitle}>Go Foodie Café &amp; Restaurant</Text>
        <Text style={styles.panelAddress}>{address}</Text>
        <Pressable style={styles.mapsButton} onPress={() => void Linking.openURL(mapsUrl)} accessibilityRole="link">
          <Text style={styles.mapsLabel}>Open restaurant in Maps</Text>
        </Pressable>
      </View>
      <View style={styles.deliveryCard}>
        <Text style={styles.deliveryTitle}>Your delivery location</Text>
        <Text style={styles.deliveryAddress}>{location?.address ?? "Your current location is selected during checkout."}</Text>
      </View>
      <Pressable style={styles.menuButton} onPress={() => router.push({ pathname: "/restaurant/[id]", params: { id: "go-foodie" } })} accessibilityRole="button">
        <Text style={styles.menuLabel}>Browse the Go Foodie menu</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#FFF8F1", padding: 20, justifyContent: "center", gap: 16 },
  mapPanel: { minHeight: 250, borderRadius: 24, backgroundColor: "#F2E5D8", alignItems: "center", justifyContent: "center", padding: 24 },
  pin: { color: theme.colors.brandTeal, fontSize: 42, fontWeight: "900" },
  panelTitle: { color: theme.colors.bodyInk, fontSize: 19, fontWeight: "900", textAlign: "center", marginTop: 10 },
  panelAddress: { color: theme.colors.muted, fontSize: 13, textAlign: "center", marginTop: 6 },
  mapsButton: { marginTop: 18, backgroundColor: theme.colors.brandTeal, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 12 },
  mapsLabel: { color: "#FFFFFF", fontWeight: "800" },
  deliveryCard: { backgroundColor: "#FFFFFF", borderRadius: 18, padding: 18 },
  deliveryTitle: { color: theme.colors.bodyInk, fontSize: 15, fontWeight: "900" },
  deliveryAddress: { color: theme.colors.muted, fontSize: 13, marginTop: 6 },
  menuButton: { minHeight: 50, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: theme.colors.rushAmber },
  menuLabel: { color: "#351D11", fontWeight: "900" },
});
