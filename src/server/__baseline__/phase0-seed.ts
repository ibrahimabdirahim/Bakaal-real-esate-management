// TEST ONLY — Phase 0b fixed-date baseline fixture (multi-property programme).
// Seeds a small, fictional, single-building data set through the application's own services, on a
// fixed clock (see FIXED_NOW). Never imported by the application. Runs only against the test database
// (assertTestDatabase in the calling test). Changing this file changes the expected outputs: re-record
// them deliberately (see Docs/MULTI_PROPERTY_PHASE_0B_BASELINE_FIXTURES.md).
import { vi } from "vitest";
import { db } from "@/server/db";
import { actor } from "@/server/testing";
import { createAccount, createUnit } from "@/server/services/property";
import { issueBilling } from "@/server/services/billing";
import { allocatePayment, createCreditNote, createManualInvoice, issueManualInvoice, openInvoicesForParty, recordPayment, rejectPayment, reversePayment, verifyPayment } from "@/server/services/finance";
import { createExpense, createWorkOrder, decideExpense, markExpensePaid, saveStaff, updateWorkOrder } from "@/server/services/operations";
import { recordSalaryPayment } from "@/server/services/salaries";
import { finalizeMoveOut, saveNotice, setUnitReadiness, startMoveOut } from "@/server/services/move-out";

/** The fixed "now": 15 June 2026, 12:00 in Nairobi (09:00 UTC). Every run uses the same clock. */
export const FIXED_NOW = Date.UTC(2026, 5, 15, 9, 0, 0);
export const FIXED_TODAY = "2026-06-15";

let step = 0;
/** Moves the fake clock forward one second, so records created by successive calls never share a timestamp. */
export function tick() {
  step += 1;
  vi.setSystemTime(FIXED_NOW + step * 1000);
}
/** Starts the fixed clock (only Date is faked; timers stay real so the database driver works). */
export function startFixedClock() {
  step = 0;
  vi.useFakeTimers({ toFake: ["Date"], now: FIXED_NOW });
}

export const A = {
  admin: actor("ADMIN", "fx-admin"),
  manager: actor("MANAGER", "fx-manager"),
  finance: actor("FINANCE", "fx-finance"),
  ops: actor("OPERATIONS", "fx-ops"),
};

const docs = { account: [], agreement: [], management: [] };
const person = (displayName: string) => ({ displayName, phone: null, email: null, idNumber: null, notes: null });

/** Builds the fixture. Returns the ids the baseline test needs (by stable label). */
export async function seedPhase0Baseline() {
  tick();
  await db.building.create({ data: { name: "Baseline Building (fixture)", address: "Fixture Road 1", totalUnits: 8 } });
  for (const a of Object.values(A)) await db.user.create({ data: { id: a.id, email: a.email, name: a.name, role: a.role, passwordHash: "x" } });

  const unit = async (n: string, f: string, t: string) => { tick(); return (await createUnit(A.manager, { unitNumber: n, floor: f, unitType: t, notes: null })).id; };
  const U = { a101: await unit("A-101", "1st", "2 Bedroom"), a102: await unit("A-102", "1st", "1 Bedroom"), a103: await unit("A-103", "1st", "1 Bedroom"), a201: await unit("A-201", "2nd", "3 Bedroom"), a202: await unit("A-202", "2nd", "2 Bedroom"), a203: await unit("A-203", "2nd", "Shop") };

  const tenancy = (startDate: string, rentAmount: number) => ({ startDate, endDate: null, rentAmount, depositAmount: rentAmount, dueDay: 5, graceDays: 3, reference: null, lateFeeTerms: null, allocationTerms: null, notes: null });
  tick();
  const alpha = await createAccount(A.manager, { party: person("Tenant Alpha (fixture)"), accountType: "TENANT", unitId: U.a101, documents: docs, tenancy: tenancy("2026-01-01", 5_000_000), charges: [{ category: "SERVICE_CHARGE", description: "Water", amount: 150_000, effectiveFrom: "2026-01-01", effectiveTo: null }] });
  tick();
  const beta = await createAccount(A.manager, { party: person("Tenant Beta (fixture)"), accountType: "TENANT", unitId: U.a102, documents: docs, tenancy: tenancy("2026-03-01", 3_000_000) });
  tick();
  const gamma = await createAccount(A.manager, { party: person("Tenant Gamma (fixture)"), accountType: "TENANT", unitId: U.a103, documents: docs, tenancy: tenancy("2026-04-16", 4_000_000) });
  tick();
  const delta = await createAccount(A.manager, { party: person("Owner Delta (fixture)"), accountType: "OWNER", unitId: U.a201, documents: docs, ownership: { startDate: "2026-01-01", purchaseDate: "2025-12-01", ownershipEvidence: "Sale agreement FX-1", reference: null, dueDay: 5, notes: null }, charges: [{ category: "SHARED_CHARGE", description: "Security", amount: 200_000, effectiveFrom: "2026-01-01", effectiveTo: null }] });
  tick();
  const eps = await createAccount(A.manager, { party: person("Managed Epsilon (fixture)"), accountType: "MANAGED", unitId: U.a202, documents: docs, ownership: { startDate: "2026-01-01", purchaseDate: "2025-11-01", ownershipEvidence: "Title FX-2", reference: null, dueDay: 5, notes: null }, management: { startDate: "2026-01-01", endDate: null, managementFeeAmount: 600_000, dueDay: 5, graceDays: null, reference: null, notes: null } });
  tick();
  await setUnitReadiness(A.manager, U.a203, "READY");

  // Monthly billing January–May (April holds Gamma's part month for review).
  for (const m of ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01"]) { tick(); await issueBilling(A.finance, m); }

  // Beta leaves on 31 May: move-out finalized, unit needs cleaning.
  tick();
  const mo = await startMoveOut(A.manager, beta.agreement.id);
  tick();
  await saveNotice(A.manager, mo.id, { noticeDate: "2026-04-30", expectedDate: "2026-05-31", reason: "RELOCATING", reasonOther: null, notes: null });
  tick();
  await finalizeMoveOut(A.manager, mo.id, { actualDate: "2026-05-31", readiness: "CLEANING_REQUIRED" });
  tick();
  await issueBilling(A.finance, "2026-06-01");

  // Payments: recorded by finance, verified by the administrator (independent), allocated by finance.
  let ref = 0;
  const pay = async (partyId: string, amount: number, receivedDate: string, allocate: { invoiceId: string; amount: number }[]) => {
    tick();
    const p = await recordPayment(A.finance, { partyId, method: "MPESA", reference: `FXREF${String(++ref).padStart(4, "0")}`, amount, receivedDate, evidenceNote: null });
    tick();
    await verifyPayment(A.admin, p.id);
    if (allocate.length) { tick(); await allocatePayment(A.finance, p.id, allocate); }
    return p.id;
  };
  const open = async (partyId: string) => openInvoicesForParty(partyId);
  // Alpha: January–April in full; May partly; an overpayment left unallocated.
  for (const inv of (await open(alpha.party.id)).slice(0, 4)) await pay(alpha.party.id, inv.balance, inv.periodStart ?? FIXED_TODAY, [{ invoiceId: inv.id, amount: inv.balance }]);
  const alphaMay = (await open(alpha.party.id))[0];
  await pay(alpha.party.id, 3_000_000, "2026-05-10", [{ invoiceId: alphaMay.id, amount: 3_000_000 }]);
  await pay(alpha.party.id, 500_000, "2026-06-02", []);
  // Beta: March and April paid; May unpaid (arrears after leaving).
  for (const inv of (await open(beta.party.id)).slice(0, 2)) await pay(beta.party.id, inv.balance, inv.periodStart ?? FIXED_TODAY, [{ invoiceId: inv.id, amount: inv.balance }]);
  // Delta: all paid.
  for (const inv of await open(delta.party.id)) await pay(delta.party.id, inv.balance, inv.periodStart ?? FIXED_TODAY, [{ invoiceId: inv.id, amount: inv.balance }]);
  // Gamma: a credit note on May; a pending payment; a rejected payment; a reversed payment.
  const gammaMay = (await open(gamma.party.id))[0];
  tick();
  await createCreditNote(A.finance, gammaMay.id, 1_000_000, "Fixture: agreed discount for late handover");
  tick();
  await recordPayment(A.finance, { partyId: gamma.party.id, method: "BANK", reference: "FXBANK0001", amount: 2_000_000, receivedDate: "2026-06-12", evidenceNote: null });
  tick();
  const rej = await recordPayment(A.finance, { partyId: gamma.party.id, method: "CASH", reference: "FXCASH0001", amount: 100_000, receivedDate: "2026-06-11", evidenceNote: null });
  tick();
  await rejectPayment(A.admin, rej.id, "Fixture: not received");
  const rev = await pay(gamma.party.id, 700_000, "2026-06-03", []);
  tick();
  await reversePayment(A.finance, rev, "Fixture: bounced");

  // A manual invoice drafted by finance and issued by the administrator.
  tick();
  const manual = await createManualInvoice(A.finance, { partyId: alpha.party.id, unitId: U.a101, agreementId: alpha.agreement.id, notes: "Fixture one-off", dueDate: "2026-06-30", lines: [{ category: "OTHER", description: "Key replacement", amount: 250_000 }] });
  tick();
  await issueManualInvoice(A.admin, manual.id);

  // Expenses, maintenance and a salary.
  tick();
  const wo = await createWorkOrder(A.ops, { title: "Fixture: door lock", description: null, unitId: U.a101, location: null, priority: "HIGH", reportedVia: "Phone" });
  tick();
  await updateWorkOrder(A.ops, wo.id, { status: "IN_PROGRESS", assignee: "Fixture Locksmiths", quoteAmount: null, outcome: null, costTreatment: null });
  tick();
  await updateWorkOrder(A.ops, wo.id, { status: "COMPLETED", assignee: "Fixture Locksmiths", quoteAmount: null, outcome: "Lock replaced", costTreatment: "Building expense" });
  tick();
  await createWorkOrder(A.ops, { title: "Fixture: stair light", description: null, unitId: null, location: "Stairwell", priority: "LOW", reportedVia: "Walk-in" });
  const expense = async (category: "WATER" | "SECURITY" | "CLEANING" | "REPAIRS", payee: string, amount: number, month: string, state: "SUBMITTED" | "APPROVED" | "PAID", workOrderId: string | null = null) => {
    tick();
    const e = await createExpense(A.finance, { category, payee, description: `${payee} ${month}`, amount, servicePeriodStart: month, servicePeriodEnd: `${month.slice(0, 8)}28`, costCentre: null, evidenceNote: null, workOrderId, staffMemberId: null }, true);
    if (state === "SUBMITTED") return;
    tick();
    await decideExpense(A.admin, e.id, "APPROVED", null);
    if (state === "PAID") { tick(); await markExpensePaid(A.finance, e.id, "BANK", `FXEXP-${e.number}`, { paidDate: "2026-06-10" }); }
  };
  await expense("WATER", "Fixture Water Co", 1_800_000, "2026-05-01", "PAID");
  await expense("SECURITY", "Fixture Guards", 3_000_000, "2026-05-01", "APPROVED");
  await expense("CLEANING", "Fixture Cleaners", 900_000, "2026-06-01", "SUBMITTED");
  await expense("REPAIRS", "Fixture Locksmiths", 400_000, "2026-06-01", "PAID", wo.id);
  tick();
  const staff = await saveStaff(A.admin, null, { fullName: "Fixture Caretaker", position: "Caretaker", phone: null, salaryAmount: 2_000_000, startDate: "2026-01-01", endDate: null, notes: null });
  tick();
  const sal = await recordSalaryPayment(A.finance, { staffMemberId: staff.id, month: "2026-05-01", gross: 2_000_000, allowances: 0, deductions: 0, notes: null, evidenceNote: null }, true);
  tick();
  await decideExpense(A.admin, sal.id, "APPROVED", null);
  tick();
  await markExpensePaid(A.finance, sal.id, "MPESA", "FXSAL-1", { paidDate: "2026-06-05" });

  return { units: U, parties: { alpha: alpha.party.id, beta: beta.party.id, gamma: gamma.party.id, delta: delta.party.id, epsilon: eps.party.id } };
}
