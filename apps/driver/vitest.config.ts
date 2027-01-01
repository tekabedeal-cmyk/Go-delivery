import { defineConfig } from "vitest/config";

// Unit tests cover pure modules only (api client, job/offer view-models) —
// the same discipline as the customer app: no react-native imports here.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
  },
});