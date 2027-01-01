# Development notes

## Customer PWA deployment

The GoFoodie customer PWA is built from the Expo customer app with `pnpm --filter @go-foodie/customer build:pwa`. The deployment base is `/gofoodie/customer/`. On the VPS, Caddy strips the existing `/gofoodie/` prefix before forwarding requests to the GoFoodie API. The API serves the read-only static bundle from `/app/customer-web`, mounted from `/opt/gofoodie/customer-web`, and falls back to the app shell for client-side routes.

The PWA service worker caches the app shell and static same-origin assets only. It does not cache API, authentication, order, or payment responses. Web builds force demo mode off and omit the test phone value. Native apps retain platform secure token storage; the PWA uses browser storage. The web app and API share the same HTTPS origin.
