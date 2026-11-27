-- Property profile image (2026-11-26): additive, nullable columns; existing rows unchanged.
-- AlterTable
ALTER TABLE "Building" ADD COLUMN     "logoKey" TEXT,
ADD COLUMN     "logoSha256" TEXT,
ADD COLUMN     "logoUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "logoUpdatedById" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Building_logoKey_key" ON "Building"("logoKey");

