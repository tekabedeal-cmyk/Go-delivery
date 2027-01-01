import { defineConfig } from "vitest/config";

// Unit tests cover pure modules only (api client, presentation helpers).
// React Native component tests land with the Phase-2 client test pass.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
  },
});
