// Tenant move-out (2026-11-20): planning, inspection, meter readings, handover, financial review,
// documents and maintenance, and finalisation through the existing End agreement rules — documentation
// only: no money moves, the unit is not retired, and a finalised move-out is kept unchanged.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import { createAccount, createUnit, listUnits, retireUnit, type NewAccountInput } from "@/server/services/property";
import { issueBilling } from "@/server/services/billing";
import { accountBalance, recordPayment } from "@/server/services/finance";
import { createWorkOrder } from "@/server/services/operations";
import { addDocuments, stageUpload } from "@/server/services/documents";
import {
  finalizeMoveOut,
  getMoveOut,
  linkMoveOutWorkOrder,
  openMoveOutWorkOrder,
  recordMeterReading,
  saveMoveOutForm,
  saveHandover,
  saveInspection,
  saveNotice,
  setUnitReadiness,
  startMoveOut,
} from "@/server/services/move-out";
import { addDays, addMonths, monthEnd, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const admin = actor("ADMIN");
const manager = actor("MANAGER");
const finance = actor("FINANCE");
const today = todayISO();
const thisMonth = monthStart(today);
const start = addMonths(thisMonth, -3);
const lastMonth = addMonths(thisMonth, -1);
const docs = { account: [], agreement: [], management: [] };
const checks = { handedOver: true, keys: true, cards: true, remotes: true, belongings: true, inspection: true };
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

let n = 0;
async function tenancy() {
  const unit = await createUnit(manager, { unitNumber: `M-${++n}`, floor: null, unitType: null, notes: null });
  const input: NewAccountInput = {
    party: { displayName: `Mover ${n}`, phone: null, email: null, idNumber: null, notes: null },
    accountType: "TENANT", unitId: unit.id, documents: docs,
    tenancy: { startDate: start, endDate: null, rentAmount: 3_000_000, depositAmount: 6_000_000, dueDay: 5, graceDays: null, reference: `RA-${n}`, lateFeeTerms: null, allocationTerms: null, notes: null },
  };
  const a = await createAccount(manager, input);
  return { unit, party: a.party, agreement: a.agreement };
}
const money = async (partyId: string) => ({
  balance: await accountBalance(finance, partyId),
  invoices: await db.invoice.findMany({ where: { partyId }, orderBy: { id: "asc" } }),
  payments: await db.payment.findMany({ where: { partyId }, orderBy: { id: "asc" } }),
  credits: await db.creditNote.count(),
  allocations: await db.paymentAllocation.count(),
});
const notice = { noticeDate: today, expectedDate: monthEnd(thisMonth), noticeSubmittedBy: null, noticeReceivedById: null, reason: "RELOCATING", reasonOther: null, notes: null };

beforeEach(async () => {
  await resetTestData();
  await db.building.create({ data: { name: "Move-out Building" } });
  for (const a of [admin, manager, finance]) await db.user.create({ data: { id: a.id, email: a.email, name: a.name, role: a.role, passwordHash: "x" } });
});

describe("starting a move-out", () => {
  it("is for an active rental agreement, once (starting again opens the same one), by those who manage agreements", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    expect(m).toMatchObject({ agreementId: t.agreement.id, partyId: t.party.id, unitId: t.unit.id, status: "IN_PROGRESS" });
    expect((await startMoveOut(admin, t.agreement.id)).id).toBe(m.id);
    const both = await Promise.all([tenancy().then((x) => x.agreement.id)]).then(([id]) => Promise.allSettled([startMoveOut(manager, id), startMoveOut(admin, id)]));
    expect(new Set(both.map((r) => (r as PromiseFulfilledResult<{ id: string }>).value.id)).size).toBe(1);
    for (const role of ["FINANCE", "OPERATIONS", "AUDITOR"] as const) await expect(startMoveOut(actor(role), t.agreement.id)).rejects.toThrow(/permission/);
    expect(await db.auditEvent.count({ where: { entityId: m.id, action: "move_out.start" } })).toBe(1);
  });

  it("is refused for an ownership record and for an agreement already ended", async () => {
    const unit = await createUnit(manager, { unitNumber: "O-1", floor: null, unitType: null, notes: null });
    const o = await createAccount(manager, { party: { displayName: "Owner", phone: null, email: null, idNumber: null, notes: null }, accountType: "OWNER", unitId: unit.id, documents: docs, ownership: { startDate: start, purchaseDate: start, ownershipEvidence: "Sale", reference: null, dueDay: null, notes: null } });
    await expect(startMoveOut(manager, o.agreement.id)).rejects.toThrow(/rent-paying tenant's rental agreement/);
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await saveNotice(manager, m.id, notice);
    await finalizeMoveOut(manager, m.id, { actualDate: monthEnd(thisMonth), readiness: null });
    // A rental recorded as already ended (historical; ending one directly is refused by the database since 2026-11-23).
    const u2 = await createUnit(manager, { unitNumber: "O-2", floor: null, unitType: null, notes: null });
    const past = await createAccount(manager, {
      party: { displayName: "Former", phone: null, email: null, idNumber: null, notes: null }, accountType: "TENANT", unitId: u2.id, documents: docs,
      tenancy: { startDate: addMonths(start, -6), endDate: addDays(start, -1), rentAmount: 1_000_000, depositAmount: null, dueDay: 5, graceDays: null, reference: null, lateFeeTerms: null, allocationTerms: null, notes: null },
    });
    await expect(startMoveOut(manager, past.agreement.id)).rejects.toThrow(/already been ended/);
  });
});

describe("notice and planning", () => {
  it("validates the dates and the reason, and does not change the agreement", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await expect(saveNotice(manager, m.id, { ...notice, noticeDate: addDays(today, 1) })).rejects.toThrow(/cannot be in the future/);
    await expect(saveNotice(manager, m.id, { ...notice, noticeDate: today, expectedDate: addDays(today, -1) })).rejects.toThrow(/before the notice was received/);
    await expect(saveNotice(manager, m.id, { ...notice, noticeDate: null, expectedDate: addDays(start, -1) })).rejects.toThrow(/before the agreement started/);
    await expect(saveNotice(manager, m.id, { ...notice, reason: "BORED" })).rejects.toThrow(/from the list/);
    await expect(saveNotice(manager, m.id, { ...notice, reason: "OTHER", reasonOther: " " })).rejects.toThrow(/Describe the move-out reason/);
    await expect(saveNotice(manager, m.id, { ...notice, noticeReceivedById: "nobody" })).rejects.toThrow(/staff member/);
    const before = await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } });
    await saveNotice(manager, m.id, { ...notice, reason: "OTHER", reasonOther: "Job transfer", noticeReceivedById: manager.id });
    expect(await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } })).toEqual(before);
    expect(await db.moveOut.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ reason: "OTHER", reasonOther: "Job transfer", noticeReceivedById: manager.id });
    expect(await db.auditEvent.count({ where: { entityId: m.id, action: "move_out.notice" } })).toBe(1);
  });
});

describe("inspection, meter readings and handover", () => {
  it("records the inspection and damage; evidence must be this move-out's own photos", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    const other = await startMoveOut(manager, (await tenancy()).agreement.id);
    const photo = await stageUpload(manager, { ownerType: "MOVE_OUT", category: "INSPECTION_PHOTO", fileName: "sink.pdf", bytes: PDF });
    await addDocuments(manager, "MOVE_OUT", m.id, [photo.id]);
    const foreign = await stageUpload(manager, { ownerType: "MOVE_OUT", category: "DAMAGE_EVIDENCE", fileName: "x.pdf", bytes: PDF });
    await addDocuments(manager, "MOVE_OUT", other.id, [foreign.id]);
    const inspection = (evidenceIds: string[]) => ({ date: today, time: "10:30", inspector: "J. Doe", tenantPresent: true, notes: null, items: [{ area: "KITCHEN", item: "Sink", condition: "MINOR", notes: null }], damages: [{ item: "Sink", description: "Chipped enamel", severity: "MINOR", action: "Repair", maintenance: true, evidenceIds }], completed: true });
    await expect(saveInspection(manager, m.id, inspection([foreign.id]))).rejects.toThrow(/not one of this move-out's documents/);
    await expect(saveInspection(manager, m.id, { ...inspection([]), date: addDays(today, 2) })).rejects.toThrow(/future/);
    await saveInspection(manager, m.id, inspection([photo.id]));
    expect((await db.moveOut.findUniqueOrThrow({ where: { id: m.id } })).inspection).toMatchObject({ completed: true, damages: [{ item: "Sink", evidenceIds: [photo.id] }] });
    expect(await db.invoice.count({ where: { partyId: t.party.id, kind: "MANUAL" } })).toBe(0); // damage creates no charge
  });

  it("meter readings: validated, kept as history (append-only), with the previous reading shown", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await expect(recordMeterReading(manager, m.id, { meterType: "GAS", meterRef: null, reading: "1", readingDate: today, notes: null })).rejects.toThrow(/meter type/);
    await expect(recordMeterReading(manager, m.id, { meterType: "WATER", meterRef: null, reading: "-4", readingDate: today, notes: null })).rejects.toThrow(/as a number/);
    await expect(recordMeterReading(manager, m.id, { meterType: "WATER", meterRef: null, reading: "4", readingDate: addDays(today, 1), notes: null })).rejects.toThrow(/future/);
    await db.meterReading.create({ data: { unitId: t.unit.id, meterType: "ELECTRICITY", meterRef: "E-1", reading: "1200.5", readingDate: new Date(`${start}T00:00:00Z`), recordedById: manager.id } });
    const r = await recordMeterReading(manager, m.id, { meterType: "ELECTRICITY", meterRef: "E-1", reading: "1,350.250", readingDate: today, notes: "Photo taken" });
    expect(r.reading.toString()).toBe("1350.25");
    const view = await getMoveOut(manager, m.id);
    expect(view?.readings[0].previous).toEqual({ reading: "1200.5", readingDate: start });
    await expect(db.meterReading.update({ where: { id: r.id }, data: { reading: "1" } })).rejects.toThrow();
    await expect(db.meterReading.delete({ where: { id: r.id } })).rejects.toThrow();
  });

  it("handover: never more keys returned than issued; outstanding items require attention", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    const keys = [{ name: "Main door keys", issued: 2, returned: 1, notes: null }];
    await expect(saveHandover(manager, m.id, { keys: [{ name: "Access cards", issued: 1, returned: 3, notes: null }], checks, completed: false })).rejects.toThrow(/more returned/);
    await saveHandover(manager, m.id, { date: today, time: "16:00", receivedBy: "Caretaker", tenantRepresentative: "Self", notes: null, keys, checks, completed: true });
    expect((await getMoveOut(manager, m.id))?.progress.handover).toMatchObject({ completed: true });
    const { sectionStatuses } = await import("@/lib/move-out");
    expect(sectionStatuses((await getMoveOut(manager, m.id))!.progress).keys).toBe("ATTENTION");
  });
});

describe("the single move-out form", () => {
  const form = (over: Partial<Parameters<typeof saveMoveOutForm>[2]> = {}): Parameters<typeof saveMoveOutForm>[2] => ({
    notice: { noticeDate: today, expectedDate: monthEnd(thisMonth), reason: "RELOCATING", reasonOther: null, notes: "Moving to Kisumu" },
    inspection: {
      completed: true,
      notes: "Good overall",
      items: [{ area: "GENERAL", item: "Plumbing", condition: "MINOR", notes: "Dripping tap" }],
      damageFound: true,
      damages: [{ item: "Kitchen", description: "Cracked sink basin", notes: "Leaks under the counter" }],
      outstanding: { maintenance: true, maintenanceNote: "Sink", cleaning: true, other: false, otherNote: null },
    },
    handover: { keys: [{ name: "Main door key", issued: 2, returned: 2, notes: null }], completed: true, notes: null },
    meterReadings: [{ meterType: "ELECTRICITY", meterRef: "E-1", reading: "1,350.25", readingDate: today, notes: null }],
    ...over,
  });

  it("saves every section in one transaction; the money and the agreement are unchanged; figures are read-only for finance", async () => {
    const t = await tenancy();
    await issueBilling(finance, lastMonth);
    await recordPayment(admin, { partyId: t.party.id, method: "MPESA", reference: "MOVE1", amount: 1_000_000, receivedDate: today, evidenceNote: null }, { verify: true });
    const m = await startMoveOut(manager, t.agreement.id);
    const before = await money(t.party.id);
    const agBefore = await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } });
    expect(await saveMoveOutForm(manager, m.id, form())).toEqual({ finalized: false, readings: 1 });
    const saved = await db.moveOut.findUniqueOrThrow({ where: { id: m.id }, include: { meterReadings: true } });
    expect(saved).toMatchObject({ reason: "RELOCATING", notes: "Moving to Kisumu", status: "IN_PROGRESS" });
    expect(saved.inspection).toMatchObject({ completed: true, damageFound: true, damages: [{ item: "Kitchen", severity: "MINOR", notes: "Leaks under the counter" }], outstanding: { maintenance: true, cleaning: true } });
    expect(saved.handover).toMatchObject({ completed: true, keys: [{ name: "Main door key", issued: 2, returned: 2 }] });
    expect(saved.meterReadings.map((r) => r.reading.toString())).toEqual(["1350.25"]);
    expect(await money(t.party.id)).toEqual(before);
    expect(await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } })).toEqual(agBefore);
    // Saving the same form again writes no new audit entries for unchanged parts (and records only new readings).
    const audits = await db.auditEvent.count({ where: { entityId: m.id } });
    await saveMoveOutForm(manager, m.id, form({ meterReadings: [] }));
    expect(await db.auditEvent.count({ where: { entityId: m.id } })).toBe(audits);
    const view = (await getMoveOut(finance, m.id))!;
    expect(view.finance).toMatchObject({ outstanding: 3_000_000, unallocated: 1_000_000, openInvoices: 1 });
    expect(view.unitMeters).toEqual([expect.objectContaining({ meterType: "ELECTRICITY", meterRef: "E-1", lastReading: "1350.25", thisMoveOut: true })]);
    await expect(saveMoveOutForm(finance, m.id, form())).rejects.toThrow(/permission/);
  });

  it("a refused save changes nothing (a bad reading, more keys returned than issued, damage Yes without one, Other without a description)", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    const refused = [
      form({ meterReadings: [{ meterType: "WATER", meterRef: null, reading: "-3", readingDate: today, notes: null }] }),
      form({ handover: { keys: [{ name: "Card", issued: 1, returned: 2, notes: null }], completed: true, notes: null } }),
      form({ inspection: { completed: true, notes: null, items: [], damageFound: true, damages: [], outstanding: null } }),
      form({ notice: { noticeDate: today, expectedDate: null, reason: "OTHER", reasonOther: " ", notes: null } }),
    ];
    for (const f of refused) await expect(saveMoveOutForm(manager, m.id, f)).rejects.toThrow();
    expect(await db.moveOut.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ reason: null, inspection: null, handover: null });
    expect(await db.meterReading.count()).toBe(0);
  });

  it("keeps what an earlier (step-by-step) record held that the form does not show", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await saveInspection(manager, m.id, { date: today, time: "10:00", inspector: "Amina", tenantPresent: true, notes: null, items: [{ area: "KITCHEN", item: "Sink", condition: "MAJOR", notes: null }], damages: [], completed: false });
    await saveHandover(manager, m.id, { date: today, time: null, receivedBy: "Caretaker", tenantRepresentative: null, notes: null, keys: [], checks: { ...checks, belongings: true }, completed: false });
    await saveMoveOutForm(manager, m.id, form({ meterReadings: [] }));
    const after = await db.moveOut.findUniqueOrThrow({ where: { id: m.id } });
    expect(after.inspection).toMatchObject({ inspector: "Amina", time: "10:00", tenantPresent: true });
    expect((after.inspection as { items: { area: string }[] }).items.map((i) => i.area).sort()).toEqual(["GENERAL", "KITCHEN"]);
    expect(after.handover).toMatchObject({ receivedBy: "Caretaker", checks: { belongings: true }, completed: true });
  });

  it("Finalize saves the form and ends the agreement in one step; the reason is still required", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await expect(saveMoveOutForm(manager, m.id, form({ notice: { noticeDate: null, expectedDate: null, reason: null, reasonOther: null, notes: null } }), { actualDate: today, readiness: null })).rejects.toThrow(/reason/);
    expect((await db.moveOut.findUniqueOrThrow({ where: { id: m.id } })).inspection).toBeNull(); // nothing saved
    expect(await saveMoveOutForm(manager, m.id, form(), { actualDate: today, readiness: "MAINTENANCE_REQUIRED" })).toEqual({ finalized: true, readings: 1 });
    expect(await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } })).toMatchObject({ status: "ENDED", endReason: "Move-out: Tenant relocating" });
    expect(await db.moveOut.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "COMPLETED", completedById: manager.id });
    expect((await db.unit.findUniqueOrThrow({ where: { id: t.unit.id } })).readiness).toBe("MAINTENANCE_REQUIRED");
    await expect(saveMoveOutForm(manager, m.id, form(), { actualDate: today, readiness: null })).rejects.toThrow(/finalised/);
  });

  it("an earlier financial review stays readable (read-only)", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await db.moveOut.update({ where: { id: m.id }, data: { financialReview: { notes: "Owes last month", depositReceived: "60000.00", depositNotes: null, proposedRefund: null, proposedDeductions: null, deductionReason: null, reviewed: true } } });
    expect((await getMoveOut(manager, m.id))!.earlierReview).toMatchObject({ depositReceived: "60000.00" });
  });
});

describe("maintenance", () => {
  it("opens a work order for the unit only when asked, or links one of the same unit", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    expect(await db.workOrder.count()).toBe(0); // nothing automatic
    const w = await openMoveOutWorkOrder(manager, m.id, { title: "Repair sink", description: "Chipped", priority: "MEDIUM" });
    expect(w).toMatchObject({ unitId: t.unit.id, moveOutId: m.id, reportedVia: "Move-out inspection" });
    const existing = await createWorkOrder(manager, { title: "Repaint", description: null, unitId: t.unit.id, location: null, priority: "LOW", reportedVia: null });
    await linkMoveOutWorkOrder(manager, m.id, existing.id);
    await expect(linkMoveOutWorkOrder(manager, m.id, existing.id)).rejects.toThrow(/already linked/);
    const elsewhere = await createWorkOrder(manager, { title: "Other unit", description: null, unitId: (await tenancy()).unit.id, location: null, priority: "LOW", reportedVia: null });
    await expect(linkMoveOutWorkOrder(manager, m.id, elsewhere.id)).rejects.toThrow(/of this unit/);
    await expect(openMoveOutWorkOrder(finance, m.id, { title: "x y z", description: null, priority: "LOW" })).rejects.toThrow(/permission/);
  });
});

describe("finalising", () => {
  it("needs the reason; ends the agreement on the move-out date through the existing rules; changes no money; never retires", async () => {
    const t = await tenancy();
    await issueBilling(finance, lastMonth);
    const m = await startMoveOut(manager, t.agreement.id);
    await expect(finalizeMoveOut(manager, m.id, { actualDate: monthEnd(lastMonth), readiness: null })).rejects.toThrow(/Record the move-out reason/);
    await saveNotice(manager, m.id, { ...notice, reason: "MUTUAL" });
    // The existing rule: not before a month already billed.
    await expect(finalizeMoveOut(manager, m.id, { actualDate: addDays(lastMonth, 10), readiness: null })).rejects.toThrow(/already been billed to/);
    expect((await db.moveOut.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("IN_PROGRESS"); // nothing half-done
    const before = await money(t.party.id);
    await finalizeMoveOut(manager, m.id, { actualDate: monthEnd(lastMonth), readiness: "INSPECTION_PENDING" });
    const ag = await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } });
    expect([ag.status, ag.endDate?.toISOString().slice(0, 10), ag.endReason]).toEqual(["ENDED", monthEnd(lastMonth), "Move-out: Mutual agreement"]);
    expect(await db.moveOut.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "COMPLETED", completedById: manager.id });
    expect(await money(t.party.id)).toEqual(before);
    const u = (await listUnits(manager)).find((x) => x.id === t.unit.id);
    expect([u?.occupancy, u?.isActive]).toEqual(["VACANT", true]);
    expect((await db.unit.findUniqueOrThrow({ where: { id: t.unit.id } })).readiness).toBe("INSPECTION_PENDING");
    expect(await db.auditEvent.count({ where: { entityId: m.id, action: "move_out.finalize" } })).toBe(1);
    expect(await db.auditEvent.count({ where: { entityId: t.agreement.id, action: "agreement.end" } })).toBe(1);
  });

  it("a later move-out date: the tenancy stays in force (and billable) until that date", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await saveNotice(manager, m.id, notice);
    await finalizeMoveOut(manager, m.id, { actualDate: monthEnd(thisMonth), readiness: null });
    expect((await listUnits(manager)).find((x) => x.id === t.unit.id)?.occupancy).toBe("RENTED");
  });

  it("finalises once: a double or simultaneous request, and any change afterwards, are refused — also directly in the database", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await saveNotice(manager, m.id, notice);
    const results = await Promise.allSettled([finalizeMoveOut(manager, m.id, { actualDate: monthEnd(thisMonth), readiness: null }), finalizeMoveOut(admin, m.id, { actualDate: monthEnd(thisMonth), readiness: null })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(String((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/has been finalised/);
    await expect(saveNotice(manager, m.id, notice)).rejects.toThrow(/finalised/);
    await expect(recordMeterReading(manager, m.id, { meterType: "WATER", meterRef: null, reading: "1", readingDate: today, notes: null })).rejects.toThrow(/finalised/);
    await expect(db.moveOut.update({ where: { id: m.id }, data: { notes: "changed" } })).rejects.toThrow();
    await expect(db.moveOut.delete({ where: { id: m.id } })).rejects.toThrow();
    // No work order is opened from (or linked to) a finalised move-out (owner decision 2026-11-23); later
    // repairs are opened from Maintenance for the unit.
    await expect(openMoveOutWorkOrder(manager, m.id, { title: "Repaint after move-out", description: null, priority: "LOW" })).rejects.toThrow(/has been finalised/);
  });

  it("only those who manage agreements finalise", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await saveNotice(manager, m.id, notice);
    for (const role of ["FINANCE", "OPERATIONS", "AUDITOR"] as const) await expect(finalizeMoveOut(actor(role), m.id, { actualDate: monthEnd(thisMonth), readiness: null })).rejects.toThrow(/permission/);
  });
});

describe("unit readiness", () => {
  it("is set by those who manage units, audited, separate from occupancy; not on a retired unit", async () => {
    const u = await createUnit(manager, { unitNumber: "R-9", floor: null, unitType: null, notes: null });
    await setUnitReadiness(manager, u.id, "CLEANING_REQUIRED");
    expect((await db.unit.findUniqueOrThrow({ where: { id: u.id } })).readiness).toBe("CLEANING_REQUIRED");
    expect((await listUnits(manager)).find((x) => x.id === u.id)).toMatchObject({ occupancy: "VACANT", readiness: "CLEANING_REQUIRED" });
    await expect(setUnitReadiness(manager, u.id, "SHINY")).rejects.toThrow(/from the list/);
    await expect(setUnitReadiness(finance, u.id, "READY")).rejects.toThrow(/permission/);
    expect(await db.auditEvent.count({ where: { entityId: u.id, action: "unit.readiness" } })).toBe(1);
    await retireUnit(manager, u.id, { reason: "REMOVED", otherReason: null, notes: null });
    await expect(setUnitReadiness(manager, u.id, "READY")).rejects.toThrow(/retired/);
  });
});

describe("the move-out record", () => {
  it("shows its own history (who did what, when) to those who may view agreements", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await saveNotice(manager, m.id, notice);
    await finalizeMoveOut(manager, m.id, { actualDate: today, readiness: "INSPECTION_PENDING" });
    const view = (await getMoveOut(finance, m.id))!;
    expect(view.history.map((h) => h.action)).toEqual(["move_out.finalize", "move_out.notice", "move_out.start"]);
    expect(view.history.every((h) => h.actor && h.summary)).toBe(true);
    expect(view.moveOut.unit.readiness).toBe("INSPECTION_PENDING");
    expect(view.progress.status).toBe("COMPLETED");
  });
});

describe("Move-Out from the Units & Accounts register", () => {
  const row = async (unitId: string) => (await listUnits(manager)).find((x) => x.id === unitId)!.moveOut;

  it("is offered for the tenant's rental agreement in force; it then opens the move-out in progress (never a second one)", async () => {
    const t = await tenancy();
    expect(await row(t.unit.id)).toEqual({ agreementId: t.agreement.id, inProgressId: null });
    const m = await startMoveOut(manager, t.agreement.id);
    expect(await row(t.unit.id)).toEqual({ agreementId: t.agreement.id, inProgressId: m.id });
    // Starting again (a second click, or a replayed request) opens the same move-out.
    expect((await startMoveOut(manager, t.agreement.id)).id).toBe(m.id);
    expect(await db.moveOut.count({ where: { agreementId: t.agreement.id } })).toBe(1);
  });

  it("a cancelled move-out does not count (a new one can be started); after finalising, nothing is offered", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    const { cancelMoveOut } = await import("@/server/services/move-out");
    await cancelMoveOut(manager, m.id, { reason: "IN_ERROR", reasonOther: null });
    expect(await row(t.unit.id)).toEqual({ agreementId: t.agreement.id, inProgressId: null });
    const again = await startMoveOut(manager, t.agreement.id);
    await saveNotice(manager, again.id, notice);
    await finalizeMoveOut(manager, again.id, { actualDate: monthEnd(thisMonth), readiness: null }); // ended, in force until month end
    expect(await row(t.unit.id)).toBeNull();
  });

  it("is not offered for an owner, a managed unit, a vacant unit or a tenancy that has not started; the service refuses those agreements too", async () => {
    const owned = await createUnit(manager, { unitNumber: "OW-1", floor: null, unitType: null, notes: null });
    const o = await createAccount(manager, { party: { displayName: "Owner", phone: null, email: null, idNumber: null, notes: null }, accountType: "OWNER", unitId: owned.id, documents: docs, ownership: { startDate: start, purchaseDate: start, ownershipEvidence: "Sale", reference: null, dueDay: null, notes: null } });
    const managed = await createUnit(manager, { unitNumber: "MG-1", floor: null, unitType: null, notes: null });
    const mg = await createAccount(manager, {
      party: { displayName: "Managed", phone: null, email: null, idNumber: null, notes: null }, accountType: "MANAGED", unitId: managed.id, documents: docs,
      ownership: { startDate: start, purchaseDate: start, ownershipEvidence: "Title", reference: null, dueDay: null, notes: null },
      management: { startDate: start, endDate: null, managementFeeAmount: 500_000, dueDay: 5, graceDays: null, reference: null, notes: null },
    });
    const vacant = await createUnit(manager, { unitNumber: "VC-1", floor: null, unitType: null, notes: null });
    const later = await createUnit(manager, { unitNumber: "FT-1", floor: null, unitType: null, notes: null });
    const future = await createAccount(manager, {
      party: { displayName: "Future", phone: null, email: null, idNumber: null, notes: null }, accountType: "TENANT", unitId: later.id, documents: docs,
      tenancy: { startDate: addDays(today, 10), endDate: null, rentAmount: 1_000_000, depositAmount: null, dueDay: 5, graceDays: null, reference: null, lateFeeTerms: null, allocationTerms: null, notes: null },
    });
    for (const u of [owned, managed, vacant, later]) expect(await row(u.id)).toBeNull();
    await expect(startMoveOut(manager, o.agreement.id)).rejects.toThrow(/rent-paying tenant's rental agreement/);
    await expect(startMoveOut(manager, mg.management!.id)).rejects.toThrow(/rent-paying tenant's rental agreement/);
    expect(future.agreement.status).toBe("ACTIVE"); // not in force yet: not offered in the register
  });

  it("only those who manage agreements can start one (finance and operations are refused by the service)", async () => {
    const t = await tenancy();
    await expect(startMoveOut(finance, t.agreement.id)).rejects.toThrow(/permission/);
    await expect(startMoveOut(actor("OPERATIONS"), t.agreement.id)).rejects.toThrow(/permission/);
    expect(await db.moveOut.count()).toBe(0);
  });
});
