import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const result = spawnSync(command, ["exec", "expo", "export", "--platform", "web", "--output-dir", "dist-pwa"], {
  cwd: appDir,
  stdio: "inherit",
  env: { ...process.env, EXPO_PUBLIC_DEMO_MODE: "false", EXPO_PUBLIC_TEST_CUSTOMER_PHONE: "" },
});

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

await import("./finish-pwa.mjs");
