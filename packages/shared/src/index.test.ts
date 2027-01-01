import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  AssignmentSource,
  AssignmentStatus,
  DeliveryStatus,
  DriverStatus,
  IncidentStatus,
  NotificationChannel,
  UserRole,
} from "./index";

/**
 * §19.1/PROPOSAL-v1 §3: these constants are the single source of truth the
 * four codebases import, while `backend/prisma/schema.prisma` is the storage
 * truth. The package README promises they "mirror the schema exactly — keep
 * in sync", so this suite reads the schema and fails on drift in either
 * direction: an enum added/dropped/renamed on one side only is a bug, not a
 * passing build.
 */

function prismaEnums(): Record<string, string[]> {
  // Resolved from the working directory (the package root under
  // `pnpm -r test`) because this package compiles to CommonJS, where
  // `import.meta.url` is not available.
  const candidates = [
    resolve(process.cwd(), "backend/prisma/schema.prisma"),
    resolve(process.cwd(), "../../backend/prisma/schema.prisma"),
  ];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path) throw new Error(`prisma/schema.prisma not found from ${process.cwd()}`);
  const source = readFileSync(path, "utf8");
  const enums: Record<string, string[]> = {};
  for (const match of source.matchAll(/enum\s+(\w+)\s*\{([^}]*)\}/g)) {
    const name = match[1];
    const body = match[2];
    if (!name || !body) continue;
    enums[name] = body
      .split("\n")
      .map((line) => line.replace(/\/\/.*$/, "").trim())
      .filter(Boolean);
  }
  return enums;
}

const SHARED_ENUMS: Record<string, Record<string, string>> = {
  UserRole,
  DeliveryStatus,
  DriverStatus,
  AssignmentStatus,
  AssignmentSource,
  NotificationChannel,
  IncidentStatus,
};

describe("shared enums mirror backend/prisma/schema.prisma (§19.1)", () => {
  const schema = prismaEnums();

  it("reads every enum the schema declares", () => {
    expect(Object.keys(schema).sort()).toEqual(Object.keys(SHARED_ENUMS).sort());
  });

  for (const [name, values] of Object.entries(SHARED_ENUMS)) {
    it(`${name} matches the schema exactly`, () => {
      expect(Object.keys(values).sort()).toEqual([...(schema[name] ?? [])].sort());
      expect(new Set(Object.values(values)).size).toBe(Object.values(values).length);
    });
  }
});

describe("§10.1 delivery states", () => {
  it("has exactly the 12 states of the state machine", () => {
    expect(Object.keys(DeliveryStatus)).toHaveLength(12);
    expect(new Set(Object.values(DeliveryStatus)).size).toBe(12);
  });

  it("PROBLEM is not a status — it is the Delivery.problemFlag overlay (B12)", () => {
    expect(Object.values(DeliveryStatus)).not.toContain("PROBLEM");
  });

  it("keeps the three terminal states distinct from the active ones", () => {
    for (const terminal of ["COMPLETED", "CANCELLED", "FAILED"] as const) {
      expect(DeliveryStatus[terminal]).toBe(terminal);
    }
    expect(DeliveryStatus.DRIVER_ASSIGNED).toBe("DRIVER_ASSIGNED");
  });
});

describe("§19.2 supporting enums", () => {
  it("exposes the three roles the §15.5 permission matrix keys on", () => {
    expect(Object.values(UserRole).sort()).toEqual(["ADMIN", "CUSTOMER", "DRIVER"]);
  });

  it("keeps offer status on the assignment, separate from delivery status (round 4)", () => {
    expect(Object.values(AssignmentStatus)).toEqual(
      expect.arrayContaining(["OFFERED", "ACCEPTED", "DECLINED", "EXPIRED"]),
    );
    for (const value of Object.values(AssignmentStatus)) {
      expect(Object.values(DeliveryStatus)).not.toContain(value);
    }
  });

  it("marks in-app as a notification channel (§16 durable source of truth)", () => {
    expect(Object.values(NotificationChannel)).toEqual(["IN_APP", "PUSH", "SMS"]);
  });

  it("keeps incidents at OPEN/RESOLVED (§9.1.15)", () => {
    expect(Object.values(IncidentStatus).sort()).toEqual(["OPEN", "RESOLVED"]);
  });
});
