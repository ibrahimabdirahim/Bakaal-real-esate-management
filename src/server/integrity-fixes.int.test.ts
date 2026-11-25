// The three pre-release integrity fixes (2026-11-23): the integrity check knows move-out documents (and
// finds genuinely wrong ones); work orders are not opened or linked on a finalised or cancelled move-out
// (in the service, whatever the page shows); a unit is never retired while receiving a new agreement.
// Runs only against the test database (assertTestDatabase).
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, endRentalByMoveOut, resetTestData } from "@/server/testing";
import { createAccount, createUnit, retireUnit, type NewAccountInput } from "@/server/services/property";
import { addDocuments, removeDocument, stageUpload } from "@/server/services/documents";
import { cancelMoveOut, finalizeMoveOut, linkMoveOutWorkOrder, openMoveOutWorkOrder, saveNotice, startMoveOut } from "@/server/services/move-out";
import { createWorkOrder } from "@/server/services/operations";
import { addDays, addMonths, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const admin = actor("ADMIN");
const manager = actor("MANAGER");
const finance = actor("FINANCE");
const operations = actor("OPERATIONS");
const today = todayISO();
const start = addMonths(monthStart(today), -3);
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const docs = { account: [], agreement: [], management: [] };
const notice = { noticeDate: today, expectedDate: today, noticeSubmittedBy: null, noticeReceivedById: null, reason: "RELOCATING", reasonOther: null, notes: null };
const REMOVED = { reason: "REMOVED", otherReason: null, notes: null };

/** The integrity check exactly as `npm run db:check` runs it (the same SQL file), by check name. */
async function integrity(): Promise<Record<string, number>> {
  const sql = readFileSync("scripts/check-integrity.sql", "utf8").replace(/^--.*$/gm, "");
  const rows = await db.$queryRawUnsafe<{ check: string; problems: bigint }[]>(sql);
  return Object.fromEntries(rows.map((r) => [r.check, Number(r.problems)]));
}
const MISSING = "attached document whose record is missing";
const CATEGORY = "move-out document with a category not used for move-outs";
const AFTER_CANCEL = "document attached to or removed from a cancelled move-out after it was cancelled";
const RETIRED = "agreement in force or starting later on a retired unit";

let n = 0;
const tenantInput = (unitId: string, startDate = start): NewAccountInput => ({
  party: { displayName: `Tenant ${++n}`, phone: null, email: null, idNumber: null, notes: null },
  accountType: "TENANT", unitId, documents: docs,
  tenancy: { startDate, endDate: null, rentAmount: 2_000_000, depositAmount: null, dueDay: 5, graceDays: null, reference: null, lateFeeTerms: null, allocationTerms: null, notes: null },
});
const newUnit = () => createUnit(manager, { unitNumber: `I-${++n}`, floor: null, unitType: null, notes: null });
async function tenancy() {
  const unit = await newUnit();
  const a = await createAccount(manager, tenantInput(unit.id));
  return { unit, party: a.party, agreement: a.agreement };
}
async function moveOutDoc(moveOutId: string, category: "MOVE_OUT_NOTICE" | "INSPECTION_PHOTO" = "MOVE_OUT_NOTICE") {
  const staged = await stageUpload(manager, { ownerType: "MOVE_OUT", category, fileName: "notice.pdf", bytes: PDF });
  await addDocuments(manager, "MOVE_OUT", moveOutId, [staged.id]);
  return db.document.findUniqueOrThrow({ where: { id: staged.id } });
}
/** A document row written straight to the database (to stand for data that went wrong). */
const rawDoc = (data: { ownerId: string; category: "MOVE_OUT_NOTICE" | "ID_DOCUMENT"; attachedAt: Date; removedAt?: Date }) =>
  db.document.create({ data: { ownerType: "MOVE_OUT", storageKey: `2026/11/${randomUUID()}.pdf`, originalName: "x.pdf", mimeType: "application/pdf", sizeBytes: 10, sha256: "0".repeat(64), uploadedById: manager.id, ...data } });

beforeEach(async () => {
  await resetTestData();
  await db.building.create({ data: { name: "Integrity Building" } });
  for (const a of [admin, manager, finance, operations]) await db.user.create({ data: { id: a.id, email: a.email, name: a.name, role: a.role, passwordHash: "x" } });
});

// ---------------------------------------------------------------- 1. integrity check: move-out documents

describe("integrity check: move-out documents", () => {
  it("valid move-out documents are not flagged: in progress, finalised (also added afterwards) and cancelled (added before)", async () => {
    const [a, b, c] = [await tenancy(), await tenancy(), await tenancy()];
    const inProgress = await startMoveOut(manager, a.agreement.id);
    await moveOutDoc(inProgress.id);
    const done = await startMoveOut(manager, b.agreement.id);
    await moveOutDoc(done.id);
    await saveNotice(manager, done.id, notice);
    await finalizeMoveOut(manager, done.id, { actualDate: today, readiness: null });
    await moveOutDoc(done.id, "INSPECTION_PHOTO"); // a finalised move-out may still receive documents
    const cancelled = await startMoveOut(manager, c.agreement.id);
    const kept = await moveOutDoc(cancelled.id);
    await cancelMoveOut(manager, cancelled.id, { reason: "IN_ERROR", reasonOther: null });
    await expect(removeDocument(manager, kept.id, "tidy")).rejects.toThrow(/was cancelled/);
    expect(await db.document.count({ where: { ownerType: "MOVE_OUT", removedAt: null } })).toBe(4);
    const r = await integrity();
    expect([r[MISSING], r[CATEGORY], r[AFTER_CANCEL]]).toEqual([0, 0, 0]);
    expect(Object.values(r).every((v) => v === 0)).toBe(true);
  });

  it("finds what is genuinely wrong: a document of a move-out that does not exist, a category not used for move-outs, and changes after cancellation", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    await rawDoc({ ownerId: "no-such-move-out", category: "MOVE_OUT_NOTICE", attachedAt: new Date() });
    await rawDoc({ ownerId: m.id, category: "ID_DOCUMENT", attachedAt: new Date() });
    const beforeCancel = await rawDoc({ ownerId: m.id, category: "MOVE_OUT_NOTICE", attachedAt: new Date(Date.now() - 60_000) });
    await cancelMoveOut(manager, m.id, { reason: "IN_ERROR", reasonOther: null });
    const cancelledAt = (await db.moveOut.findUniqueOrThrow({ where: { id: m.id } })).cancelledAt!;
    await rawDoc({ ownerId: m.id, category: "MOVE_OUT_NOTICE", attachedAt: new Date(cancelledAt.getTime() + 60_000) }); // attached after
    await db.document.update({ where: { id: beforeCancel.id }, data: { removedAt: new Date(cancelledAt.getTime() + 60_000), removedById: manager.id } }); // removed after
    const r = await integrity();
    expect([r[MISSING], r[CATEGORY], r[AFTER_CANCEL]]).toEqual([1, 1, 2]);
    // Reporting changes nothing: every document is still there as it was.
    expect(await db.document.count({ where: { ownerType: "MOVE_OUT" } })).toBe(4);
  });
});

// ---------------------------------------------------------------- 2. work orders on closed move-outs

describe("work orders and closed move-outs", () => {
  it("open and link work orders only while the move-out is in progress, whatever the request; nothing is created or changed when refused", async () => {
    const [a, b, c] = [await tenancy(), await tenancy(), await tenancy()];
    const open = await startMoveOut(manager, a.agreement.id);
    const unitWo = await createWorkOrder(manager, { unitId: a.unit.id, title: "Paint", description: null, location: null, priority: "LOW", reportedVia: null });
    // In progress: allowed, linked and audited.
    const w = await openMoveOutWorkOrder(manager, open.id, { title: "Fix sink", description: null, priority: "MEDIUM" });
    await linkMoveOutWorkOrder(manager, open.id, unitWo.id);
    expect(await db.workOrder.count({ where: { moveOutId: open.id } })).toBe(2);
    expect(await db.auditEvent.count({ where: { entityId: open.id, action: { in: ["move_out.work_order", "move_out.work_order_link"] } } })).toBe(2);
    expect(w.moveOutId).toBe(open.id);

    // Finalised and cancelled: refused.
    const done = await startMoveOut(manager, b.agreement.id);
    await saveNotice(manager, done.id, notice);
    await finalizeMoveOut(manager, done.id, { actualDate: today, readiness: null });
    const cancelled = await startMoveOut(manager, c.agreement.id);
    await cancelMoveOut(manager, cancelled.id, { reason: "IN_ERROR", reasonOther: null });
    const spare = [
      await createWorkOrder(manager, { unitId: b.unit.id, title: "Spare B", description: null, location: null, priority: "LOW", reportedVia: null }),
      await createWorkOrder(manager, { unitId: c.unit.id, title: "Spare C", description: null, location: null, priority: "LOW", reportedVia: null }),
    ];
    const before = { orders: await db.workOrder.count(), audits: await db.auditEvent.count() };
    await expect(openMoveOutWorkOrder(manager, done.id, { title: "Late repair", description: null, priority: "HIGH" })).rejects.toThrow(/has been finalised/);
    await expect(linkMoveOutWorkOrder(admin, done.id, spare[0].id)).rejects.toThrow(/has been finalised/);
    await expect(openMoveOutWorkOrder(admin, cancelled.id, { title: "Late repair", description: null, priority: "HIGH" })).rejects.toThrow(/was cancelled/);
    await expect(linkMoveOutWorkOrder(manager, cancelled.id, spare[1].id)).rejects.toThrow(/was cancelled/);
    expect({ orders: await db.workOrder.count(), audits: await db.auditEvent.count() }).toEqual(before);
    expect((await db.workOrder.findMany({ where: { id: { in: spare.map((s) => s.id) } } })).map((x) => x.moveOutId)).toEqual([null, null]);
    // Existing links stay as they were (nothing deleted or unlinked).
    expect(await db.workOrder.count({ where: { moveOutId: open.id } })).toBe(2);
  });

  it("those without both permissions cannot open or link (finance: no work orders or agreements; operations: no agreements)", async () => {
    const t = await tenancy();
    const m = await startMoveOut(manager, t.agreement.id);
    const wo = await createWorkOrder(manager, { unitId: t.unit.id, title: "Spare", description: null, location: null, priority: "LOW", reportedVia: null });
    for (const who of [finance, operations]) {
      await expect(openMoveOutWorkOrder(who, m.id, { title: "Nope", description: null, priority: "LOW" })).rejects.toThrow(/permission/);
      await expect(linkMoveOutWorkOrder(who, m.id, wo.id)).rejects.toThrow(/permission/);
    }
    expect(await db.workOrder.count({ where: { moveOutId: m.id } })).toBe(0);
  });

  it("a request at the moment the move-out is finalised: the work order is either linked before it closed or refused", async () => {
    for (let i = 0; i < 4; i++) {
      const t = await tenancy();
      const m = await startMoveOut(manager, t.agreement.id);
      await saveNotice(manager, m.id, notice);
      const [, opened] = await Promise.allSettled([finalizeMoveOut(manager, m.id, { actualDate: today, readiness: null }), openMoveOutWorkOrder(admin, m.id, { title: "Race", description: null, priority: "LOW" })]);
      const done = await db.moveOut.findUniqueOrThrow({ where: { id: m.id } });
      const linked = await db.workOrder.findMany({ where: { moveOutId: m.id } });
      expect(done.status).toBe("COMPLETED");
      // Opened only if it was opened while still in progress (before the finalisation took the lock).
      expect(linked.length).toBe(opened.status === "fulfilled" ? 1 : 0);
      if (linked[0]) expect(linked[0].createdAt.getTime()).toBeLessThanOrEqual(done.completedAt!.getTime());
    }
  });
});

// ---------------------------------------------------------------- 3. retirement and a new agreement

describe("retiring a unit and adding an agreement to it", () => {
  it("one after the other: whichever comes second is refused; history is kept", async () => {
    const u = await newUnit();
    await retireUnit(manager, u.id, REMOVED);
    await expect(createAccount(manager, tenantInput(u.id))).rejects.toThrow(/retired and cannot receive new agreements/);
    const v = await newUnit();
    const a = await createAccount(manager, tenantInput(v.id, addDays(today, 10))); // starting later
    await expect(retireUnit(manager, v.id, REMOVED)).rejects.toThrow(/cannot be retired while an agreement is in force or starting later/);
    expect([(await db.unit.findUniqueOrThrow({ where: { id: v.id } })).isActive, (await db.agreement.findUniqueOrThrow({ where: { id: a.agreement.id } })).status]).toEqual([true, "ACTIVE"]);
    // An ended tenancy stays on a unit that is then retired (history kept, not flagged).
    const t = await tenancy();
    await endRentalByMoveOut(manager, t.agreement.id, addDays(today, -1), "Left");
    await retireUnit(manager, t.unit.id, REMOVED);
    expect(await db.agreement.count({ where: { unitId: t.unit.id } })).toBe(1);
    expect((await integrity())[RETIRED]).toBe(0);
  });

  it("at the same moment: never both — the unit is retired with no new agreement, or in use with it", async () => {
    for (let i = 0; i < 6; i++) {
      const u = await newUnit();
      const [retired, added] = await Promise.allSettled([retireUnit(admin, u.id, REMOVED), createAccount(manager, tenantInput(u.id))]);
      const unit = await db.unit.findUniqueOrThrow({ where: { id: u.id } });
      const agreements = await db.agreement.count({ where: { unitId: u.id, status: { not: "CANCELLED" } } });
      expect([retired.status, added.status].filter((s) => s === "fulfilled")).toHaveLength(1);
      expect(unit.isActive ? agreements : 0).toBe(unit.isActive ? 1 : agreements);
    }
    expect((await integrity())[RETIRED]).toBe(0);
  });

  it("the integrity check finds an agreement in force on a retired unit (data changed outside the application)", async () => {
    const t = await tenancy();
    await db.unit.update({ where: { id: t.unit.id }, data: { isActive: false } });
    expect((await integrity())[RETIRED]).toBe(1);
  });
});
