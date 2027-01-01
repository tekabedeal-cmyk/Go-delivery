-- Catalog is owned by the business/server; clients never set final food prices.
CREATE TABLE "BusinessMenuItem" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "sourceKey" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "price" INTEGER NOT NULL,
  "isAvailable" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "BusinessMenuItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BusinessMenuItem_businessId_sourceKey_key" ON "BusinessMenuItem"("businessId", "sourceKey");
CREATE INDEX "BusinessMenuItem_businessId_isAvailable_category_idx" ON "BusinessMenuItem"("businessId", "isAvailable", "category");
ALTER TABLE "BusinessMenuItem" ADD CONSTRAINT "BusinessMenuItem_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
