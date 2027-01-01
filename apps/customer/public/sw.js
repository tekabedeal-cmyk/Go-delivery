const CACHE_NAME = "gofoodie-customer-pwa-v2";
const BASE = new URL(self.registration.scope);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll([
    new URL("manifest.webmanifest", BASE).href,
    new URL("icons/gofoodie-192.png", BASE).href,
    new URL("icons/gofoodie-512.png", BASE).href,
  ])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith("gofoodie-customer-pwa-") && key !== CACHE_NAME).map((key) => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== BASE.origin || !url.pathname.startsWith(BASE.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then(async (response) => {
      if (response.ok) void caches.open(CACHE_NAME).then((cache) => cache.put(new URL("./", BASE).href, response.clone()));
      return response;
    }).catch(async () => (await caches.match(request)) ?? (await caches.match(new URL("./", BASE).href)) ?? Response.error()));
    return;
  }

  if (["script", "style", "image", "font"].includes(request.destination)) {
    event.respondWith(caches.match(request).then(async (cached) => {
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) void caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
      return response;
    }));
  }
});
