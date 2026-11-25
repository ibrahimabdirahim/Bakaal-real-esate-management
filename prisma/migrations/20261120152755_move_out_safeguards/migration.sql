-- Move-out safeguards (2026-11-20), hand-written (Prisma cannot express these).

-- Meter readings are history: never changed or deleted; a correction is recorded as a new reading.
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_type_check" CHECK ("meterType" IN ('ELECTRICITY', 'WATER', 'OTHER'));
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_reading_check" CHECK ("reading" >= 0);
CREATE TRIGGER "MeterReading_append_only"
  BEFORE UPDATE OR DELETE ON "MeterReading"
  FOR EACH ROW EXECUTE FUNCTION bakaal_reject_change('meter readings are append-only; record a correction as a new reading');

-- A move-out record is kept: never deleted, and not changed once completed.
CREATE FUNCTION bakaal_move_out_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on MoveOut is not allowed: move-out records are kept';
  END IF;
  IF OLD."status" = 'COMPLETED' THEN
    RAISE EXCEPTION 'UPDATE on MoveOut is not allowed: a completed move-out cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "MoveOut_guard"
  BEFORE UPDATE OR DELETE ON "MoveOut"
  FOR EACH ROW EXECUTE FUNCTION bakaal_move_out_guard();
