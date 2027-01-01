# Customer App (Expo / React Native / iPhone PWA)

The same Expo Router customer application builds for Android, iOS, and the installable web app at `/gofoodie/customer/`. The web build uses browser geolocation and opens the restaurant location in Maps; native builds retain the interactive map.

Run `pnpm --filter @go-foodie/customer build:pwa` to export the production web bundle into `apps/customer/dist-pwa`. This command disables demo mode and removes the test phone from the public build environment.

The Go Foodie customer app never presents an unconfirmed delivery state as completed; queued work remains visibly pending until the server confirms it.
