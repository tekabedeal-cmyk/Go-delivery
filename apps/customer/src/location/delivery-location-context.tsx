import * as Location from "expo-location";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { useAuth } from "../auth/auth-context";

export type DeliveryLocation = { address: string; lat: number; lng: number };
type DeliveryLocationContextValue = { location: DeliveryLocation | null; loading: boolean; error: string | null; refresh: () => Promise<void> };
const DeliveryLocationContext = createContext<DeliveryLocationContextValue | null>(null);

/** Asks once at first signed-in use. Orders only refresh an already-authorized GPS fix. */
export function DeliveryLocationProvider({ children }: { children: React.ReactNode }) {
  const { status } = useAuth(); const [location, setLocation] = useState<DeliveryLocation | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState<string | null>(null);
  const readCurrentLocation = useCallback(async (): Promise<void> => { setLoading(true); setError(null); try { const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }); const { latitude, longitude } = position.coords; const places = await Location.reverseGeocodeAsync({ latitude, longitude }); const place = places[0]; const address = place ? [place.name, place.street, place.district, place.city].filter(Boolean).join(", ") : "Current location"; setLocation({ address: address || "Current location", lat: latitude, lng: longitude }); } catch { setError("We could not refresh your current location. Check GPS and try again."); } finally { setLoading(false); } }, []);
  const refresh = useCallback(async (): Promise<void> => { const permission = await Location.getForegroundPermissionsAsync(); if (!permission.granted) { setLocation(null); setError("Location permission is off. Enable it in your phone settings to order."); return; } await readCurrentLocation(); }, [readCurrentLocation]);
  useEffect(() => { if (status !== "signedIn") return; void (async () => { const permission = await Location.getForegroundPermissionsAsync(); const result = permission.granted ? permission : await Location.requestForegroundPermissionsAsync(); if (!result.granted) { setError("Location permission is needed to deliver your order."); return; } await readCurrentLocation(); })(); }, [status, readCurrentLocation]);
  const value = useMemo(() => ({ location, loading, error, refresh }), [location, loading, error, refresh]);
  return <DeliveryLocationContext.Provider value={value}>{children}</DeliveryLocationContext.Provider>;
}
export function useDeliveryLocation(): DeliveryLocationContextValue { const context = useContext(DeliveryLocationContext); if (!context) throw new Error("useDeliveryLocation must be used within DeliveryLocationProvider"); return context; }
