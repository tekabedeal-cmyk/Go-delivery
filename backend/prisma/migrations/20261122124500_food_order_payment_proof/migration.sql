-- Customer bank-payment proof must be verified by Go Foodie admin before kitchen release.
CREATE TYPE "PaymentStatus" AS ENUM ('AWAITING_PROOF', 'UNDER_REVIEW', 'APPROVED', 'REJECTED');

ALTER TYPE "FoodOrderStatus" ADD VALUE IF NOT EXISTS 'PAYMENT_PENDING';

ALTER TABLE "FoodOrder"
  ADD COLUMN "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'AWAITING_PROOF',
  ADD COLUMN "paymentMethod" TEXT,
  ADD COLUMN "paymentReference" TEXT,
  ADD COLUMN "paymentReceiptUrl" TEXT,
  ADD COLUMN "paymentReviewedAt" TIMESTAMPTZ(6),
  ADD COLUMN "paymentReviewNote" TEXT;
