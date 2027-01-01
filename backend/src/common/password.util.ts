import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Password hashing for seeded admin accounts (MVP-SPEC §15.2/§24 C2).
 * scrypt with a per-hash salt; constant-time comparison. No third-party
 * dependency needed for one internal login surface.
 */
const KEY_LENGTH = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, KEY_LENGTH).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const actual = scryptSync(password, salt, KEY_LENGTH);
  const expectedBuf = Buffer.from(expected, "hex");
  if (actual.length !== expectedBuf.length) return false;
  return timingSafeEqual(actual, expectedBuf);
}
