// Move-out hardening (2026-11-23): cancelling an in-progress move-out; rental agreements ended only by
// finalising a move-out (application and database); billing issue I-2 (an end date before a billed month
// only once that month's invoice is fully credited — rule approved as "full credit only").
// Runs only against the test database (assertTestDatabase).
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import { billedThroughProblem, cancelAgreement, createAccount, createUnit, endAgreement, type NewAccountInput } from "@/server/services/property";
import { issueBilling, previewBilling } from "@/server/services/billing";
import { accountBalance, createCreditNote, createManualInvoice, recordPayment } from "@/server/services/finance";
import { accountStatement, reconciliationCheck } from "@/server/services/reports";
import { addDocuments, removeDocument, stageUpload } from "@/server/services/documents";
import { cancelMoveOut, finalizeMoveOut, getMoveOut, linkMoveOutWorkOrder, recordMeterReading, saveInspection, saveNotice, startMoveOut } from "@/server/services/move-out";
import { createWorkOrder } from "@/server/services/operations";
import { cents } from "@/server/services/common";
import { addDays, addMonths, monthEnd, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const admin = actor("ADMIN");
const manager = actor("MANAGER");
const finance = actor("FINANCE");
const operations = actor("OPERATIONS");
const today = todayISO();
const thisMonth = monthStart(today);
const start = addMonths(thisMonth, -4);
const sep = addMonths(thisMonth, -2); // a whole past month
const oct = addMonths(thisMonth, -1); // the month after it (the last whole month)
const docs = { account: [], agreement: [], management: [] };
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const notice = { noticeDate: today, expectedDate: monthEnd(thisMonth), noticeSubmittedBy: null, noticeReceivedById: null, reason: "RELOCATING", reasonOther: null, notes: null };

let n = 0;
async function tenancy(rent = 3_000_000) {
  const unit = await createUnit(manager, { unitNumber: `H-${++n}`, floor: null, unitType: null, notes: null });
  const input: NewAccountInput = {
    party: { displayName: `Tenant ${n}`, phone: null, email: null, idNumber: null, notes: null },
    accountType: "TENANT", unitId: unit.id, documents: docs,
    tenancy: { startDate: start, endDate: null, rentAmount: rent, depositAmount: null, dueDay: 5, graceDays: null, reference: `RA-H${n}`, lateFeeTerms: null, allocationTerms: null, notes: null },
  };
  const a = await createAccount(manager, input);
  return { unit, party: a.party, agreement: a.agreement };
}
const moneyRecords = async () => ({
  invoices: await db.invoice.findMany({ orderBy: { id: "asc" }, select: { id: true, status: true, total: true } }),
  payments: await db.payment.count(),
  credits: await db.creditNote.count(),
  allocations: await db.paymentAllocation.count(),
  billed: await db.billedCharge.count(),
});
const invoiceFor = (agreementId: string, month: string) => db.invoice.findFirstOrThrow({ where: { agreementId, billedCharges: { some: { periodStart: new Date(`${month}T00:00:00Z`) } } } });
const pay = (partyId: string, invoiceId: string, amount: number, reference: string) =>
  recordPayment(admin, { partyId, method: "MPESA", reference, amount, receivedDate: today, evidenceNote: null }, { verify: true, allocations: [{ invoiceId, amount }] });
/** Ends a rental through its move-out (the only way); returns the error message when refused. */
async function moveOutOn(agreementId: string, endDate: string) {
  const m = await startMoveOut(manager, agreementId);
  await saveNotice(manager, m.id, notice);
  return finalizeMoveOut(manager, m.id, { actualDate: endDate, readiness: null }).then(
    () => null,
    (e: Error) => e.message,
  );
}

beforeEach(async () => {
  await resetTestData();
  await db.building.create({ data: { name: "Hardening Building" } });
  for (const a of [admin, manager, finance, operations]) await db.user.create({ data: { id: a.id, email: a.email, name: a.name, role: a.role, passwordHash: "x" } });
});

// ---------------------------------------------------------------- cancellation

describe("cancelling an in-progress move-out", () => {
  it("needs a listed reason (Other with a description); keeps every record; changes no agreement, money or occupancy", async () => {
    const t = await tenancy();
    await issueBilling(finance, oct);
    const m = await startMoveOut(manager, t.agreement.id);
    await saveNotice(manager, m.id, notice);
    await saveInspection(manager, m.id, { date: today, time: null, inspector: "A", tenantPresent: true, notes: null, items: [{ area: "KITCHEN", item: "Sink", condition: "MAJOR", notes: null }], damages: [], completed: true });
    await recordMeterReading(manager, m.id, { meterType: "WATER", meterRef: null, reading: "120.5", readingDate: today, notes: null });
    const staged = await stageUpload(manager, { ownerType: "MOVE_OUT", category: "MOVE_OUT_NOTICE", fileName: "notice.pdf", bytes: PDF });
    await addDocuments(manager, "MOVE_OUT", m.id, [staged.id]);
    const wo = await createWorkOrder(manager, { unitId: t.unit.id, title: "Fix sink", description: null, location: null, priority: "MEDIUM", reportedVia: null });
    await linkMoveOutWorkOrder(manager, m.id, wo.id);
    const before = { money: await moneyRecords(), agreement: await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } }), balance: await accountBalance(finance, t.party.id) };

    await expect(cancelMoveOut(manager, m.id, { reason: null, reasonOther: null })).rejects.toThrow(/Choose the reason/);
    await expect(cancelMoveOut(manager, m.id, { reason: "BORED", reasonOther: null })).rejects.toThrow(/from the list/);
    await expect(cancelMoveOut(manager, m.id, { reason: "OTHER", reasonOther: " x " })).rejects.toThrow(/Describe why/);
    await expect(cancelMoveOut(finance, m.id, { reason: "IN_ERROR", reasonOther: null })).rejects.toThrow(/permission/);
    await expect(cancelMoveOut(operations, m.id, { reason: "IN_ERROR", reasonOther: null })).rejects.toThrow(/permission/);
    await cancelMoveOut(manager, m.id, { reason: "OTHER", reasonOther: "  Tenant renewed for another year " });

    const after = await db.moveOut.findUniqueOrThrow({ where: { id: m.id }, include: { meterReadings: true, workOrders: true } });
    expect(after).toMatchObject({ status: "CANCELLED", cancelledById: manager.id, cancelReason: "OTHER", cancelReasonOther: "Tenant renewed for another year", reason: "RELOCATING" });
    expect(after.cancelledAt).toBeInstanceOf(Date);
    expect(after.inspection).not.toBeNull();
    expect(after.meterReadings).toHaveLength(1);
    expect(after.workOrders.map((w) => w.id)).toEqual([wo.id]);
    expect(await db.document.count({ where: { ownerType: "MOVE_OUT", ownerId: m.id, removedAt: null } })).toBe(1);
    expect(await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } })).toEqual(before.agreement);
    expect(await moneyRecords()).toEqual(before.money);
    expect(await accountBalance(finance, t.party.id)).toEqual(before.balance);
    const audit = await db.auditEvent.findFirstOrThrow({ where: { entityId: m.id, action: "move_out.cancel" } });
    expect(audit.reason).toBe("Tenant renewed for another year");
    // The page data: history and status (finance may still view it).
    expect((await getMoveOut(finance, m.id))!.history[0].action).toBe("move_out.cancel");
  });

  it("is final: nothing changes afterwards (also in the database), documents are kept, and a new move-out can be started", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    const staged = await stageUpload(manager, { ownerType: "MOVE_OUT", category: "CORRESPONDENCE", fileName: "letter.pdf", bytes: PDF });
    await addDocuments(manager, "MOVE_OUT", m.id, [staged.id]);
    await cancelMoveOut(manager, m.id, { reason: "IN_ERROR", reasonOther: null });
    await expect(cancelMoveOut(manager, m.id, { reason: "IN_ERROR", reasonOther: null })).rejects.toThrow(/was cancelled/);
    await expect(saveNotice(manager, m.id, notice)).rejects.toThrow(/was cancelled/);
    await expect(finalizeMoveOut(manager, m.id, { actualDate: today, readiness: null })).rejects.toThrow(/was cancelled/);
    await expect(recordMeterReading(manager, m.id, { meterType: "WATER", meterRef: null, reading: "1", readingDate: today, notes: null })).rejects.toThrow(/was cancelled/);
    const more = await stageUpload(manager, { ownerType: "MOVE_OUT", category: "OTHER", fileName: "late.pdf", bytes: PDF });
    await expect(addDocuments(manager, "MOVE_OUT", m.id, [more.id])).rejects.toThrow(/was cancelled/);
    const kept = await db.document.findFirstOrThrow({ where: { ownerType: "MOVE_OUT", ownerId: m.id } });
    await expect(removeDocument(manager, kept.id, "tidy")).rejects.toThrow(/was cancelled/);
    // Below the application: a cancelled move-out cannot be changed, reopened or deleted.
    await expect(db.moveOut.update({ where: { id: m.id }, data: { status: "IN_PROGRESS" } })).rejects.toThrow(/cancelled move-out cannot be changed or reopened/);
    await expect(db.moveOut.delete({ where: { id: m.id } })).rejects.toThrow(/move-out records are kept/);
    // The tenant is still leaving: a new move-out, beside the cancelled one.
    const again = await startMoveOut(manager, t.agreement.id);
    expect(again.id).not.toBe(m.id);
    expect(await startMoveOut(manager, t.agreement.id)).toMatchObject({ id: again.id }); // opens the same one
    expect(await moveOutOn(t.agreement.id, today)).toBeNull();
    expect(await db.moveOut.count({ where: { agreementId: t.agreement.id } })).toBe(2);
  });

  it("a finalised move-out cannot be cancelled; finalise and cancel at the same moment: exactly one wins", async () => {
    const t = await tenancy();
    expect(await moveOutOn(t.agreement.id, today)).toBeNull();
    const done = await db.moveOut.findFirstOrThrow({ where: { agreementId: t.agreement.id } });
    await expect(cancelMoveOut(manager, done.id, { reason: "IN_ERROR", reasonOther: null })).rejects.toThrow(/has been finalised/);
    await expect(db.moveOut.update({ where: { id: done.id }, data: { status: "CANCELLED" } })).rejects.toThrow(/completed move-out cannot be changed/);

    const t2 = await tenancy();
    const m = await startMoveOut(manager, t2.agreement.id);
    await saveNotice(manager, m.id, notice);
    const results = await Promise.allSettled([finalizeMoveOut(manager, m.id, { actualDate: today, readiness: null }), cancelMoveOut(admin, m.id, { reason: "IN_ERROR", reasonOther: null })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const final = await db.moveOut.findUniqueOrThrow({ where: { id: m.id } });
    const ag = await db.agreement.findUniqueOrThrow({ where: { id: t2.agreement.id } });
    // Consistent either way: finalised and ended, or cancelled and still active.
    expect([`${final.status}/${ag.status}`]).toContain(final.status === "COMPLETED" ? "COMPLETED/ENDED" : "CANCELLED/ACTIVE");
  });

  it("the database refuses a second open move-out for an agreement and a cancelled one without who and why", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await expect(db.moveOut.create({ data: { agreementId: t.agreement.id, partyId: t.party.id, unitId: t.unit.id, initiatedById: manager.id } })).rejects.toThrow();
    await expect(db.moveOut.update({ where: { id: m.id }, data: { status: "CANCELLED" } })).rejects.toThrow();
    await expect(db.moveOut.update({ where: { id: m.id }, data: { unitId: (await createUnit(manager, { unitNumber: "X-9", floor: null, unitType: null, notes: null })).id } })).rejects.toThrow(/are fixed/);
  });

  it("cancelling the agreement (entered in error) waits until its move-out is cancelled", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await expect(cancelAgreement(manager, t.agreement.id, "Entered in error")).rejects.toThrow(/Cancel the move-out first/);
    await cancelMoveOut(manager, m.id, { reason: "WRONG_RECORD", reasonOther: null });
    await cancelAgreement(manager, t.agreement.id, "Entered in error");
    expect((await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } })).status).toBe("CANCELLED");
  });

  it("starting a move-out and cancelling the agreement at the same moment never leave a move-out on a cancelled agreement", async () => {
    for (let i = 0; i < 4; i++) {
      const t = await tenancy();
      await Promise.allSettled([startMoveOut(manager, t.agreement.id), cancelAgreement(admin, t.agreement.id, "Entered in error")]);
      const ag = await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } });
      const open = await db.moveOut.count({ where: { agreementId: t.agreement.id, status: "IN_PROGRESS" } });
      expect(ag.status === "CANCELLED" ? open : 1).toBe(ag.status === "CANCELLED" ? 0 : open);
    }
  });
});

// ---------------------------------------------------------------- rental agreements end only through a move-out

describe("a rental agreement ends only by finalising its move-out", () => {
  it("End agreement is refused for a rental (any role; the agreement unchanged); finance has no permission at all", async () => {
    const t = await tenancy();
    for (const who of [manager, admin]) await expect(endAgreement(who, t.agreement.id, today, "Moved out")).rejects.toThrow(/ended by finalising the tenant's move-out/);
    await expect(endAgreement(finance, t.agreement.id, today, "Moved out")).rejects.toThrow(/permission/);
    // Even with a move-out in progress, End agreement itself stays refused: only finalising ends it.
    await startMoveOut(manager, t.agreement.id);
    await expect(endAgreement(manager, t.agreement.id, today, "Moved out")).rejects.toThrow(/ended by finalising/);
    expect(await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } })).toMatchObject({ status: "ACTIVE", endDate: null });
  });

  it("the database refuses ending a rental (or shortening its end date) without its move-out in progress", async () => {
    const t = await tenancy();
    await expect(db.agreement.update({ where: { id: t.agreement.id }, data: { status: "ENDED", endDate: new Date(`${today}T00:00:00Z`) } })).rejects.toThrow(/ended by finalising its tenant move-out/);
    await expect(db.agreement.update({ where: { id: t.agreement.id }, data: { endDate: new Date(`${today}T00:00:00Z`) } })).rejects.toThrow(/ended by finalising/);
    await expect(db.$executeRaw`UPDATE "Agreement" SET "status" = 'ENDED' WHERE "id" = ${t.agreement.id}`).rejects.toThrow(/ended by finalising/);
    // Other changes are not affected: notes, and cancelling one entered in error.
    await db.agreement.update({ where: { id: t.agreement.id }, data: { notes: "checked" } });
    await cancelAgreement(manager, t.agreement.id, "Entered in error");
  });

  it("finalising ends it; a second or simultaneous finalisation is refused; another agreement's move-out cannot end it", async () => {
    const [a, b] = [await tenancy(), await tenancy()];
    const ma = await startMoveOut(manager, a.agreement.id);
    await saveNotice(manager, ma.id, notice);
    const results = await Promise.allSettled([1, 2, 3].map(() => finalizeMoveOut(manager, ma.id, { actualDate: today, readiness: null })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.auditEvent.count({ where: { entityId: a.agreement.id, action: "agreement.end" } })).toBe(1);
    expect((await db.agreement.findUniqueOrThrow({ where: { id: a.agreement.id } })).status).toBe("ENDED");
    // B's agreement, with A's (finalised) move-out as the claimed context: refused in the service and below it.
    const { endAgreementIn } = await import("@/server/services/property");
    await expect(db.$transaction((tx) => endAgreementIn(tx, manager, b.agreement.id, today, "x", { moveOutId: ma.id }))).rejects.toThrow(/ended by finalising/);
    expect((await db.agreement.findUniqueOrThrow({ where: { id: b.agreement.id } })).status).toBe("ACTIVE");
  });

  it("ownership and management agreements still end with End agreement; historical ended rentals are unaffected", async () => {
    const u = await createUnit(manager, { unitNumber: "O-1", floor: null, unitType: null, notes: null });
    const owned = await createAccount(manager, {
      party: { displayName: "Owner", phone: null, email: null, idNumber: null, notes: null }, accountType: "MANAGED", unitId: u.id, documents: docs,
      ownership: { startDate: start, purchaseDate: start, ownershipEvidence: "Title", reference: null, dueDay: 10, notes: null },
      management: { startDate: start, endDate: null, managementFeeAmount: 500_000, dueDay: 5, graceDays: null, reference: null, notes: null },
    });
    await endAgreement(manager, owned.management!.id, monthEnd(oct), "Owner takes over");
    await endAgreement(manager, owned.agreement.id, monthEnd(oct), "Sold");
    expect(await db.agreement.count({ where: { unitId: u.id, status: "ENDED" } })).toBe(2);
    // A rental entered as already ended (historical record): allowed, as before.
    const h = await createUnit(manager, { unitNumber: "O-2", floor: null, unitType: null, notes: null });
    const past = await createAccount(manager, {
      party: { displayName: "Former", phone: null, email: null, idNumber: null, notes: null }, accountType: "TENANT", unitId: h.id, documents: docs,
      tenancy: { startDate: addMonths(start, -6), endDate: addDays(start, -1), rentAmount: 1_000_000, depositAmount: null, dueDay: 5, graceDays: null, reference: null, lateFeeTerms: null, allocationTerms: null, notes: null },
    });
    expect(past.agreement.status).toBe("ENDED");
  });
});

// ---------------------------------------------------------------- I-2: billed months and credit notes

describe("I-2: ending before a billed month needs that month's invoice fully credited", () => {
  it("no invoice: any date from the start; unpaid, partly paid or fully paid: still billed (payments never count)", async () => {
    const t = await tenancy();
    expect(await billedThroughProblem(db, t.agreement.id, addDays(start, 3))).toBeNull();
    await issueBilling(finance, sep);
    await issueBilling(finance, oct);
    const octInv = await invoiceFor(t.agreement.id, oct);
    const blocked = (d: string) => billedThroughProblem(db, t.agreement.id, d);
    expect(await blocked(addDays(oct, 14))).toMatch(new RegExp(`billed to ${monthEnd(oct)} \\(invoice ${octInv.number}\\)`));
    expect(await blocked(monthEnd(sep))).toMatch(/billed to .*-31/);
    expect(await blocked(monthEnd(oct))).toBeNull();
    await pay(t.party.id, octInv.id, 1_000_000, "PART");
    expect(await blocked(addDays(oct, 14))).not.toBeNull();
    await pay(t.party.id, octInv.id, 2_000_000, "REST");
    expect(await blocked(addDays(oct, 14))).not.toBeNull();
  });

  it("fully credited: no longer blocks; partly credited: still blocks; a credit note on another invoice does not count", async () => {
    const t = await tenancy();
    await issueBilling(finance, sep);
    await issueBilling(finance, oct);
    const [sepInv, octInv] = [await invoiceFor(t.agreement.id, sep), await invoiceFor(t.agreement.id, oct)];
    await createCreditNote(admin, sepInv.id, 500_000, "Goodwill");
    expect(await billedThroughProblem(db, t.agreement.id, monthEnd(sep))).toMatch(new RegExp(octInv.number!)); // the credit is on September's invoice
    await createCreditNote(admin, octInv.id, 1_000_000, "Part of October");
    expect(await billedThroughProblem(db, t.agreement.id, monthEnd(sep))).toMatch(/a partial credit does not shorten/);
    expect(await billedThroughProblem(db, t.agreement.id, addDays(oct, 9))).not.toBeNull();
    await createCreditNote(admin, octInv.id, 2_000_000, "Rest of October: tenant left on 30 September");
    expect(await billedThroughProblem(db, t.agreement.id, monthEnd(sep))).toBeNull();
    expect(await billedThroughProblem(db, t.agreement.id, addDays(oct, 9))).toBeNull();
    expect(await billedThroughProblem(db, t.agreement.id, addDays(sep, 9))).toMatch(new RegExp(sepInv.number!)); // September is only partly credited
  });

  it("several invoices for one month (charge types billed separately): every one must be fully credited", async () => {
    const t = await tenancy();
    const { addAgreementCharge } = await import("@/server/services/property");
    await addAgreementCharge(manager, t.agreement.id, { category: "SERVICE_CHARGE", description: "Service", amount: 200_000, effectiveFrom: start, effectiveTo: null });
    await issueBilling(finance, oct, { categories: ["RENT"] });
    await issueBilling(finance, oct, { categories: ["SERVICE_CHARGE"] });
    const invoices = await db.invoice.findMany({ where: { agreementId: t.agreement.id }, orderBy: { total: "desc" } });
    expect(invoices).toHaveLength(2);
    await createCreditNote(admin, invoices[0].id, cents(invoices[0].total)!, "Rent reversed");
    expect(await billedThroughProblem(db, t.agreement.id, monthEnd(sep))).toMatch(new RegExp(invoices[1].number!));
    await createCreditNote(admin, invoices[1].id, cents(invoices[1].total)!, "Service reversed");
    expect(await billedThroughProblem(db, t.agreement.id, monthEnd(sep))).toBeNull();
  });

  it("manual Rent with a billing month counts as billed (it was missed before: the check read monthly invoices only)", async () => {
    const t = await tenancy();
    const inv = await createManualInvoice(admin, { partyId: t.party.id, unitId: t.unit.id, agreementId: t.agreement.id, notes: null, dueDate: today, lines: [{ category: "RENT", description: "Rent", amount: 3_000_000 }], rentMonth: oct }, { issue: true });
    expect(await billedThroughProblem(db, t.agreement.id, addDays(oct, 14))).toMatch(new RegExp(`billed to ${monthEnd(oct)}.*${inv.number}`));
    expect(await moveOutOn(t.agreement.id, addDays(oct, 14))).toMatch(/already been billed/);
    // A manual invoice without rent (no billing month) does not count.
    const t2 = await tenancy();
    await createManualInvoice(admin, { partyId: t2.party.id, unitId: t2.unit.id, agreementId: t2.agreement.id, notes: null, dueDate: today, lines: [{ category: "OTHER", description: "Key", amount: 50_000 }] }, { issue: true });
    expect(await billedThroughProblem(db, t2.agreement.id, addDays(oct, 14))).toBeNull();
  });

  it("bulk billing, early end through the move-out, then no billing after it and no second rent for a credited month", async () => {
    const [a, b] = [await tenancy(), await tenancy(2_000_000)];
    await issueBilling(finance, oct); // both tenants at once
    const octA = await invoiceFor(a.agreement.id, oct);
    const before = { balance: await accountBalance(finance, a.party.id) };
    expect(await moveOutOn(a.agreement.id, monthEnd(sep))).toMatch(new RegExp(`already been billed to ${monthEnd(oct)}.*fully credit`));
    expect(await billedThroughProblem(db, b.agreement.id, monthEnd(sep))).not.toBeNull(); // B billed in the same run
    await createCreditNote(admin, octA.id, 3_000_000, "Tenant left on 30 September");
    const m = await db.moveOut.findFirstOrThrow({ where: { agreementId: a.agreement.id } });
    await finalizeMoveOut(manager, m.id, { actualDate: monthEnd(sep), readiness: null });
    expect(await db.agreement.findUniqueOrThrow({ where: { id: a.agreement.id } })).toMatchObject({ status: "ENDED", endDate: new Date(`${monthEnd(sep)}T00:00:00Z`) });
    // Nothing was billed or reversed by ending; the credit note (issued by finance staff) is what changed the balance.
    expect((await accountBalance(finance, a.party.id)).outstanding).toBe(before.balance.outstanding - 3_000_000);
    expect((await previewBilling(finance, thisMonth)).invoices.some((i) => i.agreementId === a.agreement.id)).toBe(false);
    // October's rent stays billed (BilledCharge kept): never billed a second time, by a run or by hand.
    await expect(issueBilling(finance, oct)).rejects.toThrow(/nothing new to invoice.*already billed/);
    expect(await db.billedCharge.count({ where: { agreementId: a.agreement.id, periodStart: new Date(`${oct}T00:00:00Z`) } })).toBe(1);
    await expect(createManualInvoice(admin, { partyId: a.party.id, unitId: a.unit.id, agreementId: a.agreement.id, notes: null, dueDate: today, lines: [{ category: "RENT", description: "Rent", amount: 1 }], rentMonth: oct }, { issue: true })).rejects.toThrow(/already been billed|does not cover/);
    // Balances, statements and the reconciliation still agree.
    const statement = await accountStatement(finance, a.party.id, "1900-01-01", today);
    expect(statement.closing).toBe((await accountBalance(finance, a.party.id)).outstanding);
    expect((await reconciliationCheck(admin)).every((r) => r.matches)).toBe(true);
  });
});
