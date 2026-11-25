// Helpers for database integration tests (never used by the application).
import { rm } from "node:fs/promises";
import path from "node:path";
import { db } from "@/server/db";
import type { Actor } from "@/server/auth/actor";
import type { RoleName } from "@/server/auth/permissions";

export function assertTestDatabase() {
  if (process.env.BAKAAL_INTEGRATION !== "1") throw new Error("Integration tests must run via `npm run test:integration`.");
  const name = new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.slice(1);
  if (!name.endsWith("_test")) throw new Error(`Refusing to touch database "${name}".`);
}

/** Empties every table except the append-only audit log, and the test upload folder. Test database only. */
export async function resetTestData() {
  assertTestDatabase();
  await db.$executeRawUnsafe(`TRUNCATE TABLE
    "PaymentAllocation", "Payment", "CreditNote", "BilledCharge", "InvoiceLine", "Invoice", "BillingRun",
    "AgreementCharge", "Agreement", "BuildingPolicy", "Expense", "StaffTask", "StaffMember",
    "MeterReading", "MoveOut", "WorkOrder", "Unit", "UnitType", "Party", "Session", "User", "Building", "DocumentSequence", "Document" CASCADE`);
  // Test uploads live in their own folder (see src/server/storage.ts); never the real documents.
  await rm(path.join(process.cwd(), "storage", "test-documents"), { recursive: true, force: true });
}

export function actor(role: RoleName, id = `${role.toLowerCase()}-1`): Actor {
  return { id, email: `${id}@test.local`, name: `${role} ${id}`, role };
}

/**
 * Ends a tenant's rental agreement the only way the application allows (2026-11-23): a move-out started,
 * its reason recorded, and finalised on `endDate` (the agreement's end date). For tests that need an ended
 * rental; the rules of End agreement (billed months, start date) apply as before.
 */
export async function endRentalByMoveOut(actor: Actor, agreementId: string, endDate: string, reason: string) {
  const { finalizeMoveOut, saveNotice, startMoveOut } = await import("@/server/services/move-out");
  const m = await startMoveOut(actor, agreementId);
  await saveNotice(actor, m.id, { noticeDate: null, expectedDate: null, noticeSubmittedBy: null, noticeReceivedById: null, reason: "OTHER", reasonOther: reason.padEnd(3, "."), notes: null });
  return finalizeMoveOut(actor, m.id, { actualDate: endDate, readiness: null });
}
