import { defineConfig } from "vitest/config";

/**
 * The backend's integration specs (app + assignments + state machine) all
 * run against the SAME dev PostgreSQL and assert on genuinely global state —
 * which drivers are online, which zones are active, how a dispatch ranks the
 * whole eligible pool. Running spec files in parallel makes those cross-file
 * invariants racy (one suite's online-driver precondition is another suite's
 * "no eligible driver exists"), so files run sequentially here.
 */
export default defineConfig({
  test: {
    fileParallelism: false,
  },
});