-- AlterEnum
ALTER TYPE "MoveOutStatus" ADD VALUE 'CANCELLED';

-- DropIndex
DROP INDEX "MoveOut_agreementId_key";

-- AlterTable
ALTER TABLE "MoveOut" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelReasonOther" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledById" TEXT;

-- CreateIndex
CREATE INDEX "MoveOut_agreementId_idx" ON "MoveOut"("agreementId");
