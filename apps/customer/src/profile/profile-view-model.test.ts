import { describe, expect, it } from "vitest";

import type { Me } from "../api/client";
import { FAQ, initials, profileRows, validateName } from "./profile-view-model";

function me(over: Partial<Me> = {}): Me {
  return {
    id: "u1",
    role: "CUSTOMER",
    name: "Abebe Kebede",
    phone: "+251911223344",
    email: null,
    status: "ACTIVE",
    driverStatus: null,
    isOnline: null,
    ...over,
  };
}

describe("validateName mirrors the PATCH /me schema (2–120 chars)", () => {
  it("accepts names inside the server's range", () => {
    expect(validateName("Abebe")).toBeNull();
    expect(validateName(`  ${"A".repeat(120)}  `)).toBeNull();
  });

  it("rejects too short and too long with actionable copy", () => {
    expect(validateName("")).toMatch(/at least 2/);
    expect(validateName("   ")).toMatch(/at least 2/);
    expect(validateName("A")).toMatch(/at least 2/);
    expect(validateName("A".repeat(121))).toMatch(/under 120/);
  });

  it("does not invent a rule the server does not enforce (letters/symbols ok)", () => {
    expect(validateName("Abebe Kebede-Kebede")).toBeNull();
    expect(validateName("ወልደ ጊዮርጊስ")).toBeNull();
    expect(validateName("O'Neil")).toBeNull();
  });
});

describe("identity rows (§7 screen 20)", () => {
  it("shows name, read-only phone, account type and status", () => {
    const rows = profileRows(me());
    expect(rows).toEqual([
      { label: "Name", value: "Abebe Kebede" },
      { label: "Phone", value: "+251911223344", readOnly: true },
      { label: "Account", value: "Customer" },
      { label: "Status", value: "Active" },
    ]);
  });

  it("says when no name is recorded yet instead of rendering a blank", () => {
    const rows = profileRows(me({ name: null }));
    expect(rows[0]).toEqual({ label: "Name", value: "Not set yet" });
    expect(profileRows(null)).toEqual([]);
  });

  it("labels a driver account as Driver", () => {
    expect(profileRows(me({ role: "DRIVER", driverStatus: "APPROVED" }))[2]?.value).toBe("Driver");
  });
});

describe("initials avatar fallback", () => {
  it("takes up to two initials, or ? when nothing is set", () => {
    expect(initials("Abebe Kebede")).toBe("AK");
    expect(initials("Abebe")).toBe("A");
    expect(initials("  ")).toBe("?");
    expect(initials(null)).toBe("?");
  });
});

describe("FAQ-lite (§7 screen 22)", () => {
  it("is non-empty, unique and every entry carries both parts", () => {
    expect(FAQ.length).toBeGreaterThanOrEqual(4);
    const questions = FAQ.map((f) => f.question);
    expect(new Set(questions).size).toBe(questions.length);
    for (const entry of FAQ) {
      expect(entry.question.length).toBeGreaterThan(3);
      expect(entry.answer.length).toBeGreaterThan(20);
    }
  });

  it("restates only approved behaviour (cancel pre-pickup, COD)", () => {
    const cancel = FAQ.find((f) => f.question.includes("cancel"));
    expect(cancel?.answer).toContain("before pickup");
    const pay = FAQ.find((f) => f.question.includes("pay"));
    expect(pay?.answer).toMatch(/cash on delivery/i);
  });
});
