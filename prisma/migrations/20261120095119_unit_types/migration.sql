-- CreateTable
CREATE TABLE "UnitType" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnitType_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UnitType_key_key" ON "UnitType"("key");

-- A name is stored trimmed (1 to 40 characters); its key is the name in lower case with single spaces,
-- so a type differing only in letter case or spacing is a duplicate (the unique index above refuses it).
ALTER TABLE "UnitType" ADD CONSTRAINT "UnitType_name_check" CHECK ("name" = btrim("name") AND char_length("name") BETWEEN 1 AND 40);
ALTER TABLE "UnitType" ADD CONSTRAINT "UnitType_key_check" CHECK ("key" = lower(regexp_replace("name", '\s+', ' ', 'g')));
ALTER TABLE "UnitType" ADD CONSTRAINT "UnitType_description_check" CHECK ("description" IS NULL OR char_length("description") <= 200);
