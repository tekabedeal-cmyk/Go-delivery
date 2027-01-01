import type { NextConfig } from "next";

/**
 * The dashboard is same-origin with the API: /api/v1/* is rewritten to the
 * Nest backend, so the browser never makes a cross-origin call and the API's
 * CORS policy (§17: locked to known origins) needs no dev-time exception.
 *
 * `transpilePackages` compiles the workspace packages that ship TypeScript
 * sources (@go-foodie/design-tokens for the brand tokens, @go-foodie/shared for
 * the role/status enums).
 */
const API_ORIGIN = (process.env.API_ORIGIN ?? "http://localhost:3000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  // Allow staff on the same LAN to use the local dashboard preview.
  allowedDevOrigins: ["192.168.43.147"],
  transpilePackages: ["@go-foodie/design-tokens", "@go-foodie/shared"],
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${API_ORIGIN}/api/v1/:path*` }];
  },
};

export default nextConfig;
