// §24 C2 (approved): one-time admin seed script. Credentials come from the
// environment only — never hard-coded (§17.1/A8 rules). Idempotent: refuses
// to overwrite an existing admin so rotation happens through the account
// recovery path (§24 C3), not by re-running the seed.
//
// Usage: ADMIN_EMAIL=ops@gofoodie.et ADMIN_PASSWORD='…' pnpm prisma:seed:admin
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PrismaClient, UserRole } from "@prisma/client";

import { hashPassword } from "../src/common/password.util";

/** Load backend/.env when the shell did not provide the variables. */
function loadDotEnv(fileName: string): void {
  // Seed commands run from backend/. Avoid a transpiler-dependent __dirname.
  const envPath = join(process.cwd(), fileName);
  if (!existsSync(envPath)) return;
  for (const raw of readFileSync(envPath, "utf8").split("\n")) {
    const match = /^([A-Za-z0-9_]+)=(.*)$/.exec(raw.trim());
    if (match && !(match[1] as string in process.env)) {
      process.env[match[1] as string] = match[2];
    }
  }
}

async function main(): Promise<void> {
  // Local credentials take precedence without ever entering source control.
  loadDotEnv(".env.local");
  loadDotEnv(".env");
  const email = process.env.PRIMARY_ADMIN_EMAIL ?? process.env.ADMIN_EMAIL;
  const password = process.env.PRIMARY_ADMIN_PASSWORD ?? process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    console.error(
      "Refusing to seed: primary admin credentials must be set in the environment or backend/.env (never hard-coded).",
    );
    process.exit(2);
  }
  if (password.length < 11) {
    console.error("Refusing to seed: primary admin password must be at least 11 characters.");
    process.exit(2);
  }

  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      console.log(`Admin already seeded for ${email} — no changes (one-time script, C2).`);
      return;
    }
    const admin = await prisma.user.create({
      data: {
        role: UserRole.ADMIN,
        email,
        passwordHash: hashPassword(password),
        phone: `admin:${email}`, // admins login by email; phone stays unique (§19.2)
      },
    });
    console.log(`Seeded admin ${email} (id ${admin.id}). Change the password immediately (§24 C6).`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
