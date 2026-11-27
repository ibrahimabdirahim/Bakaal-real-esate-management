-- CreateEnum
CREATE TYPE "PropertyType" AS ENUM ('RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE');

-- CreateEnum
CREATE TYPE "PropertyStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'ARCHIVED');

-- AlterTable
ALTER TABLE "AuditEvent" ADD COLUMN     "buildingId" TEXT;

-- AlterTable
ALTER TABLE "Building" ADD COLUMN     "city" TEXT,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "contactPhone" TEXT,
ADD COLUMN     "country" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "managerUserId" TEXT,
ADD COLUMN     "status" "PropertyStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "statusChangedAt" TIMESTAMP(3),
ADD COLUMN     "statusReason" TEXT,
ADD COLUMN     "type" "PropertyType" NOT NULL DEFAULT 'RESIDENTIAL';

-- AlterTable
ALTER TABLE "Expense" ALTER COLUMN "buildingId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Party" ADD COLUMN     "originBuildingId" TEXT;

-- AlterTable
ALTER TABLE "StaffTask" ADD COLUMN     "buildingId" TEXT;

-- AlterTable
ALTER TABLE "Unit" ADD COLUMN     "blockId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "allProperties" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "UserPropertyAccess" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "grantedById" TEXT,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserPropertyAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Block" (
    "id" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Block_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseAllocation" (
    "id" TEXT NOT NULL,
    "expenseId" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserPropertyAccess_buildingId_idx" ON "UserPropertyAccess"("buildingId");

-- CreateIndex
CREATE UNIQUE INDEX "UserPropertyAccess_userId_buildingId_key" ON "UserPropertyAccess"("userId", "buildingId");

-- CreateIndex
CREATE UNIQUE INDEX "Block_buildingId_name_key" ON "Block"("buildingId", "name");

-- CreateIndex
CREATE INDEX "ExpenseAllocation_buildingId_idx" ON "ExpenseAllocation"("buildingId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseAllocation_expenseId_buildingId_key" ON "ExpenseAllocation"("expenseId", "buildingId");

-- CreateIndex
CREATE INDEX "AuditEvent_buildingId_occurredAt_idx" ON "AuditEvent"("buildingId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "Building_code_key" ON "Building"("code");

-- AddForeignKey
ALTER TABLE "UserPropertyAccess" ADD CONSTRAINT "UserPropertyAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPropertyAccess" ADD CONSTRAINT "UserPropertyAccess_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Block" ADD CONSTRAINT "Block_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Unit" ADD CONSTRAINT "Unit_blockId_fkey" FOREIGN KEY ("blockId") REFERENCES "Block"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Party" ADD CONSTRAINT "Party_originBuildingId_fkey" FOREIGN KEY ("originBuildingId") REFERENCES "Building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffTask" ADD CONSTRAINT "StaffTask_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseAllocation" ADD CONSTRAINT "ExpenseAllocation_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseAllocation" ADD CONSTRAINT "ExpenseAllocation_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================================
-- Multi-property foundation (2026-11-25), hand-written part. Additive: no existing value changes.
-- The existing building is the first property: same id, same records; it receives code BKL-01 (D1).
-- ============================================================================================

-- Property code: short, readable, unique; immutable once set (D16).
ALTER TABLE "Building" ADD CONSTRAINT "Building_code_format" CHECK ("code" IS NULL OR "code" ~ '^[A-Z0-9][A-Z0-9-]{1,11}$');
UPDATE "Building" SET "code" = 'BKL-01' WHERE "id" = (SELECT "id" FROM "Building" ORDER BY "createdAt", "id" LIMIT 1) AND "code" IS NULL;

-- Access (D7): administrators keep organization-wide access; every other existing user keeps exactly the
-- access they have today, i.e. the first property. New properties are not granted automatically.
UPDATE "User" SET "allProperties" = true WHERE "role" = 'ADMIN';
INSERT INTO "UserPropertyAccess" ("id", "userId", "buildingId", "grantedById")
  SELECT 'upa_' || md5(u."id" || b."id"), u."id", b."id", NULL
  FROM "User" u CROSS JOIN (SELECT "id" FROM "Building" ORDER BY "createdAt", "id" LIMIT 1) b
  WHERE u."role" <> 'ADMIN'
  ON CONFLICT DO NOTHING;

-- Existing accounts and tasks belong to the first property.
UPDATE "Party" SET "originBuildingId" = (SELECT "id" FROM "Building" ORDER BY "createdAt", "id" LIMIT 1) WHERE "originBuildingId" IS NULL;
UPDATE "StaffTask" t SET "buildingId" = coalesce((SELECT s."buildingId" FROM "StaffMember" s WHERE s."id" = t."staffMemberId"), (SELECT "id" FROM "Building" ORDER BY "createdAt", "id" LIMIT 1)) WHERE t."buildingId" IS NULL;

-- Salaries always belong to a property (the staff member's); only other categories may be organization-level.
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_salary_has_property" CHECK ("category" <> 'SALARIES' OR "buildingId" IS NOT NULL);
ALTER TABLE "ExpenseAllocation" ADD CONSTRAINT "ExpenseAllocation_amount_check" CHECK ("amount" > 0);
ALTER TABLE "Block" ADD CONSTRAINT "Block_name_check" CHECK ("name" = btrim("name") AND char_length("name") BETWEEN 1 AND 60);

-- ---------------------------------------------------------------- cross-property guards
-- A record and the records it points to always belong to the same property. The application checks this
-- first; these triggers make it impossible even by direct SQL.

CREATE FUNCTION bakaal_property_code_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."code" IS NOT NULL AND NEW."code" IS DISTINCT FROM OLD."code" THEN
    RAISE EXCEPTION 'UPDATE on Building is not allowed: a property code cannot change once set';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Building_code_immutable" BEFORE UPDATE ON "Building" FOR EACH ROW EXECUTE FUNCTION bakaal_property_code_guard();

CREATE FUNCTION bakaal_unit_property_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."buildingId" <> OLD."buildingId" THEN
    RAISE EXCEPTION 'UPDATE on Unit is not allowed: a unit cannot move to another property';
  END IF;
  IF NEW."blockId" IS NOT NULL AND (SELECT "buildingId" FROM "Block" WHERE "id" = NEW."blockId") <> NEW."buildingId" THEN
    RAISE EXCEPTION 'Unit block belongs to another property';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Unit_property_guard" BEFORE INSERT OR UPDATE ON "Unit" FOR EACH ROW EXECUTE FUNCTION bakaal_unit_property_guard();

CREATE FUNCTION bakaal_agreement_property_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."buildingId" <> (SELECT "buildingId" FROM "Unit" WHERE "id" = NEW."unitId") THEN
    RAISE EXCEPTION 'Agreement property must be the property of its unit';
  END IF;
  IF TG_OP = 'INSERT' AND (SELECT "status" FROM "Building" WHERE "id" = NEW."buildingId") <> 'ACTIVE' THEN
    RAISE EXCEPTION 'New agreements are not allowed on an inactive or archived property';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Agreement_property_guard" BEFORE INSERT OR UPDATE ON "Agreement" FOR EACH ROW EXECUTE FUNCTION bakaal_agreement_property_guard();

CREATE FUNCTION bakaal_invoice_property_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."buildingId" <> (SELECT "buildingId" FROM "Unit" WHERE "id" = NEW."unitId") THEN
    RAISE EXCEPTION 'Invoice property must be the property of its unit';
  END IF;
  IF NEW."agreementId" IS NOT NULL AND NEW."buildingId" <> (SELECT "buildingId" FROM "Agreement" WHERE "id" = NEW."agreementId") THEN
    RAISE EXCEPTION 'Invoice property must be the property of its agreement';
  END IF;
  IF (SELECT "status" FROM "Building" WHERE "id" = NEW."buildingId") = 'ARCHIVED' THEN
    RAISE EXCEPTION 'New invoices are not allowed on an archived property';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Invoice_property_guard" BEFORE INSERT ON "Invoice" FOR EACH ROW EXECUTE FUNCTION bakaal_invoice_property_guard();

CREATE FUNCTION bakaal_billing_run_property_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "status" FROM "Building" WHERE "id" = NEW."buildingId") <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Billing runs are not allowed on an inactive or archived property';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "BillingRun_property_guard" BEFORE INSERT ON "BillingRun" FOR EACH ROW EXECUTE FUNCTION bakaal_billing_run_property_guard();

CREATE FUNCTION bakaal_payment_property_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "status" FROM "Building" WHERE "id" = NEW."buildingId") = 'ARCHIVED' THEN
    RAISE EXCEPTION 'New payments are not allowed on an archived property';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Payment_property_guard" BEFORE INSERT ON "Payment" FOR EACH ROW EXECUTE FUNCTION bakaal_payment_property_guard();

CREATE FUNCTION bakaal_allocation_property_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "buildingId" FROM "Payment" WHERE "id" = NEW."paymentId") <> (SELECT "buildingId" FROM "Invoice" WHERE "id" = NEW."invoiceId") THEN
    RAISE EXCEPTION 'A payment can only be allocated to invoices of its own property';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PaymentAllocation_property_guard" BEFORE INSERT ON "PaymentAllocation" FOR EACH ROW EXECUTE FUNCTION bakaal_allocation_property_guard();

CREATE FUNCTION bakaal_work_order_property_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."unitId" IS NOT NULL AND (SELECT "buildingId" FROM "Unit" WHERE "id" = NEW."unitId") <> NEW."buildingId" THEN
    RAISE EXCEPTION 'Work order property must be the property of its unit';
  END IF;
  IF NEW."moveOutId" IS NOT NULL AND (SELECT a."buildingId" FROM "MoveOut" m JOIN "Agreement" a ON a."id" = m."agreementId" WHERE m."id" = NEW."moveOutId") <> NEW."buildingId" THEN
    RAISE EXCEPTION 'Work order property must be the property of its move-out';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "WorkOrder_property_guard" BEFORE INSERT OR UPDATE ON "WorkOrder" FOR EACH ROW EXECUTE FUNCTION bakaal_work_order_property_guard();

CREATE FUNCTION bakaal_expense_property_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."workOrderId" IS NOT NULL AND NEW."buildingId" IS DISTINCT FROM (SELECT "buildingId" FROM "WorkOrder" WHERE "id" = NEW."workOrderId") THEN
    RAISE EXCEPTION 'Expense property must be the property of its work order';
  END IF;
  IF NEW."staffMemberId" IS NOT NULL AND NEW."buildingId" IS DISTINCT FROM (SELECT "buildingId" FROM "StaffMember" WHERE "id" = NEW."staffMemberId") THEN
    RAISE EXCEPTION 'Expense property must be the property of its staff member';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Expense_property_guard" BEFORE INSERT OR UPDATE ON "Expense" FOR EACH ROW EXECUTE FUNCTION bakaal_expense_property_guard();

CREATE FUNCTION bakaal_expense_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "buildingId" FROM "Expense" WHERE "id" = NEW."expenseId") IS NOT NULL THEN
    RAISE EXCEPTION 'Only an organization (head-office) expense can be allocated to properties';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ExpenseAllocation_guard" BEFORE INSERT ON "ExpenseAllocation" FOR EACH ROW EXECUTE FUNCTION bakaal_expense_allocation_guard();
CREATE TRIGGER "ExpenseAllocation_no_change" BEFORE UPDATE OR DELETE ON "ExpenseAllocation"
  FOR EACH ROW EXECUTE FUNCTION bakaal_reject_change('expense allocations are kept as recorded; record a corrected expense instead');

CREATE FUNCTION bakaal_task_property_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."staffMemberId" IS NOT NULL AND NEW."buildingId" IS DISTINCT FROM (SELECT "buildingId" FROM "StaffMember" WHERE "id" = NEW."staffMemberId") THEN
    RAISE EXCEPTION 'Task property must be the property of its staff member';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "StaffTask_property_guard" BEFORE INSERT OR UPDATE ON "StaffTask" FOR EACH ROW EXECUTE FUNCTION bakaal_task_property_guard();

-- Indexes for property-scoped lists.
CREATE INDEX "Invoice_buildingId_status_idx" ON "Invoice"("buildingId", "status");
CREATE INDEX "Payment_buildingId_status_idx" ON "Payment"("buildingId", "status");
CREATE INDEX "Agreement_buildingId_status_idx" ON "Agreement"("buildingId", "status");
CREATE INDEX "Expense_buildingId_status_idx" ON "Expense"("buildingId", "status");
CREATE INDEX "WorkOrder_buildingId_status_idx" ON "WorkOrder"("buildingId", "status");
CREATE INDEX "StaffTask_buildingId_status_idx" ON "StaffTask"("buildingId", "status");
