// Tenant move-out (2026-11-20): the record of a tenant's departure from a rental agreement — notice and
// planning, inspection, meter readings, keys and handover, the financial review, documents and
// maintenance — and its finalisation, which ends the agreement through the existing rules (endAgreementIn).
//
// It documents; it never moves money: no invoice, credit note, payment, refund or deduction is created,
// no balance is changed, and the unit is never retired. The tenant, unit and agreement always come from
// the agreement, never from what a page sends. Every change is audited (before and after); a finalised
// move-out cannot be changed (database rule) and meter readings are append-only.

import { db, type Tx } from "@/server/db";
import { canAccessProperty, relationWhere, requireRecordAccess } from "@/server/properties/access";
import { audit } from "@/server/audit";
import { BusinessError, requirePermission, type Actor } from "@/server/auth/actor";
import { can } from "@/server/auth/permissions";
import { cents, describeDbError } from "@/server/services/common";
import { endAgreementIn } from "@/server/services/property";
import { accountBalance, partyFinancialSummary } from "@/server/services/finance";
import { insertWorkOrder, type WorkOrderInput } from "@/server/services/operations";
import { sumCents } from "@/lib/money";
import { fromDbDate, isISODate, monthEnd, optionalFromDbDate, toDbDate, todayISO, type ISODate } from "@/lib/dates";
import {
  CANCEL_REASONS,
  cancelReasonText,
  handoverSchema,
  inspectionSchema,
  METER_TYPES,
  MOVE_OUT_REASONS,
  READINESS,
  reasonText,
  type FinancialReview,
  type Handover,
  type Inspection,
  type MeterType,
  type ProgressInput,
  type Readiness,
} from "@/lib/move-out";

const OPEN_WORK = ["OPEN", "ASSIGNED", "IN_PROGRESS"] as const;

/** Locks a move-out for a change; refused once finalised (its record is then kept as it was). */
async function openForChange(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "MoveOut" WHERE id = ${id} FOR UPDATE`;
  const m = await tx.moveOut.findUnique({ where: { id }, include: { agreement: true, unit: true, party: true } });
  if (!m) throw new BusinessError("This move-out does not exist.");
  if (m.status === "COMPLETED") throw new BusinessError("This move-out has been finalised; its record cannot be changed.");
  if (m.status === "CANCELLED") throw new BusinessError("This move-out was cancelled; its record is kept as it was. Start a new move-out from the agreement if the tenant is still leaving.");
  return m;
}

const recordAudit = (tx: Tx, actor: Actor, id: string, action: string, summary: string, before: unknown, after: unknown) =>
  audit(tx, actor, { action: `move_out.${action}`, entityType: "MoveOut", entityId: id, summary, before, after });

/**
 * Starts a move-out on a rental agreement that is still active (stored status; an agreement whose end date
 * has passed without being ended may still need its move-out recorded). One in progress (or completed) per
 * agreement: starting again opens it. A cancelled move-out is kept and does not count, so a new one can be
 * started after it.
 */
export async function startMoveOut(actor: Actor, agreementId: string) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "agreement", agreementId);
  try {
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Agreement" WHERE id = ${agreementId} FOR UPDATE`;
      const ag = await tx.agreement.findUnique({ where: { id: agreementId }, include: { moveOuts: { where: { status: { not: "CANCELLED" } } }, unit: true, party: true } });
      if (!ag) throw new BusinessError("This agreement does not exist.");
      if (ag.moveOuts[0]) return ag.moveOuts[0];
      if (ag.type !== "RENTAL") throw new BusinessError("A move-out is for a rent-paying tenant's rental agreement. End ownership and management records on their agreement page.");
      if (ag.status !== "ACTIVE") throw new BusinessError("This agreement has already been ended or cancelled, so no move-out can be started.");
      const m = await tx.moveOut.create({ data: { agreementId: ag.id, partyId: ag.partyId, unitId: ag.unitId, initiatedById: actor.id, noticeSubmittedBy: ag.party.displayName } });
      await recordAudit(tx, actor, m.id, "start", `Started the move-out of ${ag.party.displayName} from unit ${ag.unit.unitNumber}`, null, { agreementId: ag.id, partyId: ag.partyId, unitId: ag.unitId });
      return m;
    });
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    // Two people starting at once: the agreement's one open move-out (exclusion constraint) already exists.
    const existing = await db.moveOut.findFirst({ where: { agreementId, status: { not: "CANCELLED" } } });
    if (existing) return existing;
    throw new BusinessError(describeDbError(e) ?? "Could not start the move-out.");
  }
}

export async function moveOutForAgreement(actor: Actor, agreementId: string) {
  requirePermission(actor, "agreements.view");
  await requireRecordAccess(actor, "agreement", agreementId);
  return db.moveOut.findFirst({ where: { agreementId, status: { not: "CANCELLED" } }, select: { id: true, status: true } });
}

// ---------------------------------------------------------------- the parts of the form: checks and saving
//
// Each part has a check (no database) and an apply (inside the caller's transaction, after openForChange):
// the single move-out form saves every part in one transaction (saveMoveOutForm); the part functions
// below save one part each. A part is written and audited only when it changed.

type Open = Awaited<ReturnType<typeof openForChange>>;
/** Values compared regardless of key order (the database stores JSON with its keys reordered). */
const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])])) : v;
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));

export interface NoticeInput {
  noticeDate: ISODate | null;
  expectedDate: ISODate | null;
  /** Left out (undefined) = kept as recorded (the single form does not show them). */
  noticeSubmittedBy?: string | null;
  noticeReceivedById?: string | null;
  reason: string | null;
  reasonOther: string | null;
  notes: string | null;
}

function checkNotice(input: NoticeInput) {
  const today = todayISO();
  for (const [label, d] of [["notice received date", input.noticeDate], ["expected move-out date", input.expectedDate]] as const) {
    if (d && !isISODate(d)) throw new BusinessError(`Enter a valid ${label}.`);
  }
  if (input.noticeDate && input.noticeDate > today) throw new BusinessError("The notice received date cannot be in the future.");
  if (input.noticeDate && input.expectedDate && input.expectedDate < input.noticeDate) throw new BusinessError("The expected move-out date cannot be before the notice was received.");
  if (input.reason && !(input.reason in MOVE_OUT_REASONS)) throw new BusinessError("Choose a move-out reason from the list.");
  const other = input.reasonOther?.trim() || null;
  if (input.reason === "OTHER" && (!other || other.length < 3)) throw new BusinessError("Describe the move-out reason.");
  for (const [label, v, max] of [["notice submitted by", input.noticeSubmittedBy, 120], ["description of the reason", other, 300], ["notes", input.notes, 2000]] as const) {
    if (v && v.length > max) throw new BusinessError(`Keep the ${label} to ${max} characters or fewer.`);
  }
}

async function applyNotice(tx: Tx, actor: Actor, m: Open, input: NoticeInput) {
  if (input.expectedDate && input.expectedDate < fromDbDate(m.agreement.startDate)) throw new BusinessError("The expected move-out date cannot be before the agreement started.");
  if (input.noticeReceivedById && !(await tx.user.findFirst({ where: { id: input.noticeReceivedById, isActive: true }, select: { id: true } }))) {
    throw new BusinessError("Choose the staff member who received the notice from the list.");
  }
  const after = {
    noticeDate: input.noticeDate || null,
    expectedDate: input.expectedDate || null,
    noticeSubmittedBy: input.noticeSubmittedBy === undefined ? m.noticeSubmittedBy : input.noticeSubmittedBy?.trim() || null,
    noticeReceivedById: input.noticeReceivedById === undefined ? m.noticeReceivedById : input.noticeReceivedById || null,
    reason: input.reason || null,
    reasonOther: input.reason === "OTHER" ? input.reasonOther?.trim() || null : null,
    notes: input.notes?.trim() || null,
  };
  const before = { noticeDate: optionalFromDbDate(m.noticeDate), expectedDate: optionalFromDbDate(m.expectedDate), noticeSubmittedBy: m.noticeSubmittedBy, noticeReceivedById: m.noticeReceivedById, reason: m.reason, reasonOther: m.reasonOther, notes: m.notes };
  if (same(before, after)) return;
  await tx.moveOut.update({ where: { id: m.id }, data: { ...after, noticeDate: after.noticeDate ? toDbDate(after.noticeDate) : null, expectedDate: after.expectedDate ? toDbDate(after.expectedDate) : null } });
  await recordAudit(tx, actor, m.id, "notice", `Recorded the move-out details for unit ${m.unit.unitNumber}`, before, after);
}

/** Saves the notice and planning. The agreement itself is not changed (it is ended only when finalised). */
export async function saveNotice(actor: Actor, id: string, input: NoticeInput) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "moveOut", id);
  checkNotice(input);
  return db.$transaction(async (tx) => applyNotice(tx, actor, await openForChange(tx, id), input));
}

function checkInspection(raw: unknown): Inspection {
  const parsed = inspectionSchema.safeParse(raw);
  if (!parsed.success) throw new BusinessError(parsed.error.issues[0]?.message ?? "Check the inspection details.");
  const inspection: Inspection = parsed.data;
  if (inspection.date && inspection.date > todayISO()) throw new BusinessError("The inspection date cannot be in the future.");
  return inspection;
}

/** Damage is documented only: no charge, deduction or work order is created here. */
async function applyInspection(tx: Tx, actor: Actor, m: Open, inspection: Inspection) {
  // Photos named as evidence must be this move-out's own documents.
  const evidence = [...new Set(inspection.damages.flatMap((d) => d.evidenceIds))];
  if (evidence.length) {
    const found = await tx.document.count({ where: { id: { in: evidence }, ownerType: "MOVE_OUT", ownerId: m.id, removedAt: null } });
    if (found !== evidence.length) throw new BusinessError("A photo chosen as evidence is not one of this move-out's documents.");
  }
  if (same(m.inspection, inspection)) return;
  await tx.moveOut.update({ where: { id: m.id }, data: { inspection } });
  await recordAudit(tx, actor, m.id, "inspection", `Recorded the move-out inspection for unit ${m.unit.unitNumber}${inspection.damages.length ? ` (${inspection.damages.length} damage record(s))` : ""}`, m.inspection, inspection);
}

export async function saveInspection(actor: Actor, id: string, raw: unknown) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "moveOut", id);
  const inspection = checkInspection(raw);
  return db.$transaction(async (tx) => applyInspection(tx, actor, await openForChange(tx, id), inspection));
}

export interface MeterReadingInput {
  meterType: string;
  meterRef: string | null;
  reading: string;
  readingDate: ISODate;
  notes: string | null;
}

function checkMeterReading(input: MeterReadingInput) {
  if (!(input.meterType in METER_TYPES)) throw new BusinessError("Choose the meter type.");
  const reading = input.reading.trim().replace(/,/g, "");
  if (!/^\d{1,11}(\.\d{1,3})?$/.test(reading)) throw new BusinessError(`Enter the ${METER_TYPES[input.meterType as MeterType].toLowerCase()} reading as a number (up to 3 decimals).`);
  if (!isISODate(input.readingDate)) throw new BusinessError("Enter a valid reading date.");
  if (input.readingDate > todayISO()) throw new BusinessError("The reading date cannot be in the future.");
  const ref = input.meterRef?.trim() || null;
  if (ref && ref.length > 60) throw new BusinessError("Keep the meter reference to 60 characters or fewer.");
  const notes = input.notes?.trim() || null;
  if (notes && notes.length > 500) throw new BusinessError("Keep the notes to 500 characters or fewer.");
  return { meterType: input.meterType, meterRef: ref, reading, readingDate: input.readingDate, notes };
}

/** Records a final meter reading (append-only history on the unit). No utility charge is calculated or invoiced. */
async function applyMeterReading(tx: Tx, actor: Actor, m: Open, r: ReturnType<typeof checkMeterReading>) {
  const row = await tx.meterReading.create({ data: { unitId: m.unitId, moveOutId: m.id, meterType: r.meterType, meterRef: r.meterRef, reading: r.reading, readingDate: toDbDate(r.readingDate), notes: r.notes, recordedById: actor.id } });
  await recordAudit(tx, actor, m.id, "meter_reading", `Recorded the ${METER_TYPES[r.meterType as MeterType].toLowerCase()} reading ${r.reading} for unit ${m.unit.unitNumber}`, null, r);
  return row;
}

export async function recordMeterReading(actor: Actor, id: string, input: MeterReadingInput) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "moveOut", id);
  const r = checkMeterReading(input);
  return db.$transaction(async (tx) => applyMeterReading(tx, actor, await openForChange(tx, id), r));
}

function checkHandover(raw: unknown): Handover {
  const parsed = handoverSchema.safeParse(raw);
  if (!parsed.success) throw new BusinessError(parsed.error.issues[0]?.message ?? "Check the handover details.");
  const handover: Handover = parsed.data;
  if (handover.date && handover.date > todayISO()) throw new BusinessError("The handover date cannot be in the future.");
  return handover;
}

async function applyHandover(tx: Tx, actor: Actor, m: Open, handover: Handover) {
  if (same(m.handover, handover)) return;
  await tx.moveOut.update({ where: { id: m.id }, data: { handover } });
  await recordAudit(tx, actor, m.id, "handover", `Recorded the keys and handover for unit ${m.unit.unitNumber}`, m.handover, handover);
}

export async function saveHandover(actor: Actor, id: string, raw: unknown) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "moveOut", id);
  const handover = checkHandover(raw);
  return db.$transaction(async (tx) => applyHandover(tx, actor, await openForChange(tx, id), handover));
}

// ---------------------------------------------------------------- the single move-out form (2026-11-23)

export interface MoveOutFormInput {
  notice: NoticeInput;
  /** The inspection as the form sends it; earlier entries the form does not show are kept (mergeInspection). */
  inspection: unknown;
  handover: unknown;
  meterReadings: MeterReadingInput[];
}

/**
 * The form shows the compact checklist (GENERAL) and the outstanding items; an earlier inspection's
 * room-by-room entries, and its inspector, date and tenant-present details, are kept as recorded.
 */
function mergeInspection(previous: Inspection | null, sent: Record<string, unknown>) {
  const prev = (previous ?? {}) as Partial<Inspection>;
  const items = [...((sent.items as Inspection["items"]) ?? []), ...(prev.items ?? []).filter((i) => i.area !== "GENERAL")];
  return { date: prev.date ?? null, time: prev.time ?? null, inspector: prev.inspector ?? null, tenantPresent: prev.tenantPresent ?? null, ...sent, items };
}

/** The form shows the key inventory, completion and notes; an earlier handover's date, people and checklist are kept. */
function mergeHandover(previous: Handover | null, sent: Record<string, unknown>) {
  const prev = (previous ?? {}) as Partial<Handover>;
  return { date: prev.date ?? null, time: prev.time ?? null, receivedBy: prev.receivedBy ?? null, tenantRepresentative: prev.tenantRepresentative ?? null, checks: prev.checks, ...sent };
}

/**
 * Saves the whole move-out form in one locked transaction — details, inspection, damage, keys and
 * handover, outstanding items and the final meter readings — and, with `finalize`, finalises it in the
 * same transaction (finalizeIn: the existing End agreement rules through the move-out). Every part is
 * checked before anything is written; a refusal changes nothing. Documentation only: no money moves.
 */
export async function saveMoveOutForm(actor: Actor, id: string, input: MoveOutFormInput, finalize?: { actualDate: string; readiness: string | null }) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "moveOut", id);
  checkNotice(input.notice);
  const readings = input.meterReadings.map(checkMeterReading);
  if (finalize && !isISODate(finalize.actualDate)) throw new BusinessError("Enter the actual move-out date.");
  try {
    return await db.$transaction(async (tx) => {
      const m = await openForChange(tx, id);
      const inspection = checkInspection(mergeInspection((m.inspection as Inspection | null) ?? null, input.inspection as Record<string, unknown>));
      const handover = checkHandover(mergeHandover((m.handover as Handover | null) ?? null, input.handover as Record<string, unknown>));
      await applyNotice(tx, actor, m, input.notice);
      await applyInspection(tx, actor, m, inspection);
      await applyHandover(tx, actor, m, handover);
      for (const r of readings) await applyMeterReading(tx, actor, m, r);
      if (!finalize) return { finalized: false as const, readings: readings.length };
      const fresh = await openForChange(tx, id); // the details just saved
      await finalizeIn(tx, actor, fresh, finalize);
      return { finalized: true as const, readings: readings.length };
    });
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    throw new BusinessError(describeDbError(e) ?? "Could not save the move-out.");
  }
}

// ---------------------------------------------------------------- maintenance (work orders)

/** Opens a work order for the unit from the move-out, at the staff member's explicit request (in progress only). */
export async function openMoveOutWorkOrder(actor: Actor, id: string, input: Pick<WorkOrderInput, "title" | "description" | "priority">) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "moveOut", id);
  requirePermission(actor, "workorders.manage");
  const title = input.title.trim();
  if (title.length < 3 || title.length > 120) throw new BusinessError("Give the work order a title (3 to 120 characters).");
  if (!["LOW", "MEDIUM", "HIGH", "URGENT"].includes(input.priority)) throw new BusinessError("Choose a priority.");
  return db.$transaction(async (tx) => {
    // Locked and refused once finalised or cancelled, like every other change to the move-out (2026-11-23).
    const m = await openForChange(tx, id);
    // The work order belongs to the move-out's (unit's) property.
    const w = await insertWorkOrder(tx, actor, m.unit.buildingId, { title, description: input.description?.trim() || null, unitId: m.unitId, location: null, priority: input.priority, reportedVia: "Move-out inspection" }, id);
    await recordAudit(tx, actor, id, "work_order", `Opened work order ${w.number} for unit ${m.unit.unitNumber} from the move-out`, null, { workOrderId: w.id, number: w.number });
    return w;
  });
}

/** Links an existing work order of the same unit to the move-out (in progress only). */
export async function linkMoveOutWorkOrder(actor: Actor, id: string, workOrderId: string) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "moveOut", id);
  requirePermission(actor, "workorders.manage");
  return db.$transaction(async (tx) => {
    // Locked and refused once finalised or cancelled, like every other change to the move-out (2026-11-23).
    const m = await openForChange(tx, id);
    await tx.$queryRaw`SELECT id FROM "WorkOrder" WHERE id = ${workOrderId} FOR UPDATE`;
    const w = await tx.workOrder.findUnique({ where: { id: workOrderId } });
    if (!w || w.unitId !== m.unitId) throw new BusinessError("Choose a work order of this unit.");
    if (w.moveOutId === id) throw new BusinessError(`Work order ${w.number} is already linked to this move-out.`);
    if (w.moveOutId) throw new BusinessError(`Work order ${w.number} is linked to another move-out.`);
    await tx.workOrder.update({ where: { id: w.id }, data: { moveOutId: id } });
    await recordAudit(tx, actor, id, "work_order_link", `Linked work order ${w.number} to the move-out of unit ${m.unit.unitNumber}`, null, { workOrderId: w.id, number: w.number });
  });
}

// ---------------------------------------------------------------- unit readiness

/** Whether a unit is ready to let (separate from occupancy, which comes from agreements). Audited. */
export async function setUnitReadiness(actor: Actor, unitId: string, readiness: string | null, tx?: Tx) {
  requirePermission(actor, "units.manage");
  await requireRecordAccess(actor, "unit", unitId, tx);
  if (readiness != null && !(readiness in READINESS)) throw new BusinessError("Choose the unit's readiness from the list.");
  const run = async (t: Tx) => {
    const unit = await t.unit.findUnique({ where: { id: unitId } });
    if (!unit) throw new BusinessError("This unit does not exist.");
    if (!unit.isActive) throw new BusinessError("This unit is retired; return it to use before setting its readiness.");
    if (unit.readiness === readiness) return unit;
    const after = await t.unit.update({ where: { id: unitId }, data: { readiness: readiness as Readiness | null } });
    await audit(t, actor, { action: "unit.readiness", entityType: "Unit", entityId: unitId, summary: `Unit ${unit.unitNumber} readiness: ${readiness ? READINESS[readiness as Readiness] : "not recorded"}`, before: { readiness: unit.readiness }, after: { readiness } });
    return after;
  };
  return tx ? run(tx) : db.$transaction(run);
}

// ---------------------------------------------------------------- step 7: finalise

/**
 * Finalises the move-out: ends the rental agreement on the actual move-out date with the recorded reason,
 * through the existing End agreement rules (only an active agreement; not before it started; not before a
 * month already billed), and marks the move-out completed — in one locked transaction, so a repeated or
 * simultaneous request finds it already finalised. Optionally records the unit's readiness. Nothing else
 * changes: no invoice, payment, credit note, refund, deduction or debt; the unit is not retired.
 */
export async function finalizeMoveOut(actor: Actor, id: string, input: { actualDate: ISODate; readiness: string | null }) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "moveOut", id);
  if (!isISODate(input.actualDate)) throw new BusinessError("Enter the actual move-out date.");
  try {
    return await db.$transaction(async (tx) => finalizeIn(tx, actor, await openForChange(tx, id), input));
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    throw new BusinessError(describeDbError(e) ?? "Could not finalise the move-out.");
  }
}

/** Finalises a move-out locked by openForChange (inside the caller's transaction). */
async function finalizeIn(tx: Tx, actor: Actor, m: Open, input: { actualDate: string; readiness: string | null }) {
  const reason = reasonText(m.reason, m.reasonOther);
  if (!reason) throw new BusinessError("Record the move-out reason (Move-out details) before finalising.");
  await endAgreementIn(tx, actor, m.agreementId, input.actualDate, `Move-out: ${reason}`, { moveOutId: m.id });
  const done = await tx.moveOut.update({ where: { id: m.id }, data: { status: "COMPLETED", actualDate: toDbDate(input.actualDate), completedById: actor.id, completedAt: new Date() } });
  if (input.readiness) await setUnitReadiness(actor, m.unitId, input.readiness, tx);
  await recordAudit(tx, actor, m.id, "finalize", `Finalised the move-out of ${m.party.displayName} from unit ${m.unit.unitNumber}; agreement ended on ${input.actualDate}`, { status: "IN_PROGRESS" }, { status: "COMPLETED", actualDate: input.actualDate, reason, readiness: input.readiness });
  return done;
}

// ---------------------------------------------------------------- cancel

export interface CancelInput {
  reason: string | null;
  reasonOther: string | null;
}

/**
 * Cancels a move-out that has not been finalised (2026-11-23), e.g. started in error or the tenant withdrew
 * the notice. The move-out is marked cancelled with who, when and why, and kept as it was: its notice,
 * inspection, readings, handover, financial review, documents and linked work orders stay. Nothing else
 * changes: the agreement stays active (and billed), no money record is touched, occupancy follows the
 * agreement as before. A finalised move-out cannot be cancelled, nor a cancelled one reopened; if the tenant
 * is still leaving, a new move-out is started from the agreement. Locked, so a repeated or simultaneous
 * request (or a finalisation at the same moment) finds it already closed.
 */
export async function cancelMoveOut(actor: Actor, id: string, input: CancelInput) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "moveOut", id);
  if (!input.reason) throw new BusinessError("Choose the reason for cancelling the move-out.");
  if (!(input.reason in CANCEL_REASONS)) throw new BusinessError("Choose a cancellation reason from the list.");
  const other = input.reasonOther?.trim() || null;
  if (input.reason === "OTHER" && (!other || other.length < 3)) throw new BusinessError("Describe why the move-out is cancelled.");
  if (other && other.length > 300) throw new BusinessError("Keep the description to 300 characters or fewer.");
  try {
    return await db.$transaction(async (tx) => {
      const m = await openForChange(tx, id);
      const done = await tx.moveOut.update({
        where: { id },
        data: { status: "CANCELLED", cancelledById: actor.id, cancelledAt: new Date(), cancelReason: input.reason, cancelReasonOther: input.reason === "OTHER" ? other : null },
      });
      const why = cancelReasonText(input.reason, other)!;
      await audit(tx, actor, {
        action: "move_out.cancel",
        entityType: "MoveOut",
        entityId: id,
        summary: `Cancelled the move-out of ${m.party.displayName} from unit ${m.unit.unitNumber} (not finalised; the agreement is unchanged)`,
        before: { status: m.status },
        after: { status: "CANCELLED", reason: input.reason, reasonOther: done.cancelReasonOther },
        reason: why,
      });
      return done;
    });
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    throw new BusinessError(describeDbError(e) ?? "Could not cancel the move-out.");
  }
}

// ---------------------------------------------------------------- reading

/** Everything the move-out page shows, limited by what the viewer may see (money: invoices.view). */
export async function getMoveOut(actor: Actor, id: string) {
  requirePermission(actor, "agreements.view");
  const m = await db.moveOut.findUnique({
    where: { id },
    include: {
      agreement: true,
      party: { select: { id: true, displayName: true, phone: true, email: true } },
      unit: { include: { building: { select: { name: true } } } },
      meterReadings: { orderBy: [{ readingDate: "desc" }, { createdAt: "desc" }] },
      workOrders: can(actor.role, "workorders.view") ? { orderBy: { createdAt: "asc" }, select: { id: true, number: true, title: true, status: true, priority: true } } : false,
    },
  });
  if (!m || !canAccessProperty(actor, m.unit.buildingId)) return null;
  const [documents, userRows, unitWorkOrders, lastBilled, unitReadings, history] = await Promise.all([
    db.document.findMany({ where: { ownerType: "MOVE_OUT", ownerId: id, removedAt: null }, select: { id: true, originalName: true, category: true } }),
    db.user.findMany({ where: { OR: [{ isActive: true }, { id: { in: [m.initiatedById, m.completedById, m.noticeReceivedById, ...m.meterReadings.map((r) => r.recordedById)].filter((x): x is string => !!x) } }] }, select: { id: true, name: true, isActive: true }, orderBy: { name: "asc" } }),
    can(actor.role, "workorders.view") ? db.workOrder.findMany({ where: { unitId: m.unitId, moveOutId: null }, select: { id: true, number: true, title: true }, orderBy: { createdAt: "desc" }, take: 20 }) : Promise.resolve([]),
    // The last month billed, from the billing records (monthly runs, bulk billing and manual Rent all record
    // one), as the End agreement check reads it (I-2, 2026-11-23).
    db.billedCharge.findFirst({ where: { agreementId: m.agreementId }, orderBy: { periodStart: "desc" }, select: { periodStart: true } }),
    // The unit's meters as recorded so far (type and reference), each with its latest reading, for the form.
    db.meterReading.findMany({ where: { unitId: m.unitId }, orderBy: [{ readingDate: "desc" }, { createdAt: "desc" }], select: { meterType: true, meterRef: true, reading: true, readingDate: true, moveOutId: true } }),
    // The move-out's own history: who did what and when (summaries only; the full before/after stays in the audit log).
    db.auditEvent.findMany({ where: { entityType: "MoveOut", entityId: id }, orderBy: { occurredAt: "desc" }, take: 50, select: { id: true, occurredAt: true, actorEmail: true, action: true, summary: true } }),
  ]);
  const names = new Map(userRows.map((u) => [u.id, u.name]));
  // Previous reading of each meter: the latest reading of the same unit, type and reference before this move-out's own.
  const previous = await Promise.all(
    m.meterReadings.map((r) =>
      db.meterReading.findFirst({ where: { unitId: m.unitId, meterType: r.meterType, meterRef: r.meterRef, OR: [{ readingDate: { lt: r.readingDate } }, { readingDate: r.readingDate, createdAt: { lt: r.createdAt } }] }, orderBy: [{ readingDate: "desc" }, { createdAt: "desc" }], select: { reading: true, readingDate: true } }),
    ),
  );
  const finance = can(actor.role, "invoices.view") ? await financialSnapshot(actor, m.partyId) : null;
  const workOrders = Array.isArray(m.workOrders) ? m.workOrders : [];
  const progress: ProgressInput = {
    status: m.status,
    noticeDate: optionalFromDbDate(m.noticeDate),
    expectedDate: optionalFromDbDate(m.expectedDate),
    reason: m.reason,
    reasonOther: m.reasonOther,
    inspection: (m.inspection as Inspection | null) ?? null,
    handover: (m.handover as Handover | null) ?? null,
    meterReadings: m.meterReadings.length,
    documents: documents.length,
    openWorkOrders: workOrders.filter((w) => (OPEN_WORK as readonly string[]).includes(w.status)).length,
    linkedWorkOrders: workOrders.length,
    outstanding: finance?.outstanding ?? null,
  };
  return {
    moveOut: m,
    progress,
    documents,
    staff: userRows.filter((u) => u.isActive).map((u) => ({ id: u.id, name: u.name })),
    names,
    readings: m.meterReadings.map((r, i) => ({ ...r, previous: previous[i] ? { reading: previous[i]!.reading.toString(), readingDate: fromDbDate(previous[i]!.readingDate) } : null })),
    workOrders,
    unitWorkOrders,
    lastBilled: lastBilled ? { periodStart: fromDbDate(lastBilled.periodStart), periodEnd: monthEnd(fromDbDate(lastBilled.periodStart)) } : null,
    finance,
    /** Earlier move-outs' separate financial review (until 2026-11-23), shown read-only when present. */
    earlierReview: (m.financialReview as FinancialReview | null) ?? null,
    unitMeters: [...new Map(unitReadings.map((r) => [`${r.meterType}|${r.meterRef ?? ""}`, r])).values()].map((r) => ({
      meterType: r.meterType as MeterType,
      meterRef: r.meterRef,
      lastReading: r.reading.toString(),
      lastDate: fromDbDate(r.readingDate),
      thisMoveOut: r.moveOutId === m.id,
    })),
    history: history.map((h) => ({ id: h.id.toString(), occurredAt: h.occurredAt, actor: h.actorEmail, action: h.action, summary: h.summary })),
  };
}
export type MoveOutView = NonNullable<Awaited<ReturnType<typeof getMoveOut>>>;

/** The account's money as the account page shows it (existing calculations; read-only). */
async function financialSnapshot(actor: Actor, partyId: string) {
  const [balance, summary] = await Promise.all([accountBalance(actor, partyId), partyFinancialSummary(partyId)]);
  const verified = summary.payments.filter((p) => p.status === "VERIFIED");
  return {
    outstanding: balance.outstanding,
    unallocated: balance.unallocated,
    /** How many issued invoices still have a balance (accountBalance lists them). */
    openInvoices: balance.openInvoices.length,
    invoicesTotal: sumCents(summary.invoices.map((i) => i.total)),
    credited: sumCents(summary.invoices.map((i) => i.credited)),
    paymentsTotal: sumCents(verified.map((p) => cents(p.amount)!)),
    payments: summary.payments.slice(0, 10).map((p) => ({ id: p.id, reference: p.reference, receiptNumber: p.receiptNumber, receivedDate: fromDbDate(p.receivedDate), amount: cents(p.amount)!, status: p.status })),
  };
}

/** The move-outs register: in progress first, then completed, then cancelled; newest first. */
export async function listMoveOuts(actor: Actor, status?: "IN_PROGRESS" | "COMPLETED" | "CANCELLED") {
  requirePermission(actor, "agreements.view");
  const rows = await db.moveOut.findMany({
    where: { ...(status ? { status } : {}), ...relationWhere(actor, "agreement") },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    select: { id: true, status: true, expectedDate: true, actualDate: true, reason: true, reasonOther: true, cancelReason: true, cancelReasonOther: true, createdAt: true, party: { select: { id: true, displayName: true } }, unit: { select: { id: true, unitNumber: true, readiness: true } } },
  });
  return rows.map((m) => ({ ...m, expectedDate: optionalFromDbDate(m.expectedDate), actualDate: optionalFromDbDate(m.actualDate) }));
}
