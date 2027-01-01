import { describe, expect, it } from "vitest";

import { hashPassword, verifyPassword } from "./password.util";

describe("password hashing (§15.2, C2)", () => {
  it("round-trips the correct password", () => {
    const stored = hashPassword("correct horse battery staple 42");
    expect(verifyPassword("correct horse battery staple 42", stored)).toBe(true);
  });

  it("rejects a wrong password", () => {
    const stored = hashPassword("correct horse battery staple 42");
    expect(verifyPassword("correct horse battery stapl", stored)).toBe(false);
  });

  it("salts every hash (same password → different storage)", () => {
    const a = hashPassword("same-password-1234567890");
    const b = hashPassword("same-password-1234567890");
    expect(a).not.toBe(b);
    expect(verifyPassword("same-password-1234567890", a)).toBe(true);
    expect(verifyPassword("same-password-1234567890", b)).toBe(true);
  });

  it("fails closed on malformed stored values", () => {
    expect(verifyPassword("anything", "")).toBe(false);
    expect(verifyPassword("anything", "nocolon")).toBe(false);
    expect(verifyPassword("anything", "salt:")).toBe(false);
    expect(verifyPassword("anything", ":hash")).toBe(false);
    expect(verifyPassword("anything", "salt:zz")).toBe(false);
  });
});
