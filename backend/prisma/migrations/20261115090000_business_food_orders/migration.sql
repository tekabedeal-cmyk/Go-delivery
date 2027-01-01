-- Multi-tenant Business Web App and restaurant-order lifecycle.
CREATE TYPE "FoodOrderStatus" AS ENUM ('SUBMITTED', 'ACCEPTED', 'PREPARING', 'READY_FOR_RIDER', 'HANDED_OVER', 'REJECTED', 'CANCELLED');
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'BUSINESS';

CREATE TABLE "Business" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "logoUrl" TEXT,
  "accentColor" TEXT DEFAULT '#123B35',
  "address" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "latitude" DECIMAL(10,7) NOT NULL,
  "longitude" DECIMAL(10,7) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Business_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Business_slug_key" ON "Business"("slug");

CREATE TABLE "BusinessMember" (
  "businessId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'OWNER',
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BusinessMember_pkey" PRIMARY KEY ("businessId", "userId")
);
CREATE INDEX "BusinessMember_userId_idx" ON "BusinessMember"("userId");
ALTER TABLE "BusinessMember" ADD CONSTRAINT "BusinessMember_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BusinessMember" ADD CONSTRAINT "BusinessMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "FoodOrder" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "status" "FoodOrderStatus" NOT NULL DEFAULT 'SUBMITTED',
  "dropoffSnapshot" JSONB NOT NULL,
  "customerNote" TEXT,
  "subtotal" INTEGER NOT NULL,
  "deliveryFee" INTEGER NOT NULL DEFAULT 0,
  "total" INTEGER NOT NULL,
  "acceptedAt" TIMESTAMPTZ(6),
  "readyAt" TIMESTAMPTZ(6),
  "rejectedAt" TIMESTAMPTZ(6),
  "rejectionReason" TEXT,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "FoodOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FoodOrder_code_key" ON "FoodOrder"("code");
CREATE INDEX "FoodOrder_businessId_status_createdAt_idx" ON "FoodOrder"("businessId", "status", "createdAt");
CREATE INDEX "FoodOrder_customerId_createdAt_idx" ON "FoodOrder"("customerId", "createdAt");
ALTER TABLE "FoodOrder" ADD CONSTRAINT "FoodOrder_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FoodOrder" ADD CONSTRAINT "FoodOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "FoodOrderLine" (
  "id" TEXT NOT NULL,
  "foodOrderId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "unitPrice" INTEGER NOT NULL,
  "quantity" INTEGER NOT NULL,
  "notes" TEXT,
  CONSTRAINT "FoodOrderLine_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FoodOrderLine_foodOrderId_idx" ON "FoodOrderLine"("foodOrderId");
ALTER TABLE "FoodOrderLine" ADD CONSTRAINT "FoodOrderLine_foodOrderId_fkey" FOREIGN KEY ("foodOrderId") REFERENCES "FoodOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Delivery" ADD COLUMN "foodOrderId" TEXT;
CREATE UNIQUE INDEX "Delivery_foodOrderId_key" ON "Delivery"("foodOrderId");
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_foodOrderId_fkey" FOREIGN KEY ("foodOrderId") REFERENCES "FoodOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
