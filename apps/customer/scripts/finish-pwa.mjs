import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const outputDir = join(import.meta.dirname, "..", "dist-pwa");
const indexPath = join(outputDir, "index.html");
let html = await readFile(indexPath, "utf8");
const tags = [
  '<meta name="description" content="Order Go Foodie favorites and track delivery in Addis Ababa." />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
  '<meta name="apple-mobile-web-app-title" content="Go Foodie" />',
  '<link rel="manifest" href="/gofoodie/customer/manifest.webmanifest" />',
  '<link rel="apple-touch-icon" href="/gofoodie/customer/apple-touch-icon.png" />',
];
for (const tag of tags) {
  const key = tag.match(/(?:name|rel)="([^"]+)"/)?.[1];
  if (key && !html.includes(key)) html = html.replace("</head>", `    ${tag}\n  </head>`);
}
await writeFile(indexPath, html);
