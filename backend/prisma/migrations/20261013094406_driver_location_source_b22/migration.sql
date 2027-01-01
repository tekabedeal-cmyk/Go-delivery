-- DropIndex
DROP INDEX "Address_point_idx";

-- DropIndex
DROP INDEX "DriverLocation_point_idx";

-- DropIndex
DROP INDEX "ServiceZone_polygon_idx";

-- AlterTable
ALTER TABLE "DriverLocation" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'TRACK';
