import { Redirect } from "expo-router";
import React, { useEffect, useState } from "react";

import { useAuth } from "../src/auth/auth-context";
import { DeliveryLoadingScreen } from "../src/brand/delivery-loading-screen";

/** §7 screens 1–3: splash resolves to login or home depending on session. */
export default function Index() {
  const { status, retrySessionRestore } = useAuth();
  const [minimumSplashComplete, setMinimumSplashComplete] = useState(false);
  const [exitingSplash, setExitingSplash] = useState(false);
  const [readyToRoute, setReadyToRoute] = useState(false);

  useEffect(() => {
    // Arrival, a short speed-state hold, then exit.
    const timer = setTimeout(() => setMinimumSplashComplete(true), 2600);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!minimumSplashComplete || status === "loading" || status === "error") return;
    setExitingSplash(true);
    const timer = setTimeout(() => setReadyToRoute(true), 500);
    return () => clearTimeout(timer);
  }, [minimumSplashComplete, status]);

  if (status === "loading" || status === "error" || !readyToRoute) {
    return <DeliveryLoadingScreen error={status === "error"} exiting={exitingSplash} onRetry={() => void retrySessionRestore()} />;
  }

  return <Redirect href={status === "signedIn" ? "/home" : "/login"} />;
}
