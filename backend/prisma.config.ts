import "dotenv/config";

import { defineConfig } from "prisma/config";

/**
 * Prisma CLI configuration (replaces the deprecated `package.json#prisma`
 * block — that location is removed in Prisma 7). Keeps the same schema path
 * and the same seed command `pnpm db:seed` has always run.
 *
 * `dotenv/config` is explicit because a prisma.config.ts switches the CLI
 * off its implicit `.env` loading; backend/.env stays the local source of
 * DATABASE_URL exactly as before.
 */
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    seed: "tsx prisma/seed.ts",
  },
});
