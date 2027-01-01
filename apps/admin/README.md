# Admin / Operations Dashboard (Next.js)

Status: Phase 0 placeholder — build starts after backend foundation (ROADMAP Phase 4).

Go Foodie operations uses four permission classes: View, Edit, Operational, and Sensitive. Sensitive actions require a reason and audit record; personally identifiable data is masked by default.

## Product analytics

PostHog (`posthog-js`, `lib/analytics.ts`) captures the ops journey — sign-in, pageviews, zone/pricing/incident/driver-approval actions — and identifies admins by opaque user id. Capture starts only after an admin accepts the in-dashboard consent prompt. Put the project key in `apps/admin/.env.local` (Next inlines `NEXT_PUBLIC_*` at build time):

```
NEXT_PUBLIC_POSTHOG_KEY=phc_your_project_key
NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

With no key, analytics is a silent no-op. Events carry ids and roles only — no names, emails, phones or delivery data (§14.1).
