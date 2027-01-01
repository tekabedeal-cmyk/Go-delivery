// Prisma seed — owner-approved MVP values (§12, round 6; §24 A1/A2, B1/B2/F13; A5 round 9).
// Money = integer cents ETB (§19.1). Idempotent: safe to re-run.
// Zones (§13) are intentionally NOT seeded — polygons are drawn by admin (§9.1.11).
// Admin user seed (§24 C2) is a separate one-time script at Phase 1 (auth skeleton).
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/** §24 A1 (owner-approved round 6): category multipliers. */
const CATEGORIES = [
  { code: "food", name: "Food", pricingMultiplier: 1.0 },
  { code: "document", name: "Document", pricingMultiplier: 1.0 },
  { code: "parcel", name: "Parcel", pricingMultiplier: 1.2 },
  { code: "store_item", name: "Store item", pricingMultiplier: 1.2 },
  { code: "other_perishable", name: "Other / perishable", pricingMultiplier: 1.5 },
];

/** §24 A1 (owner-approved round 6): one global active rule — integer cents ETB. */
const GLOBAL_RULE = {
  baseFee: 10_000, // 100 ETB
  perKmFee: 1_800, // 18 ETB/km
  minFee: 12_000, // 120 ETB minimum total
};

/** Admin-editable runtime settings (§19 AppSetting) — changeable without code changes. */
const SETTINGS: { key: string; valueJson: string | number | boolean | object; description: string }[] = [
  { key: "assignment.offerTimeoutSec", valueJson: 60, description: "§24 B1 (approved r5): server-side offer timer" },
  { key: "assignment.maxAttemptsPerCycle", valueJson: 3, description: "§24 B2 (approved r5): distinct drivers per attempt-cycle" },
  { key: "assignment.escalation", valueJson: "immediate", description: "§24 B3 (approved r5): watchdog alert fires on exhaustion" },
  { key: "delivery.autoCompleteHours", valueJson: 24, description: "§24 A6 (approved r1): DELIVERED->COMPLETED timer" },
  { key: "gps.intervalSeconds", valueJson: 10, description: "§24 F13 (approved r5): active-delivery GPS interval (5-15s range)" },
  { key: "pricing.waitingFeePerMinCents", valueJson: 200, description: "§24 A2 (approved r6): 2 ETB/min waiting fee" },
  { key: "pricing.waitingGraceMin", valueJson: 5, description: "§24 A2: 5-minute grace at pickup" },
  { key: "pricing.nightSurchargeBps", valueJson: 2500, description: "§24 A2: 25% night surcharge, basis points" },
  { key: "pricing.nightWindow", valueJson: { start: "21:00", end: "06:00", tz: "Africa/Addis_Ababa" }, description: "§24 A2: 21:00-06:00" },
  { key: "sms.testMode", valueJson: true, description: "§24 A8: dev/test OTP logged, never sent - set false in production" },
  { key: "settlement.driverSharePct", valueJson: 70, description: "§24 A5 (approved r9): driver keeps 70% of finalPrice, platform 30%" },
  { key: "settlement.waitingFeeToDriverPct", valueJson: 100, description: "§24 A5 (r9): waiting fee accrues 100% to the driver" },
  { key: "settlement.failedAttemptFeeCents", valueJson: 5000, description: "§24 A5 (r9): flat 50 ETB attempt fee after pickup; pre-pickup = 0" },
  // §24 B4 (approved r5): stale-driver timeout deliberately NOT seeded - ops sets it at deploy.
];

async function main(): Promise<void> {
  for (const c of CATEGORIES) {
    await prisma.deliveryCategory.upsert({ where: { code: c.code }, update: c, create: c });
  }

  const ruleCount = await prisma.pricingRule.count();
  if (ruleCount === 0) {
    await prisma.pricingRule.create({ data: { ...GLOBAL_RULE, effectiveFrom: new Date(), isActive: true } });
  }

  for (const s of SETTINGS) {
    const data = { valueJson: s.valueJson, description: s.description };
    await prisma.appSetting.upsert({ where: { key: s.key }, update: data, create: { key: s.key, ...data } });
  }

  console.log(`Seed complete: ${CATEGORIES.length} categories, ${ruleCount === 0 ? 1 : 0} new pricing rule, ${SETTINGS.length} settings.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
