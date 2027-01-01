# Decisions

## Host the customer PWA on the GoFoodie API origin

The customer PWA is hosted at `/gofoodie/customer/` on the existing HTTPS VPS origin. The existing `/gofoodie/` Caddy route strips its prefix and forwards the request to the GoFoodie API, which serves the static customer bundle at `/customer/`. This keeps the customer app separate from the MEEKAS root site and avoids a second domain, TLS endpoint, or cross-origin API setup.

Only the app shell and static assets are cached by the service worker. API, sign-in, order, and payment traffic remain network requests.

## Build the PWA from the Expo customer app

The installable web app must use `apps/customer`, which contains the full current customer flow and four-second branded startup screen. The older Google AI Studio `go-ai-studio` project is not the source for the iPhone PWA. Export with the `build:pwa` script so production demo settings are disabled and Expo assets resolve under `/gofoodie/customer/`.
