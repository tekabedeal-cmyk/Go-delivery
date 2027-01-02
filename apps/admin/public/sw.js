const CACHE_PREFIX = "gofoodie-admin-shell-";
const CACHE_NAME = `${CACHE_PREFIX}v1`;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.add(new URL("offline.html", self.registration.scope));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const basePath = new URL(self.registration.scope).pathname;
  if (url.origin !== self.location.origin) return;

  // Only hashed Next.js build assets are cached. API calls, authenticated
  // pages, and customer or driver data always go to the server.
  if (url.pathname.startsWith(`${basePath}_next/static/`)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      const network = fetch(request).then((response) => {
        if (response.ok) void cache.put(request, response.clone());
        return response;
      });
      return cached ?? network;
    })());
    return;
  }

  if (request.mode === "navigate" && url.pathname.startsWith(basePath)) {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(new URL("offline.html", self.registration.scope))) ?? Response.error();
    }));
  }
});
