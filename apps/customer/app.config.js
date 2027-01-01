/**
 * Native Google Maps keys must be injected when the Android development or
 * production binary is built. They are intentionally not EXPO_PUBLIC values.
 * The key is still visible in the native app, so restrict it to this Android
 * package, its SHA-1 signing certificate, and Maps SDK for Android.
 */
const googleMapsApiKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;

module.exports = () => ({
  expo: {
    name: "Go Foodie",
    slug: "go-foodie-customer",
    version: "1.0.0",
    orientation: "portrait",
    scheme: "gofoodie",
    userInterfaceStyle: "light",
    // Keep the production APK compatible with Android 9-era devices while
    // native dependencies are validated against the new architecture.
    newArchEnabled: false,
    backgroundColor: "#7A3F1C",
    icon: "./assets/gofoodie-app-icon.png",
    ios: {
      bundleIdentifier: "et.gofoodie.customer",
      buildNumber: "1",
      supportsTablet: false,
    },
    android: {
      package: "et.gofoodie.customer",
    },
    web: {
      bundler: "metro",
      output: "single",
      name: "Go Foodie",
      shortName: "Go Foodie",
      themeColor: "#7A3F1C",
      backgroundColor: "#FFFFFF",
    },
    experiments: {
      baseUrl: "/gofoodie/customer",
    },
    plugins: [
      "expo-router",
      "expo-status-bar",
      "expo-secure-store",
      [
        "expo-location",
        {
          locationWhenInUsePermission: "Go Foodie uses your location to automatically set your delivery address.",
        },
      ],
      [
        "expo-image-picker",
        {
          photosPermission: "Go Foodie needs access to your photos so you can attach your payment receipt.",
        },
      ],
      ...(googleMapsApiKey
        ? [["react-native-maps", { androidGoogleMapsApiKey: googleMapsApiKey }]]
        : []),
    ],
    extra: {
      router: { asyncRoutes: { web: true } },
      eas: { projectId: "71d89dce-0675-4635-97e1-bc3f54ec6291" },
    },
  },
});
