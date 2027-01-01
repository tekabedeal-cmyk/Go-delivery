# Decisions

## Host the customer PWA on the GoFoodie API origin

The customer PWA is hosted at `/gofoodie/customer/` on the existing HTTPS VPS origin. The existing `/gofoodie/` Caddy route strips its prefix and forwards the request to the GoFoodie API, which serves the static customer bundle at `/customer/`. This keeps the customer app separate from the MEEKAS root site and avoids a second domain, TLS endpoint, or cross-origin API setup.

Only the app shell and static assets are cached by the service worker. API, sign-in, order, and payment traffic remain network requests.
