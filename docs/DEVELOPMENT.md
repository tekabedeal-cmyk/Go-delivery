# Development notes

## Customer PWA deployment

The GoFoodie customer web app is built separately with `npm run build:pwa` from the customer app repository. Its deployment base is `/gofoodie/customer/`. On the VPS, Caddy strips the existing `/gofoodie/` prefix before forwarding requests to the GoFoodie API. The API serves the read-only static bundle from `/app/customer-web`, mounted from `/opt/gofoodie/customer-web`.

The PWA service worker caches the app shell and static same-origin assets only. It does not cache API, authentication, order, or payment responses. The web app and API share the same HTTPS origin.
