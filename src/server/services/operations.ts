// Expenses, staff and service tasks, maintenance work orders.
//
// Expenses are outgoing costs and are kept separate from tenant charges: recording or
// approving an expense never bills anyone. Expense approval thresholds are unresolved
// (C11), so every expense needs an approver with the expenses.approve permission, who
// must not be the person who submitted it.

import { db, type Tx } from "@/server/db";
import { accessibleProperty, canAccessProperty, hasOrganizationAccess, propertyWhere, requireOperationalContext, requireRecordAccess, requireWorkingProperty } from "@/server/properties/access";
import { audit } from "@/server/audit";
import { attachStaged } from "@/server/services/documents";
import { BusinessError, requirePermission, type Actor } from "@/server/auth/actor";
import { can } from "@/server/auth/permissions";
import { cents, getBuilding, nextNumber } from "@/server/services/common";
import { userNames } from "@/server/services/finance";
import { centsToDecimalString, formatMoney, type Cents } from "@/lib/money";
import { fromDbDate, toDbDate, todayISO, type ISODate } from "@/lib/dates";
import { expensePaidDate, expenseServiceDate, inRange } from "@/server/money-dates";

// ---------------------------------------------------------------- expenses

export const EXPENSE_CATEGORIES = ["WATER", "ELECTRICITY", "SECURITY", "CLEANING", "GARBAGE", "SALARIES", "REPAIRS", "MAINTENANCE", "ADMINISTRATION", "OTHER"] as const;
export type ExpenseCategoryName = (typeof EXPENSE_CATEGORIES)[number];

export interface ExpenseInput {
  category: ExpenseCategoryName;
  payee: string;
  description: string;
  amount: Cents;
  servicePeriodStart: ISODate | null;
  servicePeriodEnd: ISODate | null;
  costCentre: string | null;
  evidenceNote: string | null;
  workOrderId: string | null;
  staffMemberId: string | null;
  /**
   * Multi-property (decision D10). true = an organization (head-office) expense with no property; it may be
   * shared across properties with explicit `allocations` that add up to its amount. false/undefined = an
   * expense of a property: the linked work order's or staff member's property, otherwise the selected one.
   */
  organization?: boolean;
  allocations?: { propertyId: string; amount: Cents }[];
}

function checkExpense(actor: Actor, input: ExpenseInput) {
  if (input.servicePeriodStart && input.servicePeriodEnd && input.servicePeriodEnd < input.servicePeriodStart) {
    throw new BusinessError("The service period end cannot be before its start.");
  }
  if (input.category === "SALARIES" && !can(actor.role, "salary.view")) {
    throw new BusinessError("Salary expenses can only be recorded by staff with salary access.");
  }
  // One path for salaries, so each is linked to a staff member and month and never counted twice.
  if (input.category === "SALARIES") throw new BusinessError("Record salaries under Staff → Salary Payments, where each is linked to a staff member and month.");
}

function expenseData(input: ExpenseInput) {
  const { organization: _organization, allocations: _allocations, ...fields } = input;
  void _organization;
  void _allocations;
  return {
    ...fields,
    amount: centsToDecimalString(input.amount),
    servicePeriodStart: input.servicePeriodStart ? toDbDate(input.servicePeriodStart) : null,
    servicePeriodEnd: input.servicePeriodEnd ? toDbDate(input.servicePeriodEnd) : null,
  };
}

/**
 * The property an expense belongs to (multi-property). An organization expense has none (null) and is
 * recorded only by organization-wide staff; its optional shares must name accessible properties and add up
 * to the amount exactly (no automatic split). A property expense takes its work order's or staff member's
 * property, otherwise the selected property.
 */
async function expenseProperty(actor: Actor, input: ExpenseInput): Promise<string | null> {
  if (input.organization) {
    if (!hasOrganizationAccess(actor)) throw new BusinessError("Only staff with access to every property can record an organization expense.");
    // Recorded from a selected property (never in "All properties", which is read-only); it still has no property.
    requireOperationalContext(actor);
    if (input.workOrderId || input.staffMemberId) throw new BusinessError("An organization expense cannot be linked to a property's work order or staff member.");
    const shares = input.allocations ?? [];
    if (shares.length) {
      if (new Set(shares.map((a) => a.propertyId)).size !== shares.length) throw new BusinessError("Each property can appear only once in the allocation.");
      if (shares.some((a) => !(a.amount > 0))) throw new BusinessError("Every allocated share must be more than zero.");
      if (shares.reduce((t, a) => t + a.amount, 0) !== input.amount) throw new BusinessError("The allocated shares must add up exactly to the expense amount.");
      for (const a of shares) await accessibleProperty(actor, a.propertyId);
    }
    return null;
  }
  if (input.allocations?.length) throw new BusinessError("Only an organization expense can be shared across properties.");
  if (input.workOrderId) {
    const w = await db.workOrder.findUnique({ where: { id: input.workOrderId }, select: { buildingId: true } });
    if (!w) throw new BusinessError("Choose a work order.");
    await requireWorkingProperty(actor, w.buildingId);
    return w.buildingId;
  }
  if (input.staffMemberId) {
    const st = await db.staffMember.findUnique({ where: { id: input.staffMemberId }, select: { buildingId: true } });
    if (!st) throw new BusinessError("Choose a staff member.");
    await requireWorkingProperty(actor, st.buildingId);
    return st.buildingId;
  }
  return (await getBuilding(actor)).id;
}

export async function createExpense(actor: Actor, input: ExpenseInput, submit: boolean, { documentIds = [] }: { documentIds?: string[] } = {}) {
  requirePermission(actor, "expenses.submit");
  checkExpense(actor, input);
  const propertyId = await expenseProperty(actor, input);
  return db.$transaction(async (tx) => {
    const number = await nextNumber(tx, "EXP", "EXP", Number(todayISO().slice(0, 4)));
    const e = await tx.expense.create({
      data: {
        number,
        buildingId: propertyId,
        ...expenseData(input),
        createdById: actor.id,
        status: submit ? "SUBMITTED" : "DRAFT",
        submittedById: submit ? actor.id : null,
        submittedAt: submit ? new Date() : null,
      },
    });
    await audit(tx, actor, {
      action: submit ? "expense.submit" : "expense.draft",
      entityType: "Expense",
      entityId: e.id,
      summary: `${submit ? "Submitted" : "Drafted"} expense ${number}: ${input.payee} ${formatMoney(input.amount)}`,
      after: expenseData(input),
    });
    if (propertyId === null && input.allocations?.length) {
      for (const a of input.allocations) await tx.expenseAllocation.create({ data: { expenseId: e.id, buildingId: a.propertyId, amount: centsToDecimalString(a.amount), createdById: actor.id } });
      await audit(tx, actor, { action: "expense.allocate", entityType: "Expense", entityId: e.id, summary: `Shared ${number} across ${input.allocations.length} properties`, after: input.allocations, propertyId: null });
    }
    await attachStaged(tx, actor, documentIds, "EXPENSE", e.id);
    return e;
  });
}

export async function updateDraftExpense(actor: Actor, id: string, input: ExpenseInput, submit: boolean) {
  requirePermission(actor, "expenses.submit");
  await requireRecordAccess(actor, "expense", id);
  checkExpense(actor, input);
  return db.$transaction(async (tx) => {
    const before = await tx.expense.findUniqueOrThrow({ where: { id } });
    if (before.status === "REJECTED") throw new BusinessError("A rejected expense is kept as it was decided. Record a corrected copy instead.");
    if (before.status !== "DRAFT") throw new BusinessError("Only a draft expense can be edited.");
    if (before.category === "SALARIES") throw new BusinessError("Edit salary payments under Staff → Salary Payments.");
    if (before.createdById !== actor.id && !can(actor.role, "expenses.approve")) throw new BusinessError("Only the person who created this expense can edit it.");
    const after = await tx.expense.update({
      where: { id },
      data: {
        ...expenseData(input),
        status: submit ? "SUBMITTED" : "DRAFT",
        submittedById: submit ? actor.id : null,
        submittedAt: submit ? new Date() : null,
        decidedById: null,
        decidedAt: null,
      },
    });
    await audit(tx, actor, { action: submit ? "expense.submit" : "expense.edit", entityType: "Expense", entityId: id, summary: `${submit ? "Submitted" : "Edited"} expense ${before.number}`, before, after });
    return after;
  });
}

/**
 * Who may decide a submitted expense or salary payment (F61, the single-operator rule of F49): an
 * approver (with salary access for salaries). One they created or submitted themselves needs a role
 * that may also record expenses (System Administrator, Finance officer). The pages use this too.
 */
export function canDecideExpense(actor: Actor, e: { category: string; createdById: string; submittedById: string | null }) {
  const own = e.createdById === actor.id || e.submittedById === actor.id;
  return can(actor.role, "expenses.approve") && (e.category !== "SALARIES" || can(actor.role, "salary.view")) && (!own || can(actor.role, "expenses.submit"));
}

/**
 * Approves or rejects a submitted expense (salary payments are expenses too). Approving takes one
 * confirmation and no reason; rejecting needs a reason. Approval never marks anything paid: that is
 * markExpensePaid. The row is locked, so a double click or two people at once decide it only once.
 */
export async function decideExpense(actor: Actor, id: string, decision: "APPROVED" | "REJECTED", reason: string | null) {
  requirePermission(actor, "expenses.approve");
  await requireRecordAccess(actor, "expense", id);
  if (decision === "REJECTED" && !reason?.trim()) throw new BusinessError("A reason is required to reject an expense.");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Expense" WHERE id = ${id} FOR UPDATE`;
    const e = await tx.expense.findUniqueOrThrow({ where: { id } });
    const what = e.category === "SALARIES" ? "salary payment" : "expense";
    if (e.status !== "SUBMITTED") {
      throw new BusinessError(e.status === "APPROVED" || e.status === "PAID" ? `This ${what} has already been approved.` : `Only a submitted ${what} can be approved or rejected; this one is ${e.status.toLowerCase()}.`);
    }
    if (e.category === "SALARIES" && !can(actor.role, "salary.view")) throw new BusinessError("Salary expenses need an approver with salary access.");
    const own = e.createdById === actor.id || e.submittedById === actor.id;
    if (!canDecideExpense(actor, e)) throw new BusinessError(`You cannot approve or reject a ${what} you created or submitted; ask another approver.`);
    const decisionReason = decision === "REJECTED" ? reason!.trim() : null;
    const after = await tx.expense.update({ where: { id }, data: { status: decision, decidedById: actor.id, decidedAt: new Date(), decisionReason } });
    const verb = decision === "APPROVED" ? "Approved" : "Rejected";
    await audit(tx, actor, {
      action: decision === "APPROVED" ? "expense.approve" : "expense.reject",
      entityType: "Expense",
      entityId: id,
      summary: `${verb} ${own ? "own " : ""}${what} ${e.number} (${formatMoney(cents(e.amount)!)})`,
      reason: decisionReason,
      before: { status: e.status },
      after: { status: after.status, decidedById: actor.id, decidedAt: after.decidedAt, ownRecord: own, createdById: e.createdById, submittedById: e.submittedById },
    });
    return after;
  });
}

/**
 * Records that an approved expense was actually paid: the payment date, method, reference and
 * optional proof. Approval alone never marks money as transferred. A salary's reference may be
 * left empty (e.g. cash with no voucher); other expenses need one.
 */
export async function markExpensePaid(
  actor: Actor,
  id: string,
  method: "MPESA" | "BANK" | "CASH",
  reference: string,
  { paidDate = todayISO(), documentIds = [] }: { paidDate?: ISODate; documentIds?: string[] } = {},
) {
  requirePermission(actor, "expenses.pay");
  await requireRecordAccess(actor, "expense", id);
  if (paidDate > todayISO()) throw new BusinessError("The payment date cannot be in the future.");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Expense" WHERE id = ${id} FOR UPDATE`;
    const e = await tx.expense.findUniqueOrThrow({ where: { id } });
    const salary = e.category === "SALARIES";
    if (salary && !can(actor.role, "salary.view")) throw new BusinessError("Salary payments need staff with salary access.");
    if (!reference.trim() && !salary) throw new BusinessError("Enter the payment reference used to pay this expense.");
    if (e.status === "PAID") throw new BusinessError(`This ${salary ? "salary payment" : "expense"} has already been marked as paid.`);
    if (e.status !== "APPROVED") throw new BusinessError(`Only an approved ${salary ? "salary payment" : "expense"} can be marked as paid.`);
    const after = await tx.expense.update({
      where: { id },
      data: { status: "PAID", paidById: actor.id, paidAt: new Date(), paidDate: toDbDate(paidDate), paymentMethod: method, paymentReference: reference.trim() || null },
    });
    await audit(tx, actor, {
      action: salary ? "salary.pay" : "expense.pay",
      entityType: "Expense",
      entityId: id,
      summary: `Marked ${salary ? "salary payment" : "expense"} ${e.number} as paid on ${paidDate} (${method}${reference.trim() ? ` ${reference.trim()}` : ", no reference"})`,
      after: { paidDate, method, reference: reference.trim() || null, amount: String(e.amount) },
    });
    await attachStaged(tx, actor, documentIds, "EXPENSE", id);
    return after;
  });
}

/**
 * Expenses, filtered by status and category and, optionally, by a period on one of the reporting
 * dates: `basis: "service"` (the cost's service month, as in "costs approved") or `basis: "paid"`
 * (the actual payment date, as in "paid out"). See money-dates.ts.
 */
/**
 * Deletes a draft expense (never submitted: nothing was decided or paid). Anything submitted,
 * approved, rejected or paid is kept (database rule); a draft with documents is kept too.
 */
export async function deleteDraftExpense(actor: Actor, id: string) {
  requirePermission(actor, "expenses.submit");
  await requireRecordAccess(actor, "expense", id);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Expense" WHERE id = ${id} FOR UPDATE`;
    const e = await tx.expense.findUniqueOrThrow({ where: { id } });
    if (e.category === "SALARIES") throw new BusinessError("Salary drafts are deleted from Staff Payments.");
    if (e.status !== "DRAFT") throw new BusinessError("Only a draft expense can be deleted. Submitted, approved, rejected and paid expenses are kept for the record.");
    if (e.createdById !== actor.id && !can(actor.role, "expenses.approve")) throw new BusinessError("Only the person who created this draft can delete it.");
    if (await tx.document.count({ where: { ownerType: "EXPENSE", ownerId: id, removedAt: null } })) throw new BusinessError("This draft has documents attached. Remove them first, or keep the draft.");
    await tx.expense.delete({ where: { id } });
    await audit(tx, actor, { action: "expense.draft_delete", entityType: "Expense", entityId: id, summary: `Deleted draft expense ${e.number} (${e.payee}, ${formatMoney(cents(e.amount)!)})`, before: e });
  });
}

export async function listExpenses(actor: Actor, filter: { status?: string; category?: string; from?: ISODate; to?: ISODate; basis?: "service" | "paid" } = {}) {
  requirePermission(actor, "expenses.view");
  const hideSalaries = !can(actor.role, "salary.view");
  const rows = await db.expense.findMany({
    where: {
      AND: [
        // "COSTS" = approved or paid: the costs counted as expenses.
        filter.status === "COSTS" ? { status: { in: ["APPROVED" as const, "PAID" as const] } } : filter.status ? { status: filter.status as "DRAFT" } : {},
        filter.category ? { category: filter.category as "WATER" } : {},
        hideSalaries ? { category: { not: "SALARIES" } } : {},
        // Property scope; organization (head-office) expenses only appear for organization-wide staff in "All properties".
        propertyWhere(actor),
      ],
    },
    // The unit comes from a linked work order (expenses have no unit of their own, F31).
    include: { workOrder: { select: { id: true, number: true, unit: { select: { id: true, unitNumber: true } } } }, building: { select: { id: true, code: true, name: true } }, _count: { select: { allocations: true } } },
    orderBy: { createdAt: "desc" },
  });
  if (!filter.from || !filter.to) return rows;
  const date = filter.basis === "paid" ? expensePaidDate : expenseServiceDate;
  return rows.filter((e) => inRange(date(e), filter.from!, filter.to!));
}

export async function getExpense(actor: Actor, id: string) {
  requirePermission(actor, "expenses.view");
  const e = await db.expense.findUnique({ where: { id }, include: { workOrder: true, staffMember: true, building: { select: { id: true, code: true, name: true } }, allocations: { include: { building: { select: { id: true, code: true, name: true } } } } } });
  if (!e) return null;
  if (e.buildingId ? !canAccessProperty(actor, e.buildingId) : !hasOrganizationAccess(actor)) return null;
  if (e.category === "SALARIES" && !can(actor.role, "salary.view")) return null;
  const users = await userNames([e.createdById, e.submittedById, e.decidedById, e.paidById]);
  return { expense: e, users };
}

// ---------------------------------------------------------------- staff & tasks

export interface StaffInput {
  fullName: string;
  position: string;
  phone: string | null;
  salaryAmount: Cents | null;
  startDate: ISODate | null;
  endDate: ISODate | null;
  notes: string | null;
}

export async function listStaff(actor: Actor) {
  requirePermission(actor, "staff.view");
  const showSalary = can(actor.role, "salary.view");
  const rows = await db.staffMember.findMany({ where: propertyWhere(actor), orderBy: [{ endDate: "desc" }, { fullName: "asc" }], include: { tasks: { where: { status: "OPEN" } } } });
  return rows.map((s) => ({ ...s, salaryAmount: showSalary ? cents(s.salaryAmount) : null, openTasks: s.tasks.length }));
}

export async function saveStaff(actor: Actor, id: string | null, input: StaffInput) {
  requirePermission(actor, "staff.manage");
  const canSalary = can(actor.role, "salary.manage");
  if (input.endDate && input.startDate && input.endDate < input.startDate) throw new BusinessError("End date cannot be before the start date.");
  // A new staff member belongs to the selected property; an existing one stays in its own (access checked).
  if (id) await requireRecordAccess(actor, "staffMember", id);
  const building = id ? null : await getBuilding(actor);
  return db.$transaction(async (tx) => {
    const data = {
      fullName: input.fullName,
      position: input.position,
      phone: input.phone,
      startDate: input.startDate ? toDbDate(input.startDate) : null,
      endDate: input.endDate ? toDbDate(input.endDate) : null,
      notes: input.notes,
      ...(canSalary ? { salaryAmount: input.salaryAmount != null ? centsToDecimalString(input.salaryAmount) : null } : {}),
    };
    const mask = (s: Record<string, unknown>) => ({ ...s, salaryAmount: s.salaryAmount != null ? "(restricted)" : null });
    if (id) {
      const before = await tx.staffMember.findUniqueOrThrow({ where: { id } });
      const after = await tx.staffMember.update({ where: { id }, data });
      await audit(tx, actor, { action: "staff.update", entityType: "StaffMember", entityId: id, summary: `Updated staff record ${after.fullName}${canSalary && String(before.salaryAmount) !== String(after.salaryAmount) ? " (salary changed)" : ""}`, before: mask(before), after: mask(after) });
      return after;
    }
    const s = await tx.staffMember.create({ data: { buildingId: building!.id, ...data } });
    await audit(tx, actor, { action: "staff.create", entityType: "StaffMember", entityId: s.id, summary: `Added staff record ${s.fullName} (${s.position})`, after: mask(s) });
    return s;
  });
}

/** Sets a staff member's salary (for roles with salary access but not staff management). */
export async function setStaffSalary(actor: Actor, id: string, salaryAmount: Cents | null) {
  requirePermission(actor, "salary.manage");
  await requireRecordAccess(actor, "staffMember", id);
  return db.$transaction(async (tx) => {
    const before = await tx.staffMember.findUniqueOrThrow({ where: { id } });
    const after = await tx.staffMember.update({ where: { id }, data: { salaryAmount: salaryAmount != null ? centsToDecimalString(salaryAmount) : null } });
    await audit(tx, actor, { action: "staff.salary_change", entityType: "StaffMember", entityId: id, summary: `Changed the salary of ${before.fullName} (amount restricted)` });
    return after;
  });
}

export async function getStaffMember(actor: Actor, id: string) {
  requirePermission(actor, "staff.view");
  const s = await db.staffMember.findUnique({ where: { id }, include: { tasks: { orderBy: [{ status: "asc" }, { dueDate: "asc" }] } } });
  if (!s || !canAccessProperty(actor, s.buildingId)) return null;
  const showSalary = can(actor.role, "salary.view");
  const salaryExpenses = showSalary ? await db.expense.findMany({ where: { staffMemberId: id, category: "SALARIES" }, orderBy: [{ servicePeriodStart: "desc" }, { createdAt: "desc" }] }) : [];
  return { staff: { ...s, salaryAmount: showSalary ? cents(s.salaryAmount) : null }, salaryExpenses, showSalary };
}

export async function listTasks(actor: Actor, status: "OPEN" | "DONE" | "CANCELLED" | "" = "OPEN") {
  requirePermission(actor, "staff.view");
  return db.staffTask.findMany({ where: { ...(status ? { status } : {}), ...propertyWhere(actor) }, include: { staffMember: true }, orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }] });
}

export async function createTask(actor: Actor, input: { title: string; staffMemberId: string | null; dueDate: ISODate | null; notes: string | null }) {
  requirePermission(actor, "tasks.manage");
  return db.$transaction(async (tx) => {
    // A task goes to current staff only: someone whose end date has passed is a former staff member.
    let buildingId: string;
    if (input.staffMemberId) {
      const s = await tx.staffMember.findUnique({ where: { id: input.staffMemberId }, select: { fullName: true, endDate: true, buildingId: true } });
      if (!s) throw new BusinessError("Choose a staff member.");
      await requireWorkingProperty(actor, s.buildingId, tx);
      if (s.endDate && fromDbDate(s.endDate) < todayISO()) throw new BusinessError(`${s.fullName} has left (former staff). Assign the task to a current staff member.`);
      // A task belongs to its staff member's property (multi-property).
      buildingId = s.buildingId;
    } else buildingId = (await getBuilding(actor)).id;
    const t = await tx.staffTask.create({ data: { ...input, buildingId, dueDate: input.dueDate ? toDbDate(input.dueDate) : null, createdById: actor.id } });
    await audit(tx, actor, { action: "task.create", entityType: "StaffTask", entityId: t.id, summary: `Created task "${t.title}"` });
    return t;
  });
}

export async function setTaskStatus(actor: Actor, id: string, status: "DONE" | "CANCELLED") {
  requirePermission(actor, "tasks.manage");
  await requireRecordAccess(actor, "staffTask", id);
  return db.$transaction(async (tx) => {
    const t = await tx.staffTask.findUniqueOrThrow({ where: { id } });
    if (t.status !== "OPEN") throw new BusinessError("This task is already closed.");
    const after = await tx.staffTask.update({ where: { id }, data: { status, completedAt: new Date(), completedById: actor.id } });
    await audit(tx, actor, { action: status === "DONE" ? "task.complete" : "task.cancel", entityType: "StaffTask", entityId: id, summary: `${status === "DONE" ? "Completed" : "Cancelled"} task "${t.title}"` });
    return after;
  });
}

// ---------------------------------------------------------------- work orders

export interface WorkOrderInput {
  title: string;
  description: string | null;
  unitId: string | null;
  location: string | null;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  reportedVia: string | null;
}

export async function createWorkOrder(actor: Actor, input: WorkOrderInput) {
  requirePermission(actor, "workorders.manage");
  if (!input.unitId && !input.location) throw new BusinessError("Choose a unit or describe the common area.");
  // A unit's work order belongs to the unit's property; a common-area one to the selected property.
  let buildingId: string;
  if (input.unitId) {
    const u = await db.unit.findUnique({ where: { id: input.unitId }, select: { buildingId: true } });
    if (!u) throw new BusinessError("Choose a unit.");
    await requireWorkingProperty(actor, u.buildingId);
    buildingId = u.buildingId;
  } else buildingId = (await getBuilding(actor)).id;
  return db.$transaction((tx) => insertWorkOrder(tx, actor, buildingId, input, null));
}

/** Opens a work order inside the caller's transaction (also from a tenant move-out, which it then references). */
export async function insertWorkOrder(tx: Tx, actor: Actor, buildingId: string, input: WorkOrderInput, moveOutId: string | null) {
  const number = await nextNumber(tx, "WO", "WO", Number(todayISO().slice(0, 4)));
  const w = await tx.workOrder.create({ data: { number, buildingId, ...input, moveOutId, createdById: actor.id } });
  await audit(tx, actor, { action: "workorder.create", entityType: "WorkOrder", entityId: w.id, summary: `Opened work order ${number}: ${w.title}`, after: { ...input, moveOutId } });
  return w;
}

const NEXT_STATUSES: Record<string, string[]> = {
  OPEN: ["ASSIGNED", "IN_PROGRESS", "CANCELLED"],
  ASSIGNED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function allowedNextStatuses(status: string) {
  return NEXT_STATUSES[status] ?? [];
}

export async function updateWorkOrder(
  actor: Actor,
  id: string,
  input: {
    status: "OPEN" | "ASSIGNED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
    assignee: string | null;
    quoteAmount: Cents | null;
    outcome: string | null;
    costTreatment: string | null;
  },
) {
  requirePermission(actor, "workorders.manage");
  await requireRecordAccess(actor, "workOrder", id);
  return db.$transaction(async (tx) => {
    // Locked, so two people saving at once apply one status change at a time (as decideQuote does).
    await tx.$queryRaw`SELECT id FROM "WorkOrder" WHERE id = ${id} FOR UPDATE`;
    const before = await tx.workOrder.findUniqueOrThrow({ where: { id } });
    if (before.status === "COMPLETED" || before.status === "CANCELLED") throw new BusinessError("This work order is closed.");
    if (input.status !== before.status && !allowedNextStatuses(before.status).includes(input.status)) {
      throw new BusinessError(`A work order cannot move from ${before.status} to ${input.status}.`);
    }
    if (input.status === "ASSIGNED" && !input.assignee) throw new BusinessError("Enter who the work is assigned to.");
    if (input.status === "COMPLETED" && (!input.outcome || !input.costTreatment)) {
      throw new BusinessError("A completed work order needs an outcome and a cost treatment.");
    }
    const quoteChanged = (input.quoteAmount != null ? centsToDecimalString(input.quoteAmount) : null) !== (before.quoteAmount != null ? String(before.quoteAmount) : null);
    const after = await tx.workOrder.update({
      where: { id },
      data: {
        status: input.status,
        assignee: input.assignee,
        quoteAmount: input.quoteAmount != null ? centsToDecimalString(input.quoteAmount) : null,
        quoteApproved: quoteChanged ? null : before.quoteApproved,
        outcome: input.outcome,
        costTreatment: input.costTreatment,
        closedAt: input.status === "COMPLETED" || input.status === "CANCELLED" ? new Date() : null,
      },
    });
    await audit(tx, actor, { action: "workorder.update", entityType: "WorkOrder", entityId: id, summary: `Updated work order ${before.number} (${before.status} → ${after.status})`, before, after });
    return after;
  });
}

export async function decideQuote(actor: Actor, id: string, approved: boolean) {
  requirePermission(actor, "workorders.approve_quote");
  await requireRecordAccess(actor, "workOrder", id);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "WorkOrder" WHERE id = ${id} FOR UPDATE`;
    const w = await tx.workOrder.findUniqueOrThrow({ where: { id } });
    if (w.quoteAmount == null) throw new BusinessError("There is no quote to decide on.");
    if (w.status === "COMPLETED" || w.status === "CANCELLED") throw new BusinessError("This work order is closed.");
    // A quote is decided once; entering a revised quote amount clears the decision (updateWorkOrder).
    if (w.quoteApproved != null) throw new BusinessError(`This quote has already been ${w.quoteApproved ? "approved" : "rejected"}. Enter a revised quote to ask for a new decision.`);
    const after = await tx.workOrder.update({ where: { id }, data: { quoteApproved: approved } });
    await audit(tx, actor, {
      action: approved ? "workorder.quote_approve" : "workorder.quote_reject",
      entityType: "WorkOrder",
      entityId: id,
      summary: `${approved ? "Approved" : "Rejected"} quote of ${formatMoney(cents(w.quoteAmount)!)} on ${w.number}`,
      before: { status: w.status, quoteApproved: null },
      after: { status: after.status, quoteApproved: approved },
    });
    return after;
  });
}

/** Work orders per status, all of them (the Maintenance summary; filters on the list do not change it). */
export async function workOrderCounts(actor: Actor) {
  requirePermission(actor, "workorders.view");
  const rows = await db.workOrder.groupBy({ by: ["status"], where: propertyWhere(actor), _count: { _all: true } });
  const of = (s: string) => rows.find((r) => r.status === s)?._count._all ?? 0;
  return { total: rows.reduce((t, r) => t + r._count._all, 0), open: of("OPEN"), assigned: of("ASSIGNED"), inProgress: of("IN_PROGRESS"), completed: of("COMPLETED"), cancelled: of("CANCELLED") };
}

export async function listWorkOrders(actor: Actor, status?: string) {
  requirePermission(actor, "workorders.view");
  return db.workOrder.findMany({
    where: {
      ...propertyWhere(actor),
      ...(status === "OPEN_ALL" || !status
        ? { status: { in: ["OPEN" as const, "ASSIGNED" as const, "IN_PROGRESS" as const] } }
        : status === "NOT_STARTED"
          ? { status: { in: ["OPEN" as const, "ASSIGNED" as const] } }
          : status === "ALL"
            ? {}
            : { status: status as "OPEN" }),
    },
    include: { unit: true, building: { select: { id: true, code: true, name: true } } },
    orderBy: [{ createdAt: "desc" }],
  });
}

/** Work orders, any status, for the given units (e.g. the units on an account's agreements). */
export async function workOrdersForUnits(actor: Actor, unitIds: string[]) {
  requirePermission(actor, "workorders.view");
  if (unitIds.length === 0) return [];
  return db.workOrder.findMany({ where: { unitId: { in: unitIds }, ...propertyWhere(actor) }, include: { unit: true }, orderBy: [{ createdAt: "desc" }], take: 50 });
}

export async function getWorkOrder(actor: Actor, id: string) {
  requirePermission(actor, "workorders.view");
  const w = await db.workOrder.findUnique({ where: { id }, include: { unit: true, expenses: true, building: { select: { id: true, code: true, name: true } } } });
  if (!w || !canAccessProperty(actor, w.buildingId)) return null;
  return { workOrder: w, users: await userNames([w.createdById]) };
}
