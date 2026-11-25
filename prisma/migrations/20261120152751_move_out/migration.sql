-- CreateEnum
CREATE TYPE "MoveOutStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "UnitReadiness" AS ENUM ('READY', 'INSPECTION_PENDING', 'MAINTENANCE_REQUIRED', 'CLEANING_REQUIRED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentCategory" ADD VALUE 'MOVE_OUT_NOTICE';
ALTER TYPE "DocumentCategory" ADD VALUE 'CORRESPONDENCE';
ALTER TYPE "DocumentCategory" ADD VALUE 'INSPECTION_REPORT';
ALTER TYPE "DocumentCategory" ADD VALUE 'INSPECTION_PHOTO';
ALTER TYPE "DocumentCategory" ADD VALUE 'METER_EVIDENCE';
ALTER TYPE "DocumentCategory" ADD VALUE 'HANDOVER_REPORT';
ALTER TYPE "DocumentCategory" ADD VALUE 'KEY_HANDOVER';
ALTER TYPE "DocumentCategory" ADD VALUE 'DAMAGE_EVIDENCE';
ALTER TYPE "DocumentCategory" ADD VALUE 'FINANCIAL_SETTLEMENT';

-- AlterEnum
ALTER TYPE "DocumentOwner" ADD VALUE 'MOVE_OUT';

-- AlterTable
ALTER TABLE "Unit" ADD COLUMN     "readiness" "UnitReadiness";

-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN     "moveOutId" TEXT;

-- CreateTable
CREATE TABLE "MoveOut" (
    "id" TEXT NOT NULL,
    "agreementId" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "status" "MoveOutStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "noticeDate" DATE,
    "expectedDate" DATE,
    "actualDate" DATE,
    "reason" TEXT,
    "reasonOther" TEXT,
    "noticeSubmittedBy" TEXT,
    "noticeReceivedById" TEXT,
    "notes" TEXT,
    "inspection" JSONB,
    "handover" JSONB,
    "financialReview" JSONB,
    "initiatedById" TEXT NOT NULL,
    "completedById" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MoveOut_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeterReading" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "moveOutId" TEXT,
    "meterType" TEXT NOT NULL,
    "meterRef" TEXT,
    "reading" DECIMAL(14,3) NOT NULL,
    "readingDate" DATE NOT NULL,
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MeterReading_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MoveOut_agreementId_key" ON "MoveOut"("agreementId");

-- CreateIndex
CREATE INDEX "MoveOut_unitId_idx" ON "MoveOut"("unitId");

-- CreateIndex
CREATE INDEX "MoveOut_partyId_idx" ON "MoveOut"("partyId");

-- CreateIndex
CREATE INDEX "MeterReading_unitId_meterType_readingDate_idx" ON "MeterReading"("unitId", "meterType", "readingDate");

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_moveOutId_fkey" FOREIGN KEY ("moveOutId") REFERENCES "MoveOut"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoveOut" ADD CONSTRAINT "MoveOut_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "Agreement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoveOut" ADD CONSTRAINT "MoveOut_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoveOut" ADD CONSTRAINT "MoveOut_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_moveOutId_fkey" FOREIGN KEY ("moveOutId") REFERENCES "MoveOut"("id") ON DELETE SET NULL ON UPDATE CASCADE;
