# Admin / Operations Dashboard (Next.js)

Dashboard routes and the typed API client are included in this workspace. The
VPS deployment serves the dashboard at `/gofoodie-admin`; its server-side
rewrite targets the shared GoFoodie API container.

Dashboard sign-in is PIN-only. The PIN is checked by the API, which issues the
normal short-lived ADMIN session; the browser bundle contains no PIN. Store its
scrypt hash in the backend's private `ADMIN_MASTER_PIN_HASH` environment value.

For local development, run `pnpm --filter @go-foodie/admin dev` from the
workspace root. Production builds use `pnpm --filter @go-foodie/admin build`.

Go Foodie operations uses four permission classes: View, Edit, Operational, and Sensitive. Sensitive actions require a reason and audit record; personally identifiable data is masked by default.

## Product analytics

PostHog (`posthog-js`, `lib/analytics.ts`) captures the ops journey — sign-in, pageviews, zone/pricing/incident/driver-approval actions — and identifies admins by opaque user id. Capture starts only after an admin accepts the in-dashboard consent prompt. Put the project key in `apps/admin/.env.local` (Next inlines `NEXT_PUBLIC_*` at build time):

```
NEXT_PUBLIC_POSTHOG_KEY=phc_your_project_key
NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

With no key, analytics is a silent no-op. Events carry ids and roles only — no names, emails, phones or delivery data (§14.1).
