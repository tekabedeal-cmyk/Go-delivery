import * as Location from "expo-location";
import React, { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";

import type { Delivery, GeoPoint } from "../api/client";
import { theme } from "../theme";

type Focus = "pickup" | "dropoff" | "none" | null;

function point(value: GeoPoint): GeoPoint {
  return {
    lat: Math.max(-90, Math.min(90, value.lat)),
    lng: Math.max(-180, Math.min(180, value.lng)),
  };
}

type TestStart = { point: GeoPoint; label: string };

function mapDocument(delivery: Delivery, driver: GeoPoint | null, testStart?: TestStart): string {
  const payload = JSON.stringify({
    pickup: point(delivery.pickup.point),
    dropoff: point(delivery.dropoff.point),
    driver: driver ? point(driver) : null,
    testStart: testStart ? { point: point(testStart.point), label: testStart.label } : null,
  }).replace(/</g, "\\u003c");

  return `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>html,body,#map{height:100%;margin:0;background:#0b1220}.leaflet-control-attribution{font:10px system-ui}.pin{border-radius:99px;padding:5px 8px;font:700 11px system-ui;color:#fff;white-space:nowrap;box-shadow:0 2px 7px #0008}.pickup{background:#121c2a}.dropoff{background:#e9a800}.rider{background:#35c8e8;color:#07111c}</style>
</head><body><div id="map"></div><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script>
const data=${payload}; const map=L.map('map',{zoomControl:false,attributionControl:true});
L.control.zoom({position:'bottomright'}).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(map);
const icon=(label,kind)=>L.divIcon({className:'',html:'<div class="pin '+kind+'">'+label+'</div>',iconSize:null,iconAnchor:[36,15]});
const pickup=L.marker([data.pickup.lat,data.pickup.lng],{icon:icon('PICKUP','pickup')}).addTo(map);
const dropoff=L.marker([data.dropoff.lat,data.dropoff.lng],{icon:icon('DROP-OFF','dropoff')}).addTo(map);
const line=L.polyline([[data.pickup.lat,data.pickup.lng],[data.dropoff.lat,data.dropoff.lng]],{color:'#35c8e8',weight:4,dashArray:'8 8',opacity:.9}).addTo(map);
const bounds=line.getBounds(); if(data.testStart){const start=L.marker([data.testStart.point.lat,data.testStart.point.lng],{icon:icon('START','rider')}).addTo(map);start.bindTooltip(data.testStart.label);bounds.extend(start.getLatLng())}; if(data.driver){const rider=L.marker([data.driver.lat,data.driver.lng],{icon:icon('YOU','rider')}).addTo(map);bounds.extend(rider.getLatLng())}; map.fitBounds(bounds,{padding:[26,26],maxZoom:15});
</script></body></html>`;
}

/**
 * Key-free active-delivery map. It uses Leaflet plus standard OpenStreetMap
 * tiles for normal interactive viewing only; attribution remains visible and
 * no tiles are preloaded or stored for offline use.
 */
export function DeliveryMap({ delivery, focus, testStart }: { delivery: Delivery; focus: Focus; testStart?: TestStart }) {
  const [driverPoint, setDriverPoint] = useState<GeoPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const source = useMemo(() => mapDocument(delivery, driverPoint, testStart), [delivery, driverPoint, testStart]);

  async function locate(): Promise<void> {
    setLocating(true);
    setLocationNote(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setLocationNote("Location is off. Pickup and drop-off remain available on the map.");
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setDriverPoint({ lat: position.coords.latitude, lng: position.coords.longitude });
    } catch {
      setLocationNote("We couldn't get your location. Check your signal and try again.");
    } finally {
      setLocating(false);
    }
  }

  return (
    <View style={[styles.card, focus === "pickup" && styles.pickupFocus, focus === "dropoff" && styles.dropoffFocus]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.kicker}>DELIVERY MAP</Text>
          <Text style={styles.title}>{focus === "dropoff" ? "Head to the customer" : "Head to pickup"}</Text>
        </View>
        <View style={styles.legend}><Text style={styles.legendText}>● Pickup</Text><Text style={styles.legendText}>● Drop-off</Text>{testStart ? <Text style={styles.legendText}>● Start</Text> : null}</View>
      </View>
      <View style={styles.mapFrame}>
        <WebView
          source={{ html: source }}
          originWhitelist={["*"]}
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          scrollEnabled={false}
          accessibilityLabel="Map showing pickup and drop-off locations"
        />
      </View>
      <View style={styles.footer}>
        <Text style={styles.attribution}>© OpenStreetMap contributors</Text>
        <Pressable style={[styles.locate, locating && styles.locateDisabled]} onPress={() => void locate()} disabled={locating} accessibilityRole="button" accessibilityLabel="Show my location on the map">
          {locating ? <ActivityIndicator size="small" color={theme.colors.brandTeal} /> : <Text style={styles.locateText}>{driverPoint ? "Update my location" : "Show my location"}</Text>}
        </Pressable>
      </View>
      {locationNote ? <Text style={styles.note}>{locationNote}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: theme.colors.driverLine, borderRadius: theme.radius.lg, overflow: "hidden", backgroundColor: theme.colors.driverSurface },
  pickupFocus: { borderColor: theme.colors.driverCyan, borderWidth: 2 },
  dropoffFocus: { borderColor: theme.colors.rushAmber, borderWidth: 2 },
  header: { flexDirection: "row", justifyContent: "space-between", gap: 12, padding: 14, alignItems: "center" },
  kicker: { color: theme.colors.driverCyan, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  title: { color: theme.colors.driverText, fontSize: 16, fontWeight: "800", marginTop: 3 },
  legend: { alignItems: "flex-end", gap: 2 },
  legendText: { color: theme.colors.driverMuted, fontSize: 10, fontWeight: "700" },
  mapFrame: { height: 230, backgroundColor: theme.colors.driverBackground },
  footer: { padding: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  attribution: { color: theme.colors.driverMuted, fontSize: 10, flex: 1 },
  locate: { minHeight: 38, paddingHorizontal: 12, borderRadius: theme.radius.sm, borderWidth: 1, borderColor: theme.colors.driverCyan, justifyContent: "center" },
  locateDisabled: { opacity: 0.6 },
  locateText: { color: theme.colors.driverCyan, fontSize: 12, fontWeight: "800" },
  note: { paddingHorizontal: 12, paddingBottom: 12, color: "#8A6D3B", fontSize: 12, lineHeight: 17 },
});
