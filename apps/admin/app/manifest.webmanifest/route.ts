import { NextResponse } from "next/server";

const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "");

export function GET() {
  return NextResponse.json(
    {
      id: `${basePath}/`,
      name: "Go Foodie Operations Dashboard",
      short_name: "Go Foodie Ops",
      description: "Go Foodie order, payment, driver, and delivery management.",
      start_url: `${basePath}/`,
      scope: `${basePath}/`,
      display: "standalone",
      orientation: "any",
      background_color: "#fff9f5",
      theme_color: "#ff8500",
      icons: [
        { src: `${basePath}/icons/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
        { src: `${basePath}/icons/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      ],
    },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
