import { randomBytes } from "node:crypto";

/**
 * UUIDv7 (approved F7) for raw INSERTs that bypass the Prisma client —
 * PostGIS columns are `Unsupported(...)`, so Prisma cannot insert them and
 * their `@default(uuid(7))` never runs. Time-ordered, so raw-inserted rows
 * keep the same key shape as client-inserted ones.
 */
export function uuidV7(now = Date.now()): string {
  const b = randomBytes(16);
  let ts = BigInt(now);
  for (let i = 5; i >= 0; i--) {
    b[i] = Number(ts & 0xffn);
    ts >>= 8n;
  }
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70; // version 7
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
