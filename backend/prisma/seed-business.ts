/** Local Phase One BWA tenant. Credentials come from environment, never source. */
import { PrismaClient, UserRole } from "@prisma/client";
import { hashPassword } from "../src/common/password.util";
import { goFoodieMenu } from "../../apps/customer/src/food/go-foodie-menu";

const prisma = new PrismaClient();
const email = process.env.GO_FOODIE_BWA_EMAIL;
const password = process.env.GO_FOODIE_BWA_PASSWORD;
const hasConfiguredCredentials = Boolean(email && password && password.length >= 11);
if ((email || password) && !hasConfiguredCredentials) {
  throw new Error("Configure both GO_FOODIE_BWA_EMAIL and an 11+ character GO_FOODIE_BWA_PASSWORD, or neither when only synchronizing an existing catalogue.");
}

async function main(): Promise<void> {
  const business = await prisma.business.upsert({
    where: { slug: "go-foodie" },
    update: { name: "Go Foodie Café & Restaurant", address: "Go Foodie Café & Restaurant, Kaliti, Addis Ababa", phone: "+251911000001", latitude: 8.8709479, longitude: 38.8111549, accentColor: "#7A3F1C", isActive: true },
    create: { name: "Go Foodie Café & Restaurant", slug: "go-foodie", address: "Go Foodie Café & Restaurant, Kaliti, Addis Ababa", phone: "+251911000001", latitude: 8.8709479, longitude: 38.8111549, accentColor: "#7A3F1C" },
  });
  // Local databases can already contain the fixed kitchen phone under a
  // previous email. Reuse it rather than failing before the menu is seeded.
  const existingUser = hasConfiguredCredentials
    ? await prisma.user.findFirst({ where: { OR: [{ email: email! }, { phone: "+251911000004" }] } })
    : await prisma.user.findFirst({ where: { businessMemberships: { some: { businessId: business.id } } } });
  const user = hasConfiguredCredentials
    ? existingUser
      ? await prisma.user.update({ where: { id: existingUser.id }, data: { email: email!, role: UserRole.BUSINESS, passwordHash: hashPassword(password!), status: "ACTIVE" } })
      : await prisma.user.create({ data: { email: email!, phone: "+251911000004", role: UserRole.BUSINESS, passwordHash: hashPassword(password!) } })
    : existingUser;
  if (!user) throw new Error("No existing Go Foodie business owner was found. Configure business credentials before the first seed.");
  await prisma.businessMember.upsert({ where: { businessId_userId: { businessId: business.id, userId: user.id } }, update: { role: "OWNER" }, create: { businessId: business.id, userId: user.id, role: "OWNER" } });
  // The printed menu is the source of truth. Hide obsolete imported rows
  // before reactivating the current food catalogue.
  await prisma.businessMenuItem.updateMany({ where: { businessId: business.id }, data: { isAvailable: false } });
  for (const item of goFoodieMenu) {
    if (item.price === undefined || item.priceNeedsConfirmation) continue;
    await prisma.businessMenuItem.upsert({
      where: { businessId_sourceKey: { businessId: business.id, sourceKey: item.id } },
      update: { category: item.category, name: item.name, price: Math.round(item.price * 100), isAvailable: true },
      create: { businessId: business.id, sourceKey: item.id, category: item.category, name: item.name, price: Math.round(item.price * 100) },
    });
  }
  console.log(`Business tenant ready: ${business.slug}`);
}
void main().finally(() => prisma.$disconnect());
