// Integrity check and manual rent invoices (audit 2026-11-26, FSA-02). A manual invoice with a Rent line
// records its billing month as agreement rent (so it can never be billed twice) while its line is a manual
// line; the integrity check used to flag that valid case. It must accept it, and still flag real mismatches.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import { createAgreement, createParty, createUnit } from "@/server/services/property";
import { createManualInvoice, issueManualInvoice } from "@/server/services/finance";
import { addMonths, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const CHECK = "billed-charge record without its invoice line";
async function integrity(): Promise<Record<string, number>> {
  const sql = readFileSync("scripts/check-integrity.sql", "utf8").replace(/^--.*$/gm, "");
  const rows = await db.$queryRawUnsafe<{ check: string; problems: bigint }[]>(sql);
  return Object.fromEntries(rows.map((r) => [r.check, Number(r.problems)]));
}

const today = todayISO();
const month = addMonths(monthStart(today), -1);
let invoiceId = "";
let agreementId = "";

beforeEach(async () => {
  await resetTestData();
  await db.building.create({ data: { name: "Integrity Building", code: "INT-01" } });
  const unit = await createUnit(actor("MANAGER"), { unitNumber: "M-1", floor: null, unitType: null, notes: null });
  const party = await createParty(actor("ADMIN"), { displayName: "Manual Tenant", phone: null, email: null, idNumber: null, notes: null });
  const ag = await createAgreement(actor("MANAGER"), { type: "RENTAL", unitId: unit.id, partyId: party.id, reference: null, startDate: month, endDate: null, rentAmount: 2500000, managementFeeAmount: null, dueDay: 5, graceDays: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, notes: null });
  agreementId = ag.id;
  const draft = await createManualInvoice(actor("FINANCE", "fin-1"), {
    partyId: party.id, unitId: unit.id, agreementId: ag.id, notes: null, dueDate: today, rentMonth: month,
    lines: [{ category: "RENT", description: "Rent", amount: 2500000 }, { category: "SHARED_CHARGE", description: "Water", amount: 50000 }],
  });
  await issueManualInvoice(actor("FINANCE", "fin-2"), draft.id);
  invoiceId = draft.id;
});

describe("integrity check: manual rent invoices (FSA-02)", () => {
  it("accepts a manual invoice whose Rent line records its billing month (the designed case)", async () => {
    expect(await db.billedCharge.count({ where: { invoiceId, sourceType: "AGREEMENT_RENT" } })).toBe(1);
    expect((await integrity())[CHECK]).toBe(0);
  });

  it("still flags a billed-month record that does not match its manual invoice", async () => {
    // A record pointing at the invoice for another month: a real inconsistency (test database only).
    await db.billedCharge.create({ data: { agreementId, periodStart: new Date(`${addMonths(month, -1)}T00:00:00Z`), category: "RENT", sourceType: "AGREEMENT_RENT", sourceId: agreementId, invoiceId, amount: "25000.00" } });
    expect((await integrity())[CHECK]).toBe(1);
  });
});
