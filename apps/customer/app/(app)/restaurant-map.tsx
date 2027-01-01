import { useRouter } from "expo-router";
import React from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE, type LatLng, type Region } from "react-native-maps";

import { ApiError, getRoutePreview, type RoutePreview } from "../../src/api/client";
import { restaurants, type RestaurantPreview } from "../../src/food/mock-data";
import { theme } from "../../src/theme";

const mappedRestaurants = restaurants.filter(
  (restaurant): restaurant is RestaurantPreview & Required<Pick<RestaurantPreview, "location">> => Boolean(restaurant.location),
);

const restaurantRegion: Region = {
  latitude: 8.8738684,
  longitude: 38.8175828,
  latitudeDelta: 0.012,
  longitudeDelta: 0.012,
};

/** Go Foodie's fixed pickup point. Customer delivery pins remain selected at checkout. */
export default function RestaurantMapScreen() {
  const router = useRouter();
  const [selectedId, setSelectedId] = React.useState(mappedRestaurants[0]?.id);
  const [deliveryPin, setDeliveryPin] = React.useState<LatLng | null>(null);
  const [route, setRoute] = React.useState<RoutePreview | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = React.useState(false);
  const [routeMessage, setRouteMessage] = React.useState<string | null>(null);
  const selected = mappedRestaurants.find((restaurant) => restaurant.id === selectedId) ?? mappedRestaurants[0];

  if (!selected) return null;

  const chooseRestaurant = (id: "go-foodie") => {
    setSelectedId(id);
    setRoute(null);
    setRouteMessage(null);
  };

  const chooseDeliveryPin = (coordinate: LatLng) => {
    setDeliveryPin(coordinate);
    setRoute(null);
    setRouteMessage(null);
  };

  const previewRoute = async () => {
    if (!deliveryPin) return;
    setIsLoadingRoute(true);
    setRouteMessage(null);
    try {
      const response = await getRoutePreview({
        origin: { lat: selected.location.latitude, lng: selected.location.longitude },
        destination: { lat: deliveryPin.latitude, lng: deliveryPin.longitude },
      });
      setRoute(response.data);
    } catch (error) {
      setRoute(null);
      setRouteMessage(
        error instanceof ApiError && error.code === "ROUTES_NOT_CONFIGURED"
          ? "Live route preview will appear once Google Routes is connected."
          : "We could not calculate that route right now. Please try again.",
      );
    } finally {
      setIsLoadingRoute(false);
    }
  };

  const routeCoordinates = route ? decodePolyline(route.encodedPolyline) : [];

  return (
    <View style={styles.screen}>
      <MapView
        style={styles.map}
        initialRegion={restaurantRegion}
        provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
        accessibilityLabel="Map showing the Go Foodie café and restaurant location"
        onPress={(event) => chooseDeliveryPin(event.nativeEvent.coordinate)}
      >
        {mappedRestaurants.map((restaurant) => (
          <Marker
            key={restaurant.id}
            coordinate={{ latitude: restaurant.location.latitude, longitude: restaurant.location.longitude }}
            title={restaurant.name}
            description={restaurant.location.address}
            pinColor={theme.colors.brandTeal}
            onPress={() => chooseRestaurant(restaurant.id)}
          />
        ))}
        {deliveryPin ? <Marker coordinate={deliveryPin} title="Your delivery location" pinColor={theme.colors.brandTeal} /> : null}
        {routeCoordinates.length > 1 ? <Polyline coordinates={routeCoordinates} strokeColor={theme.colors.rushAmber} strokeWidth={5} /> : null}
      </MapView>

      <View style={styles.topLabel} pointerEvents="none"><Text style={styles.topLabelText}>{deliveryPin ? "DELIVERY PIN SET" : "TAP MAP TO SET DELIVERY PIN"}</Text></View>
      <View style={styles.sheet}>
        <View style={styles.handle} />
        <View style={styles.titleRow}><View style={styles.brandDot} /><View style={styles.titleCopy}><Text style={styles.restaurantName}>{selected.name}</Text><Text style={styles.address}>{selected.location.address}</Text></View></View>
        <View style={styles.metaRow}><Text style={styles.meta}>★ {selected.rating}</Text><Text style={styles.metaDivider}>·</Text><Text style={styles.meta}>{selected.eta}</Text><Text style={styles.metaDivider}>·</Text><Text style={styles.meta}>{selected.deliveryFee}</Text></View>
        {route ? <Text style={styles.routeResult}>{formatDistance(route.distanceMeters)} · about {formatDuration(route.durationSeconds)} by road</Text> : null}
        {routeMessage ? <Text style={styles.routeMessage}>{routeMessage}</Text> : null}
        <View style={styles.actions}>
          {deliveryPin ? <Pressable style={[styles.directionsButton, isLoadingRoute && styles.disabledButton]} onPress={() => void previewRoute()} disabled={isLoadingRoute} accessibilityRole="button" accessibilityLabel="Preview driving route"><Text style={styles.directionsLabel}>{isLoadingRoute ? "Calculating…" : "Preview route"}</Text></Pressable> : <Pressable style={styles.directionsButton} onPress={() => void Linking.openURL(selected.location.mapsUrl)} accessibilityRole="link" accessibilityLabel={`Open ${selected.name} in Google Maps`}><Text style={styles.directionsLabel}>Open in Google Maps</Text></Pressable>}
          <Pressable style={styles.menuButton} onPress={() => router.push({ pathname: "/restaurant/[id]", params: { id: selected.id } })} accessibilityRole="button" accessibilityLabel={`View ${selected.name} menu`}><Text style={styles.menuLabel}>View menu</Text></Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.canvas },
  map: { flex: 1 },
  topLabel: { position: "absolute", top: 15, alignSelf: "center", borderRadius: theme.radius.pill, backgroundColor: "rgba(122,63,28,0.93)", paddingHorizontal: 11, paddingVertical: 7 },
  topLabelText: { color: theme.colors.white, fontSize: 9, letterSpacing: 0.85, fontWeight: "900" },
  sheet: { padding: theme.spacing.lg, paddingBottom: theme.spacing.xl, backgroundColor: theme.colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  handle: { alignSelf: "center", width: 34, height: 4, borderRadius: 2, backgroundColor: "#D7E4E5", marginBottom: theme.spacing.md },
  titleRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing.sm },
  brandDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: theme.colors.rushAmber },
  titleCopy: { flex: 1 },
  restaurantName: { color: theme.colors.bodyInk, fontSize: 17, fontWeight: "900" },
  address: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, marginTop: 3 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: theme.spacing.sm },
  meta: { color: theme.colors.brandTeal, fontSize: 12, fontWeight: "800" },
  metaDivider: { color: theme.colors.muted, fontSize: 12 },
  routeResult: { color: theme.colors.bodyInk, fontSize: 13, fontWeight: "900", marginTop: theme.spacing.sm },
  routeMessage: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, marginTop: theme.spacing.sm },
  actions: { flexDirection: "row", gap: theme.spacing.sm, marginTop: theme.spacing.lg },
  directionsButton: { flex: 1.35, minHeight: 48, borderRadius: theme.radius.md, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.brandTeal },
  disabledButton: { opacity: 0.65 },
  directionsLabel: { color: theme.colors.white, fontSize: 13, fontWeight: "900" },
  menuButton: { flex: 1, minHeight: 48, borderRadius: theme.radius.md, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.rushAmber },
  menuLabel: { color: theme.colors.nearBlack, fontSize: 13, fontWeight: "900" },
});

function formatDistance(meters: number): string {
  return meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

/** Google encoded-polyline decoder, kept local so the map needs no extra runtime package. */
function decodePolyline(encoded: string): LatLng[] {
  const coordinates: LatLng[] = [];
  let index = 0;
  let latitude = 0;
  let longitude = 0;
  while (index < encoded.length) {
    const lat = decodeNextValue(encoded, index);
    if (!lat) break;
    index = lat.nextIndex;
    const lng = decodeNextValue(encoded, index);
    if (!lng) break;
    index = lng.nextIndex;
    latitude += lat.value;
    longitude += lng.value;
    coordinates.push({ latitude: latitude / 1e5, longitude: longitude / 1e5 });
  }
  return coordinates;
}

function decodeNextValue(encoded: string, startIndex: number): { value: number; nextIndex: number } | null {
  let result = 0;
  let shift = 0;
  let index = startIndex;
  while (index < encoded.length) {
    const byte = encoded.charCodeAt(index++) - 63;
    result |= (byte & 0x1f) << shift;
    shift += 5;
    if (byte < 0x20) return { value: result & 1 ? ~(result >> 1) : result >> 1, nextIndex: index };
  }
  return null;
}
