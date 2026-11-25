-- Move-out lifecycle guards (2026-11-23), hand-written (Prisma cannot express these). Runs after
-- 20261123140359_move_out_cancel, which added the CANCELLED status (a new enum value can only be used once
-- the migration that added it has committed).

-- 1. One move-out in progress or completed per agreement. A cancelled one is kept beside it, so a tenant who
--    still leaves after a cancellation gets a new move-out. (An exclusion constraint, like Agreement_no_overlap
--    and Expense_one_salary_per_staff_month, so two simultaneous starts cannot both succeed.)
ALTER TABLE "MoveOut" ADD CONSTRAINT "MoveOut_one_open_per_agreement"
  EXCLUDE USING btree ("agreementId" WITH =)
  WHERE ("status" <> 'CANCELLED');

-- 2. A finished move-out records who finished it, when and (if cancelled) why.
ALTER TABLE "MoveOut" ADD CONSTRAINT "MoveOut_completed_check"
  CHECK ("status" <> 'COMPLETED' OR ("completedById" IS NOT NULL AND "completedAt" IS NOT NULL AND "actualDate" IS NOT NULL));
ALTER TABLE "MoveOut" ADD CONSTRAINT "MoveOut_cancelled_check"
  CHECK ("status" <> 'CANCELLED' OR ("cancelledById" IS NOT NULL AND "cancelledAt" IS NOT NULL AND "cancelReason" IS NOT NULL));

-- 3. A move-out is never deleted, and not changed once finalised or cancelled (it is kept as it was). Only
--    an in-progress one changes, and its only way out is COMPLETED or CANCELLED: a finalised move-out can
--    never be cancelled, nor a cancelled one reopened.
CREATE OR REPLACE FUNCTION bakaal_move_out_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on MoveOut is not allowed: move-out records are kept';
  END IF;
  IF OLD."status" = 'COMPLETED' THEN
    RAISE EXCEPTION 'UPDATE on MoveOut is not allowed: a completed move-out cannot be changed';
  END IF;
  IF OLD."status" = 'CANCELLED' THEN
    RAISE EXCEPTION 'UPDATE on MoveOut is not allowed: a cancelled move-out cannot be changed or reopened';
  END IF;
  IF NEW."agreementId" <> OLD."agreementId" OR NEW."partyId" <> OLD."partyId" OR NEW."unitId" <> OLD."unitId" THEN
    RAISE EXCEPTION 'UPDATE on MoveOut is not allowed: the agreement, tenant and unit of a move-out are fixed';
  END IF;
  RETURN NEW;
END $$;

-- 4. A rental agreement is ended only by finalising its tenant move-out: ending it (status to ENDED, or a
--    new end date while it is active) needs a move-out of that agreement in progress, in the same
--    transaction that finalises it. Ownership and management agreements, cancellation (entered in
--    error) and agreements already ended are not affected; neither is an agreement recorded as ended
--    when it is first entered (an INSERT).
CREATE FUNCTION bakaal_rental_end_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."type" = 'RENTAL' AND OLD."status" = 'ACTIVE' AND NEW."status" <> 'CANCELLED'
     AND (NEW."status" <> OLD."status" OR NEW."endDate" IS DISTINCT FROM OLD."endDate")
     AND NOT EXISTS (SELECT 1 FROM "MoveOut" m WHERE m."agreementId" = NEW."id" AND m."status" = 'IN_PROGRESS') THEN
    RAISE EXCEPTION 'UPDATE on Agreement is not allowed: a rental agreement is ended by finalising its tenant move-out';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Agreement_rental_end_via_move_out"
  BEFORE UPDATE ON "Agreement"
  FOR EACH ROW EXECUTE FUNCTION bakaal_rental_end_guard();
