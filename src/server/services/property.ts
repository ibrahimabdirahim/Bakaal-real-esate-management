// Units, accounts (people/companies) and agreements.

import { db, type DbOrTx, type Tx } from "@/server/db";
import { accountVisible, accountWhere, canAccessProperty, propertyWhere, requireAccountAccess, requireActiveProperty, requireOperationalContext, requireRecordAccess, requireWorkingProperty, scopeIds } from "@/server/properties/access";
import { audit } from "@/server/audit";
import { BusinessError, requirePermission, type Actor } from "@/server/auth/actor";
import { can } from "@/server/auth/permissions";
import { cents, describeDbError, findBuilding, getBuilding, lockActiveParty } from "@/server/services/common";
import { registrationProgress } from "@/lib/capacity";
import { matchUnitTypeIn, normalizeUnitTypeName, UNIT_TYPES, unitTypeKey, unitTypeNameProblem, unitTypeProblem } from "@/lib/unit-types";
import { attachStaged } from "@/server/services/documents";
import { billMonth } from "@/server/services/billing";
import { CONTACT_FIELD_LABELS, changedContactFields, matchingContactFields, normalizeEmail, normalizeIdNumber, normalizePhone, type ContactDetails, type ContactField } from "@/lib/contact";
import { isInForce, occupancyOn, type Occupancy } from "@/server/services/occupancy";
import { centsToDecimalString, sumCents, type Cents } from "@/lib/money";
import { fromDbDate, monthEnd, monthStart, optionalFromDbDate, toDbDate, todayISO, type ISODate } from "@/lib/dates";
import { endingRange, type EndingFilter } from "@/lib/agreement-expiry";
import type { AccountContext, ContextAgreement, ContextUnit } from "@/lib/account-context";

// ---------------------------------------------------------------- units

/** Unit list filters: one occupancy, any occupied unit, or retired units. Occupancy filters cover units in use only (as the dashboard counts them). */
export type UnitFilter = Occupancy | "OCCUPIED" | "RETIRED" | "";

export async function listUnits(actor: Actor, filter: { q?: string; occupancy?: UnitFilter } = {}) {
  requirePermission(actor, "units.view");
  const today = todayISO();
  const units = await db.unit.findMany({
    where: {
      ...propertyWhere(actor),
      ...(filter.q ? { OR: [{ unitNumber: { contains: filter.q, mode: "insensitive" } }, { unitType: { contains: filter.q, mode: "insensitive" } }] } : {}),
    },
    include: { building: { select: { id: true, code: true, name: true } }, block: { select: { id: true, name: true } }, agreements: { include: { party: { select: { id: true, displayName: true } }, moveOuts: { where: { status: "IN_PROGRESS" }, select: { id: true } } } } },
  });
  const rows = units.map((u) => {
    const spans = u.agreements.map((a) => ({
      ...a,
      startDate: fromDbDate(a.startDate),
      endDate: optionalFromDbDate(a.endDate),
    }));
    const occupancy = occupancyOn(spans, today);
    const live = spans.filter((a) => a.status !== "CANCELLED" && a.startDate <= today && (a.endDate == null || a.endDate >= today));
    const rental = live.find((a) => a.type === "RENTAL");
    const owner = live.find((a) => a.type === "OWNERSHIP");
    return {
      id: u.id,
      unitNumber: u.unitNumber,
      /** The unit's property (multi-property) and optional block. */
      property: u.building,
      block: u.block,
      floor: u.floor,
      unitType: u.unitType,
      isActive: u.isActive,
      occupancy,
      /** Readiness for the next occupant (move-out), separate from occupancy; null = not recorded. */
      readiness: u.readiness,
      /**
       * Move-Out from the register (2026-11-23): the rental agreement in force today that is still active (the
       * one a move-out can be started on), and its move-out in progress if there is one; null otherwise
       * (no tenant, an owner or managed unit, an agreement already ended or scheduled to end).
       */
      moveOut: rental && rental.status === "ACTIVE" ? { agreementId: rental.id, inProgressId: rental.moveOuts[0]?.id ?? null } : null,
      tenant: rental ? rental.party : null,
      owner: owner ? owner.party : null,
      monthlyRent: rental ? cents(rental.rentAmount) : null,
      /** Has ever had an agreement (cancelled ones, entered in error, do not count): false = never had an account. */
      everAssigned: spans.some((a) => a.status !== "CANCELLED"),
    };
  });
  rows.sort((a, b) => (a.property.code ?? a.property.name).localeCompare(b.property.code ?? b.property.name) || a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
  switch (filter.occupancy) {
    case undefined:
    case "":
      return rows;
    case "RETIRED":
      return rows.filter((r) => !r.isActive);
    case "OCCUPIED":
      return rows.filter((r) => r.isActive && r.occupancy !== "VACANT");
    default:
      return rows.filter((r) => r.isActive && r.occupancy === filter.occupancy);
  }
}

export async function getUnit(actor: Actor, id: string) {
  requirePermission(actor, "units.view");
  const unit = await db.unit.findUnique({
    where: { id },
    include: {
      agreements: { include: { party: true, charges: { orderBy: { effectiveFrom: "asc" } } }, orderBy: { startDate: "desc" } },
      workOrders: { orderBy: { createdAt: "desc" }, take: 20 },
      building: { select: { id: true, code: true, name: true, status: true } },
      block: { select: { id: true, name: true } },
    },
  });
  if (!unit || !canAccessProperty(actor, unit.buildingId)) return null;
  const canSeeFinance = can(actor.role, "invoices.view");
  const invoices = canSeeFinance
    ? await db.invoice.findMany({ where: { unitId: id, status: "ISSUED" }, include: { party: true }, orderBy: { issueDate: "desc" }, take: 24 })
    : [];
  return { unit, invoices, occupancy: occupancyOn(unit.agreements.map((a) => ({ ...a, startDate: fromDbDate(a.startDate), endDate: optionalFromDbDate(a.endDate) })), todayISO()) };
}

// ---------------------------------------------------------------- retiring a unit (2026-11-20)

/** Why a unit is retired (the reason is required; Other needs a description). */
export const RETIREMENT_REASONS = {
  REMOVED: "Unit removed from property",
  RENOVATION: "Property renovation or reconstruction",
  SOLD: "Property sold or transferred",
  NOT_MANAGED: "Unit no longer under BAKAAL management",
  MERGED: "Unit merged with another unit",
  OTHER: "Other",
} as const;
export type RetirementReason = keyof typeof RETIREMENT_REASONS;

/** Agreements that stop a unit being retired: not cancelled, and in force today or starting later (the existing rule). */
const blockingAgreements = (unitId: string) => ({ unitId, status: { not: "CANCELLED" as const }, OR: [{ endDate: null }, { endDate: { gte: toDbDate(todayISO()) } }] });
const OPEN_WORK = ["OPEN", "ASSIGNED", "IN_PROGRESS"] as const;

/** What is still owed on the unit's issued invoices (any account), after allocated payments and credit notes. */
async function unitOutstanding(tx: DbOrTx, unitId: string): Promise<Cents> {
  const invoices = await tx.invoice.findMany({ where: { unitId, status: "ISSUED" }, select: { total: true, allocations: { where: { reversedAt: null }, select: { amount: true } }, creditNotes: { select: { amount: true } } } });
  return sumCents(invoices.map((i) => Math.max(0, cents(i.total)! - sumCents(i.allocations.map((a) => cents(a.amount)!)) - sumCents(i.creditNotes.map((c) => cents(c.amount)!)))));
}

/**
 * What the Retire Unit review shows: the unit, who holds it today, the agreements that must be ended
 * first (none = it may be retired), and, for roles that may see them, the money still owed on the unit
 * and its open work orders (shown, never changed: retiring neither clears debt nor closes work).
 */
export async function retirementOverview(actor: Actor, id: string) {
  requirePermission(actor, "units.manage");
  const unit = await db.unit.findUnique({ where: { id }, include: { building: { select: { name: true } } } });
  if (!unit || !canAccessProperty(actor, unit.buildingId)) return null;
  const today = todayISO();
  const [blocking, latest, workOrders] = await Promise.all([
    db.agreement.findMany({ where: blockingAgreements(id), include: { party: { select: { id: true, displayName: true } } }, orderBy: [{ type: "asc" }, { startDate: "asc" }] }),
    db.agreement.findFirst({ where: { unitId: id, status: { not: "CANCELLED" } }, include: { party: { select: { id: true, displayName: true } } }, orderBy: { startDate: "desc" } }),
    can(actor.role, "workorders.view") ? db.workOrder.findMany({ where: { unitId: id, status: { in: [...OPEN_WORK] } }, select: { id: true, number: true, title: true, status: true }, orderBy: { createdAt: "asc" } }) : Promise.resolve(null),
  ]);
  const spans = blocking.map((a) => ({ ...a, startDate: fromDbDate(a.startDate), endDate: optionalFromDbDate(a.endDate) }));
  const inForce = spans.filter((a) => isInForce(a, today));
  return {
    unit: { id: unit.id, unitNumber: unit.unitNumber, floor: unit.floor, unitType: unit.unitType, isActive: unit.isActive, building: unit.building.name },
    occupancy: occupancyOn(spans, today),
    /** The account(s) holding the unit today, with their category (tenant, owner, managed owner). */
    holders: [...new Map(inForce.map((a) => [a.party.id, { id: a.party.id, name: a.party.displayName, types: accountTypesOf(inForce.filter((x) => x.partyId === a.partyId).map((x) => x.type)) }])).values()],
    blockers: spans.map((a) => ({ id: a.id, type: a.type, party: a.party, startDate: a.startDate, endDate: a.endDate, startsLater: a.startDate > today })),
    lastAgreement: latest ? { id: latest.id, type: latest.type, party: latest.party, status: latest.status, endDate: optionalFromDbDate(latest.endDate) } : null,
    outstanding: can(actor.role, "invoices.view") ? await unitOutstanding(db, id) : null,
    openWorkOrders: workOrders,
  };
}
export type RetirementOverview = NonNullable<Awaited<ReturnType<typeof retirementOverview>>>;

/**
 * Retires a unit (2026-11-20). Only when no agreement is in force or starting later (the existing rule):
 * a tenancy, ownership record or management agreement is ended first through the agreement workflow,
 * never here. Nothing else changes: no agreement is cancelled, no account, invoice, payment, balance,
 * work order or document is touched, and no financial adjustment is made. The unit row is locked, so
 * a repeated or simultaneous request finds it already retired. The audit entry is the retirement
 * record: reason, notes and the unit's situation at that moment.
 */
export async function retireUnit(actor: Actor, id: string, input: { reason: string; otherReason: string | null; notes: string | null }) {
  requirePermission(actor, "units.manage");
  await requireRecordAccess(actor, "unit", id);
  const reason = Object.keys(RETIREMENT_REASONS).find((k) => k === input.reason) as RetirementReason | undefined;
  if (!reason) throw new BusinessError("Choose the reason for retiring the unit.");
  const other = input.otherReason?.trim() || null;
  if (reason === "OTHER" && (!other || other.length < 3)) throw new BusinessError("Describe the reason for retiring the unit.");
  if (other && other.length > 300) throw new BusinessError("Keep the reason to 300 characters or fewer.");
  const notes = input.notes?.trim() || null;
  if (notes && notes.length > 1000) throw new BusinessError("Keep the notes to 1,000 characters or fewer.");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Unit" WHERE id = ${id} FOR UPDATE`;
    const unit = await tx.unit.findUnique({ where: { id }, include: { building: { select: { name: true } } } });
    if (!unit) throw new BusinessError("This unit does not exist.");
    if (!unit.isActive) throw new BusinessError(`Unit ${unit.unitNumber} is already retired.`);
    const blocking = await tx.agreement.findMany({ where: blockingAgreements(id), include: { party: { select: { displayName: true } } } });
    if (blocking.length) {
      const list = blocking.map((a) => `${AGREEMENT_TYPE_WORDS[a.type]} with ${a.party.displayName}`).join("; ");
      throw new BusinessError(`Unit ${unit.unitNumber} cannot be retired while an agreement is in force or starting later (${list}). End it through the agreement first; retiring never ends or cancels an agreement.`);
    }
    const latest = await tx.agreement.findFirst({ where: { unitId: id, status: { not: "CANCELLED" } }, include: { party: { select: { id: true, displayName: true } } }, orderBy: { startDate: "desc" } });
    const snapshot = {
      unitNumber: unit.unitNumber,
      building: unit.building.name,
      floor: unit.floor,
      unitType: unit.unitType,
      reason,
      reasonText: reason === "OTHER" ? other : RETIREMENT_REASONS[reason],
      notes,
      statusAtRetirement: "Vacant (no agreement in force)",
      lastAgreement: latest ? { id: latest.id, type: latest.type, partyId: latest.party.id, account: latest.party.displayName, status: latest.status, endDate: optionalFromDbDate(latest.endDate) } : null,
      outstandingOnUnit: centsToDecimalString(await unitOutstanding(tx, id)),
      openWorkOrders: await tx.workOrder.count({ where: { unitId: id, status: { in: [...OPEN_WORK] } } }),
    };
    const after = await tx.unit.update({ where: { id }, data: { isActive: false } });
    await audit(tx, actor, {
      action: "unit.retire",
      entityType: "Unit",
      entityId: id,
      summary: `Retired unit ${unit.unitNumber}: ${snapshot.reasonText}`,
      reason: snapshot.reasonText,
      before: { isActive: true },
      after: snapshot,
    });
    return after;
  });
}

/** Returns a retired unit to use (a separate, confirmed and audited action; nothing else changes). */
export async function returnUnitToUse(actor: Actor, id: string, reason: string | null) {
  requirePermission(actor, "units.manage");
  await requireRecordAccess(actor, "unit", id);
  const why = reason?.trim() || null;
  if (why && why.length > 300) throw new BusinessError("Keep the reason to 300 characters or fewer.");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Unit" WHERE id = ${id} FOR UPDATE`;
    const unit = await tx.unit.findUnique({ where: { id } });
    if (!unit) throw new BusinessError("This unit does not exist.");
    if (unit.isActive) throw new BusinessError(`Unit ${unit.unitNumber} is already in use.`);
    const after = await tx.unit.update({ where: { id }, data: { isActive: true } });
    await audit(tx, actor, { action: "unit.return_to_use", entityType: "Unit", entityId: id, summary: `Returned unit ${unit.unitNumber} to use`, reason: why, before: { isActive: false }, after: { isActive: true } });
    return after;
  });
}

/** The latest retirement record of a unit (who, when, why), or null (e.g. retired before records were kept). */
export async function unitRetirementRecord(actor: Actor, id: string) {
  requirePermission(actor, "units.view");
  await requireRecordAccess(actor, "unit", id);
  const event = await db.auditEvent.findFirst({ where: { entityType: "Unit", entityId: id, action: "unit.retire" }, orderBy: { occurredAt: "desc" } });
  if (!event) return null;
  const after = (event.after ?? {}) as { reasonText?: string | null; notes?: string | null; statusAtRetirement?: string; lastAgreement?: { id: string; type: string; partyId: string; account: string; status: string; endDate: string | null } | null };
  const by = event.actorId ? await db.user.findUnique({ where: { id: event.actorId }, select: { name: true } }) : null;
  return { at: event.occurredAt, by: by?.name ?? event.actorEmail ?? "—", reason: after.reasonText ?? event.reason ?? "—", notes: after.notes ?? null, statusAtRetirement: after.statusAtRetirement ?? null, lastAgreement: after.lastAgreement ?? null };
}

const AGREEMENT_TYPE_WORDS = { RENTAL: "rental agreement", OWNERSHIP: "ownership record", MANAGEMENT: "management agreement" } as const;

export interface UnitInput {
  unitNumber: string;
  floor: string | null;
  unitType: string | null;
  notes: string | null;
  /** Optional block of the same property (multi-property). Undefined = unchanged / none. */
  blockId?: string | null;
}

/**
 * Unit numbers are unique within a building, ignoring letter case and surrounding
 * spaces. Checked here for a clear message; a case-insensitive unique index enforces it
 * under concurrency.
 */
async function requireFreeUnitNumber(tx: DbOrTx, buildingId: string, unitNumber: string, excludeId?: string) {
  const clash = await tx.unit.findFirst({
    where: { buildingId, unitNumber: { equals: unitNumber.trim(), mode: "insensitive" }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { unitNumber: true, isActive: true },
  });
  if (!clash) return;
  const as = clash.unitNumber !== unitNumber.trim() ? ` (registered as “${clash.unitNumber}”)` : "";
  throw new BusinessError(`Unit number ${unitNumber.trim()} already exists in this building${as}${clash.isActive ? "" : ", as a retired unit"}.`);
}

const unitNumberTaken = (input: UnitInput) => `Unit number ${input.unitNumber} already exists in this building.`;

/** Every unit type offered on the unit forms: the built-in list, then those added by staff (oldest first). */
export async function unitTypeOptions(tx: DbOrTx = db): Promise<string[]> {
  const added = await tx.unitType.findMany({ orderBy: { createdAt: "asc" }, select: { name: true } });
  return [...UNIT_TYPES, ...added.map((t) => t.name)];
}

/**
 * Adds a unit type (2026-11-20) for those who may manage units. The name is trimmed to single spaces;
 * a type differing only in letter case or spacing from a built-in or added one is refused (the
 * database's unique key refuses it too, also when two people add it at once). Existing units and
 * types are not changed.
 */
export async function createUnitType(actor: Actor, input: { name: string; description: string | null }) {
  requirePermission(actor, "units.manage");
  requireOperationalContext(actor); // "All properties" is read-only
  const problem = unitTypeNameProblem(input.name);
  if (problem) throw new BusinessError(problem);
  const name = normalizeUnitTypeName(input.name);
  const description = input.description?.trim() || null;
  if (description && description.length > 200) throw new BusinessError("Keep the description to 200 characters or fewer.");
  const taken = (existing: string) => new BusinessError(`“${existing}” is already a unit type. Choose it from the list.`);
  try {
    return await db.$transaction(async (tx) => {
      const existing = matchUnitTypeIn(name, await unitTypeOptions(tx));
      if (existing) throw taken(existing);
      const type = await tx.unitType.create({ data: { name, key: unitTypeKey(name), description, createdById: actor.id } });
      await audit(tx, actor, { action: "unit_type.create", entityType: "UnitType", entityId: type.id, summary: `Added unit type ${name}`, after: type });
      return type;
    });
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    if (describeDbError(e) === "A record with these details already exists.") throw taken(name);
    throw new BusinessError(describeDbError(e) ?? "Could not add the unit type.");
  }
}

/** The property of a unit the actor may reach (refused as "not found" otherwise). */
async function unitProperty(actor: Actor, unitId: string, tx: DbOrTx = db) {
  const u = await tx.unit.findUnique({ where: { id: unitId }, select: { building: true } });
  // Same wording as before multi-property (the workflow test and users rely on it).
  if (!u) throw new BusinessError("Choose a unit of this building.");
  await requireWorkingProperty(actor, u.building.id, tx);
  return u.building;
}

/** A unit's block must be an active block of the same property (the database checks too). */
async function requireBlockOf(tx: DbOrTx, buildingId: string, blockId: string | null | undefined) {
  if (!blockId) return;
  const block = await tx.block.findUnique({ where: { id: blockId } });
  if (!block || block.buildingId !== buildingId) throw new BusinessError("Choose a block of this property.");
  if (!block.isActive) throw new BusinessError(`Block ${block.name} is no longer in use.`);
}

async function insertUnit(tx: Tx, actor: Actor, buildingId: string, input: UnitInput) {
  await requireFreeUnitNumber(tx, buildingId, input.unitNumber);
  await requireBlockOf(tx, buildingId, input.blockId);
  const unit = await tx.unit.create({ data: { buildingId, ...input, blockId: input.blockId ?? null } });
  await audit(tx, actor, { action: "unit.create", entityType: "Unit", entityId: unit.id, summary: `Created unit ${unit.unitNumber}`, after: unit });
  return unit;
}

export async function createUnit(actor: Actor, input: UnitInput) {
  requirePermission(actor, "units.manage");
  const typeProblem = unitTypeProblem(input.unitType, null, await unitTypeOptions());
  if (typeProblem) throw new BusinessError(typeProblem);
  const building = await getBuilding(actor);
  if (building.status === "ARCHIVED") throw new BusinessError(`${building.code ?? building.name} is archived: units cannot be added.`);
  try {
    return await db.$transaction((tx) => insertUnit(tx, actor, building.id, input));
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    throw new BusinessError(describeDbError(e) === "A record with these details already exists." ? unitNumberTaken(input) : (describeDbError(e) ?? "Could not create the unit."));
  }
}

/**
 * Edits a unit's details. Retiring and returning to use are their own reviewed, audited actions
 * (retireUnit, returnUnitToUse), so they never happen as a side effect of an edit; a retired unit's
 * details are not edited (return it to use first).
 */
export async function updateUnit(actor: Actor, id: string, input: UnitInput) {
  requirePermission(actor, "units.manage");
  await requireRecordAccess(actor, "unit", id);
  try {
    return await db.$transaction(async (tx) => {
      const before = await tx.unit.findUniqueOrThrow({ where: { id } });
      if (!before.isActive) throw new BusinessError("This unit is retired, so its details are not edited. Return it to use first if it is in use again.");
      const typeProblem = unitTypeProblem(input.unitType, before.unitType, await unitTypeOptions(tx));
      if (typeProblem) throw new BusinessError(typeProblem);
      await requireFreeUnitNumber(tx, before.buildingId, input.unitNumber, id);
      if (input.blockId !== undefined) await requireBlockOf(tx, before.buildingId, input.blockId);
      const unit = await tx.unit.update({ where: { id }, data: { unitNumber: input.unitNumber, floor: input.floor, unitType: input.unitType, notes: input.notes, ...(input.blockId !== undefined ? { blockId: input.blockId } : {}) } });
      await audit(tx, actor, { action: "unit.update", entityType: "Unit", entityId: id, summary: `Updated unit ${unit.unitNumber}`, before, after: unit });
      return unit;
    });
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    throw new BusinessError(describeDbError(e) === "A record with these details already exists." ? unitNumberTaken(input) : (describeDbError(e) ?? "Could not update the unit."));
  }
}

/**
 * Registration progress for the building: capacity (from Settings) versus units in use
 * in the register. Retired units are reported separately and not counted. Returns null
 * when no building exists yet.
 */
export async function unitRegistration(actor: Actor) {
  requirePermission(actor, "units.view");
  const building = await findBuilding(actor);
  if (!building) return null;
  const [registered, retired] = await Promise.all([
    db.unit.count({ where: { buildingId: building.id, isActive: true } }),
    db.unit.count({ where: { buildingId: building.id, isActive: false } }),
  ]);
  return { ...registrationProgress(building.totalUnits, registered), retired };
}

// ---------------------------------------------------------------- accounts (parties)

export interface PartyInput {
  displayName: string;
  phone: string | null;
  email: string | null;
  idNumber: string | null;
  notes: string | null;
}

/** Archived accounts are hidden from the register unless `includeArchived` is set. */
function agreementStatusOf(agreements: { status: string; startDate: Date }[], hasLive: boolean, today: ISODate): string {
  if (hasLive) return "Active";
  const upcoming = agreements.filter((a) => a.status !== "CANCELLED" && fromDbDate(a.startDate) > today).map((a) => fromDbDate(a.startDate)).sort()[0];
  if (upcoming) return `Starts ${upcoming}`;
  return agreements.some((a) => a.status !== "CANCELLED") ? "Ended" : "None";
}

export async function listParties(actor: Actor, q?: string, { includeArchived = false, type = "" }: { includeArchived?: boolean; type?: AccountType | "NONE" | "" } = {}) {
  requirePermission(actor, "accounts.view");
  const today = todayISO();
  const parties = await db.party.findMany({
    where: {
      // Accounts are global (one per person or company); only those visible in the actor's property scope are listed.
      AND: [
        accountWhere(actor),
        includeArchived ? {} : { archivedAt: null },
        q ? { OR: [{ displayName: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }, { email: { contains: q, mode: "insensitive" } }] } : {},
      ],
    },
    include: { agreements: { where: propertyWhere(actor), include: { unit: { select: { unitNumber: true } } } }, _count: { select: { agreements: true, invoices: true, payments: true } } },
    orderBy: { displayName: "asc" },
  });
  const balances = can(actor.role, "invoices.view") ? await partyBalances(parties.map((p) => p.id), scopeIds(actor)) : null;
  const rows = parties.map((p) => {
    const live = p.agreements.filter((a) => a.status !== "CANCELLED" && fromDbDate(a.startDate) <= today && (a.endDate == null || fromDbDate(a.endDate) >= today));
    const types = accountTypesOf(live.map((a) => a.type));
    const category = types.length ? types.map((t) => ACCOUNT_TYPE_LABELS[t]).join(" · ") : "No agreement in force";
    return {
      id: p.id,
      displayName: p.displayName,
      phone: p.phone,
      email: p.email,
      archived: p.archivedAt != null,
      types,
      category,
      units: [...new Set(live.map((a) => a.unit.unitNumber))],
      balance: balances?.get(p.id) ?? null,
      /** Agreements, invoices and payments in any status: an account with any is kept (no archive or deletion, F25). */
      history: p._count.agreements + p._count.invoices + p._count.payments,
      /** The state of the account's agreements today: in force, starting later, all ended, or none. */
      agreementStatus: agreementStatusOf(p.agreements, live.length > 0, today),
    };
  });
  if (type === "NONE") return rows.filter((r) => r.types.length === 0);
  return type ? rows.filter((r) => r.types.includes(type)) : rows;
}

/**
 * Balances per account, as accountBalance (F49): outstanding on issued invoices after allocated
 * payments and credit notes, and verified money not yet allocated (shown apart, never deducted from an invoice).
 */
export async function partyBalances(partyIds: string[], propertyIds: string[] | null = null): Promise<Map<string, { outstanding: Cents; unallocated: Cents }>> {
  const map = new Map<string, { outstanding: Cents; unallocated: Cents }>(partyIds.map((id) => [id, { outstanding: 0, unallocated: 0 }]));
  if (partyIds.length === 0) return map;
  // Optionally limited to some properties (an account is global; its balance is shown per property scope).
  const scope = propertyIds;
  const rows = await db.$queryRaw<{ partyId: string; outstanding: string; unallocated: string }[]>`
    SELECT p.id AS "partyId",
      COALESCE((SELECT SUM(i.total) FROM "Invoice" i WHERE i."partyId" = p.id AND i.status = 'ISSUED' AND (${scope}::text[] IS NULL OR i."buildingId" = ANY(${scope}))), 0)
    - COALESCE((SELECT SUM(c.amount) FROM "CreditNote" c JOIN "Invoice" i ON i.id = c."invoiceId" WHERE i."partyId" = p.id AND i.status = 'ISSUED' AND (${scope}::text[] IS NULL OR i."buildingId" = ANY(${scope}))), 0)
    - COALESCE((SELECT SUM(a.amount) FROM "PaymentAllocation" a JOIN "Invoice" i ON i.id = a."invoiceId" WHERE i."partyId" = p.id AND i.status = 'ISSUED' AND a."reversedAt" IS NULL AND (${scope}::text[] IS NULL OR i."buildingId" = ANY(${scope}))), 0) AS outstanding,
      COALESCE((SELECT SUM(pm.amount) FROM "Payment" pm WHERE pm."partyId" = p.id AND pm.status = 'VERIFIED' AND (${scope}::text[] IS NULL OR pm."buildingId" = ANY(${scope}))), 0)
    - COALESCE((SELECT SUM(a.amount) FROM "PaymentAllocation" a JOIN "Payment" pm ON pm.id = a."paymentId" WHERE pm."partyId" = p.id AND pm.status = 'VERIFIED' AND a."reversedAt" IS NULL AND (${scope}::text[] IS NULL OR pm."buildingId" = ANY(${scope}))), 0) AS unallocated
    FROM "Party" p WHERE p.id = ANY(${partyIds})`;
  for (const r of rows) map.set(r.partyId, { outstanding: cents(r.outstanding) ?? 0, unallocated: cents(r.unallocated) ?? 0 });
  return map;
}

export async function getParty(actor: Actor, id: string) {
  requirePermission(actor, "accounts.view");
  const party = await db.party.findUnique({
    where: { id },
    include: {
      agreements: { where: propertyWhere(actor), include: { unit: true, charges: true, building: { select: { id: true, code: true, name: true } } }, orderBy: { startDate: "desc" } },
    },
  });
  if (!party || !(await accountVisible(actor, id))) return null;
  const sensitive = can(actor.role, "accounts.view_sensitive");
  const [linked, archive, deletion] = await Promise.all([
    linkedRecordCounts(db, id),
    party.archivedAt
      ? db.auditEvent.findFirst({ where: { entityType: "Party", entityId: id, action: "account.archive" }, orderBy: { id: "desc" }, select: { occurredAt: true, actorEmail: true, reason: true } })
      : null,
    can(actor.role, "accounts.delete") ? deletionCheck(db, id) : null,
  ]);
  return {
    party: { ...party, idNumber: sensitive ? party.idNumber : party.idNumber ? "•••• (restricted)" : null },
    canSeeSensitive: sensitive,
    linked,
    archive,
    /** Only for roles that may delete. */
    deletion,
  };
}

export interface DuplicateMatch {
  id: string;
  displayName: string;
  archived: boolean;
  fields: ContactField[];
}

/** Another account (active or archived) already has this e-mail, phone or ID number. Never overridable. */
export class DuplicateAccountError extends BusinessError {
  matches: DuplicateMatch[];
  constructor(matches: DuplicateMatch[]) {
    const list = matches.map((m) => `${m.displayName}${m.archived ? " (archived)" : ""} — same ${m.fields.map((f) => CONTACT_FIELD_LABELS[f]).join(", ")}`).join("; ");
    super(`This account already exists: ${list}. Nothing was saved. Use the existing account or correct the details.`);
    this.name = "DuplicateAccountError";
    this.matches = matches;
  }
}

async function findDuplicates(tx: DbOrTx, input: ContactDetails, { excludeId, only }: { excludeId?: string; only?: ContactField[] } = {}): Promise<DuplicateMatch[]> {
  if (only?.length === 0) return [];
  if (!normalizeEmail(input.email) && !normalizePhone(input.phone) && !normalizeIdNumber(input.idNumber)) return [];
  // Compared in code (not SQL) so one set of normalisation rules applies everywhere.
  const candidates = await tx.party.findMany({
    where: { ...(excludeId ? { id: { not: excludeId } } : {}), OR: [{ email: { not: null } }, { phone: { not: null } }, { idNumber: { not: null } }] },
    select: { id: true, displayName: true, email: true, phone: true, idNumber: true, archivedAt: true },
    orderBy: { createdAt: "asc" },
  });
  return candidates.flatMap((c) => {
    const fields = matchingContactFields(input, c, only);
    return fields.length ? [{ id: c.id, displayName: c.displayName, archived: c.archivedAt != null, fields }] : [];
  });
}

// Serialises account creation and contact changes, so two submissions (or two users)
// cannot both pass the duplicate check before either is saved. The check runs inside
// the same transaction as the insert/update, so it always sees the latest committed data.
const lockAccountContacts = (tx: DbOrTx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bakaal.party.contacts'))`;

const maskParty = <T extends { idNumber: string | null }>(p: T) => ({ ...p, idNumber: p.idNumber ? "(set)" : null });

/** Creates an account; refused if any account, archived included, has the same e-mail, phone or ID number. */
export async function createParty(actor: Actor, input: PartyInput) {
  requirePermission(actor, "accounts.manage");
  return db.$transaction(async (tx) => {
    await lockAccountContacts(tx);
    const matches = await findDuplicates(tx, input);
    if (matches.length) throw new DuplicateAccountError(matches);
    // Accounts are global; the property it is created in makes it visible there before it has agreements.
    // (Scripts and tests without a session keep the release-1 behaviour: the first building, if any.)
    const origin = actor.propertyId === undefined ? await findBuilding() : await getBuilding(actor);
    const party = await tx.party.create({ data: { ...input, originBuildingId: origin?.id ?? null } });
    await audit(tx, actor, { action: "account.create", entityType: "Party", entityId: party.id, summary: `Created account ${party.displayName}`, after: maskParty(party), propertyId: origin?.id ?? null });
    return party;
  });
}

/**
 * Updates an account; refused if a *changed* e-mail, phone or ID number belongs to
 * another account (archived included). The account itself is excluded, and details
 * that did not change are not re-checked, so older duplicates can still be edited.
 */
export async function updateParty(actor: Actor, id: string, input: PartyInput) {
  requirePermission(actor, "accounts.manage");
  requireOperationalContext(actor); // "All properties" is read-only
  await requireAccountAccess(actor, id);
  return db.$transaction(async (tx) => {
    await lockAccountContacts(tx);
    const before = await tx.party.findUniqueOrThrow({ where: { id } });
    if (before.archivedAt) throw new BusinessError("This account is archived and can no longer be edited.");
    const matches = await findDuplicates(tx, input, { excludeId: id, only: changedContactFields(before, input) });
    if (matches.length) throw new DuplicateAccountError(matches);
    const party = await tx.party.update({ where: { id }, data: input });
    await audit(tx, actor, {
      action: "account.update",
      entityType: "Party",
      entityId: id,
      summary: `Updated account ${party.displayName}`,
      before: maskParty(before),
      after: maskParty(party),
    });
    return party;
  });
}

async function linkedRecordCounts(tx: DbOrTx, partyId: string) {
  const [agreements, invoices, payments] = await Promise.all([
    tx.agreement.count({ where: { partyId } }),
    tx.invoice.count({ where: { partyId } }),
    tx.payment.count({ where: { partyId } }),
  ]);
  return { agreements, invoices, payments };
}

/** Why an account cannot be archived, or null if it can. Counts every status, including cancelled and drafts. */
export function archiveBlocker(linked: { agreements: number; invoices: number; payments: number }): string | null {
  const parts = [
    linked.agreements && `${linked.agreements} agreement(s)`,
    linked.invoices && `${linked.invoices} invoice(s)`,
    linked.payments && `${linked.payments} payment(s)`,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return `This account cannot be archived because it has ${parts.join(", ")}. Accounts with agreements, invoices or payments stay in the register so their history remains complete.`;
}

/**
 * Audit entries about *other* records (agreements, payments, invoices, …) that mention
 * this account, even if those records no longer exist. The account's own lifecycle
 * entries (entityType "Party") are its history, not a dependency, and stay after deletion.
 */
async function auditReferenceCount(tx: DbOrTx, partyId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM "AuditEvent"
    WHERE "entityType" <> 'Party'
      AND ("entityId" = ${partyId} OR strpos(coalesce("before"::text, ''), ${partyId}) > 0 OR strpos(coalesce("after"::text, ''), ${partyId}) > 0)`;
  return rows[0]?.n ?? 0;
}

export type DeletionCheck = { agreements: number; invoices: number; payments: number; auditReferences: number };

export async function deletionCheck(tx: DbOrTx, partyId: string): Promise<DeletionCheck> {
  const [linked, auditReferences] = await Promise.all([linkedRecordCounts(tx, partyId), auditReferenceCount(tx, partyId)]);
  return { ...linked, auditReferences };
}

/** Why an account cannot be permanently deleted, or null if it can. */
export function deleteBlocker(check: DeletionCheck, { archived = false }: { archived?: boolean } = {}): string | null {
  const parts = [
    check.agreements && `${check.agreements} agreement(s)`,
    check.invoices && `${check.invoices} invoice(s)`,
    check.payments && `${check.payments} payment(s)`,
    check.auditReferences && `${check.auditReferences} audit log entr${check.auditReferences === 1 ? "y" : "ies"} about other records that refer to it`,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  const instead = archived ? "It stays archived." : "Archive it instead to take it out of use while keeping the record.";
  return `This account cannot be deleted because it has ${parts.join(", ")}. Deleting it would leave gaps in the financial and audit history. ${instead}`;
}


/**
 * Permanently deletes an account that was never used for anything. Administrators only,
 * with the typed confirmation "DELETE". Nothing else is deleted: the account's own audit
 * entries stay, and a final "account.delete" entry records who deleted it and when.
 */
/** Permanently deletes an account with no history (F25), after the one shared confirmation (F57). */
export async function deleteParty(actor: Actor, id: string, reason: string | null = null) {
  requirePermission(actor, "accounts.delete");
  requireOperationalContext(actor); // "All properties" is read-only
  await requireAccountAccess(actor, id);
  return db.$transaction(async (tx) => {
    // FOR UPDATE waits for (and then blocks) any transaction adding records for this account.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Party" WHERE id = ${id} FOR UPDATE`;
    if (locked.length === 0) throw new BusinessError("This account no longer exists. It may already have been deleted.");
    const party = await tx.party.findUniqueOrThrow({ where: { id } });
    const blocker = deleteBlocker(await deletionCheck(tx, id), { archived: party.archivedAt != null });
    if (blocker) throw new BusinessError(blocker);
    await tx.party.delete({ where: { id } });
    // Only what is needed to identify the record later; no contact or ID details.
    await audit(tx, actor, {
      action: "account.delete",
      entityType: "Party",
      entityId: id,
      summary: `Permanently deleted account ${party.displayName}`,
      before: { id, displayName: party.displayName, createdAt: party.createdAt, archivedAt: party.archivedAt },
      reason: reason?.trim() || null,
    });
    return { id, displayName: party.displayName };
  });
}

/** For a deleted account's old links (audit log, activity feed): who deleted it and when. */
export async function findDeletedParty(actor: Actor, id: string) {
  requirePermission(actor, "accounts.view");
  return db.auditEvent.findFirst({
    where: { entityType: "Party", entityId: id, action: "account.delete" },
    orderBy: { id: "desc" },
    select: { occurredAt: true, actorEmail: true, summary: true, reason: true },
  });
}

/**
 * Archives an account that was never used: it is hidden from the register and cannot
 * be used for new agreements, invoices or payments. Nothing is deleted.
 */
export async function archiveParty(actor: Actor, id: string, reason: string) {
  requirePermission(actor, "accounts.manage");
  requireOperationalContext(actor); // "All properties" is read-only
  await requireAccountAccess(actor, id);
  const why = reason.trim();
  if (!why) throw new BusinessError("Give a reason for archiving this account.");
  return db.$transaction(async (tx) => {
    // FOR UPDATE waits for (and blocks) any transaction adding records for this account.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Party" WHERE id = ${id} FOR UPDATE`;
    if (locked.length === 0) throw new BusinessError("Account not found.");
    const before = await tx.party.findUniqueOrThrow({ where: { id } });
    if (before.archivedAt) throw new BusinessError("This account is already archived.");
    const blocker = archiveBlocker(await linkedRecordCounts(tx, id));
    if (blocker) throw new BusinessError(blocker);
    const party = await tx.party.update({ where: { id }, data: { archivedAt: new Date() } });
    await audit(tx, actor, {
      action: "account.archive",
      entityType: "Party",
      entityId: id,
      summary: `Archived account ${party.displayName}`,
      before: maskParty(before),
      after: maskParty(party),
      reason: why,
    });
    return party;
  });
}

// ---------------------------------------------------------------- agreements

export interface AgreementInput {
  type: "RENTAL" | "OWNERSHIP" | "MANAGEMENT";
  unitId: string;
  partyId: string;
  reference: string | null;
  startDate: ISODate;
  endDate: ISODate | null;
  rentAmount: Cents | null;
  managementFeeAmount: Cents | null;
  /** Deposit agreed in a rental agreement (F52): an agreed term only — not billed, not money received. */
  depositAmount?: Cents | null;
  dueDay: number | null;
  graceDays: number | null;
  purchaseDate: ISODate | null;
  ownershipEvidence: string | null;
  lateFeeTerms: string | null;
  allocationTerms: string | null;
  notes: string | null;
}

export function validateAgreement(input: AgreementInput): string | null {
  if (input.endDate && input.endDate < input.startDate) return "End date cannot be before the start date.";
  if (input.depositAmount != null && input.type !== "RENTAL") return "A deposit is recorded on a rental agreement only.";
  if (input.depositAmount != null && input.depositAmount < 0) return "The deposit cannot be negative.";
  if (input.type === "RENTAL") {
    if (input.rentAmount == null) return "A rental agreement needs a monthly rent amount.";
    if (input.managementFeeAmount != null) return "A rental agreement cannot have a management fee.";
  }
  if (input.type === "OWNERSHIP") {
    if (input.rentAmount != null) return "Purchased-unit owners are not charged rent.";
    if (input.managementFeeAmount != null) return "Record the management fee on a separate management agreement.";
    if (!input.ownershipEvidence) return "An ownership record requires ownership evidence (e.g. sale agreement or title reference).";
  }
  if (input.type === "MANAGEMENT" && input.rentAmount != null) return "A management agreement does not charge rent to the owner.";
  return null;
}

/** Inserts an agreement and its audit event inside the caller's transaction (no permission check). */
async function insertAgreement(tx: Tx, actor: Actor, input: AgreementInput, buildingId: string) {
  // A share lock on the unit (2026-11-23): Retire Unit takes FOR UPDATE on the same row, so a retirement
  // and a new agreement for the unit never overlap — whichever comes second sees the other's result
  // (retired: refused here; the new agreement: retirement refused).
  await tx.$queryRaw`SELECT id FROM "Unit" WHERE id = ${input.unitId} FOR SHARE`;
  const unit = await tx.unit.findUnique({ where: { id: input.unitId }, select: { buildingId: true, isActive: true } });
  if (!unit || unit.buildingId !== buildingId) throw new BusinessError("Choose a unit of this property.");
  if (!unit.isActive) throw new BusinessError("This unit is retired and cannot receive new agreements.");
  const ag = await tx.agreement.create({
    data: {
      buildingId,
      unitId: input.unitId,
      partyId: input.partyId,
      type: input.type,
      status: input.endDate && input.endDate < todayISO() ? "ENDED" : "ACTIVE",
      reference: input.reference,
      startDate: toDbDate(input.startDate),
      endDate: input.endDate ? toDbDate(input.endDate) : null,
      rentAmount: input.rentAmount != null ? centsToDecimalString(input.rentAmount) : null,
      managementFeeAmount: input.managementFeeAmount != null ? centsToDecimalString(input.managementFeeAmount) : null,
      depositAmount: input.depositAmount != null ? centsToDecimalString(input.depositAmount) : null,
      dueDay: input.dueDay,
      graceDays: input.graceDays,
      purchaseDate: input.purchaseDate ? toDbDate(input.purchaseDate) : null,
      ownershipEvidence: input.ownershipEvidence,
      lateFeeTerms: input.lateFeeTerms,
      allocationTerms: input.allocationTerms,
      notes: input.notes,
      createdById: actor.id,
    },
    include: { unit: true, party: true },
  });
  await audit(tx, actor, {
    action: "agreement.create",
    entityType: "Agreement",
    entityId: ag.id,
    summary: `Created ${ag.type.toLowerCase()} agreement for unit ${ag.unit.unitNumber} with ${ag.party.displayName}`,
    after: { ...input },
  });
  return ag;
}

export async function createAgreement(actor: Actor, input: AgreementInput, { documentIds = [] }: { documentIds?: string[] } = {}) {
  requirePermission(actor, "agreements.manage");
  const problem = validateAgreement(input);
  if (problem) throw new BusinessError(problem);
  // The agreement belongs to its unit's property (multi-property), which the actor must be able to reach.
  const building = await unitProperty(actor, input.unitId);
  requireActiveProperty(building, "a new agreement");
  if (input.type === "MANAGEMENT") {
    const owner = await db.agreement.findFirst({
      where: {
        unitId: input.unitId, partyId: input.partyId, type: "OWNERSHIP", status: { not: "CANCELLED" },
        startDate: { lte: toDbDate(input.startDate) },
      },
    });
    if (!owner) throw new BusinessError("A management agreement must be with the unit's owner. Record the ownership first.");
  }
  try {
    return await db.$transaction(async (tx) => {
      await lockActiveParty(tx, input.partyId);
      const ag = await insertAgreement(tx, actor, input, building.id);
      await attachStaged(tx, actor, documentIds, "AGREEMENT", ag.id);
      return ag;
    });
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    throw new BusinessError(describeDbError(e) ?? "Could not create the agreement.");
  }
}

export async function getAgreement(actor: Actor, id: string) {
  requirePermission(actor, "agreements.view");
  const ag = await db.agreement.findUnique({
    where: { id },
    include: { unit: true, party: true, building: { select: { id: true, code: true, name: true, currency: true } }, charges: { orderBy: { effectiveFrom: "asc" } }, moveOuts: { orderBy: { createdAt: "desc" }, select: { id: true, status: true, createdAt: true, cancelledAt: true, cancelReason: true, cancelReasonOther: true } } },
  });
  if (!ag || !canAccessProperty(actor, ag.buildingId)) return null;
  const invoices = can(actor.role, "invoices.view")
    ? await db.invoice.findMany({ where: { agreementId: id }, orderBy: [{ periodStart: "desc" }, { createdAt: "desc" }] })
    : [];
  return { agreement: ag, invoices };
}

export async function listAgreements(actor: Actor, filter: { status?: string; type?: string; ending?: EndingFilter } = {}) {
  requirePermission(actor, "agreements.view");
  // Ending (2026-11-24): by end date in the building's calendar, whatever the stored status (a move-out
  // finalised with a later date is still ending), never a cancelled one; soonest first.
  const ending = filter.ending ? endingRange(filter.ending, todayISO()) : null;
  return db.agreement.findMany({
    where: {
      ...(ending ? { status: { not: "CANCELLED" as const }, endDate: { gte: toDbDate(ending.from), lte: toDbDate(ending.to) } } : filter.status ? { status: filter.status as "ACTIVE" } : {}),
      ...(filter.type ? { type: filter.type as "RENTAL" } : {}),
      ...propertyWhere(actor),
    },
    include: { unit: true, party: true, building: { select: { id: true, code: true, name: true } } },
    orderBy: ending ? [{ endDate: "asc" }, { startDate: "desc" }] : [{ status: "asc" }, { startDate: "desc" }],
  });
}

/** The three kinds of account the Add Account form registers (each maps to existing agreement types). */
export const ACCOUNT_TYPES = ["TENANT", "OWNER", "MANAGED"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Recurring charges that may be entered with a new account: never rent or management fees. */
export type InitialCharge = { category: "SERVICE_CHARGE" | "SHARED_CHARGE"; description: string; amount: Cents; effectiveFrom: ISODate; effectiveTo: ISODate | null };

export interface NewAccountInput {
  party: PartyInput;
  accountType: AccountType;
  unitId: string;
  /** TENANT: the rental agreement. */
  tenancy?: { startDate: ISODate; endDate: ISODate | null; rentAmount: Cents | null; depositAmount?: Cents | null; dueDay: number | null; graceDays: number | null; reference: string | null; lateFeeTerms: string | null; allocationTerms: string | null; notes: string | null };
  /** OWNER and MANAGED: the ownership record of the purchased unit (never rent). */
  ownership?: { startDate: ISODate; purchaseDate: ISODate | null; ownershipEvidence: string | null; reference: string | null; dueDay: number | null; notes: string | null };
  /** MANAGED: the management agreement with BAKAAL. A missing fee is allowed but flagged for review. */
  management?: { startDate: ISODate; endDate: ISODate | null; managementFeeAmount: Cents | null; dueDay: number | null; graceDays: number | null; reference: string | null; notes: string | null };
  /** Approved service/shared charges, added to the tenancy (TENANT), ownership (OWNER) or management (MANAGED) agreement. */
  charges?: InitialCharge[];
  /** Staged uploads: account documents, the main agreement's documents (rental/ownership), management agreement documents. */
  documents: { account: string[]; agreement: string[]; management: string[] };
  /**
   * Issue this month's invoice(s) for the new account in the same transaction (F65), by the same
   * rules as monthly billing; only for roles that may issue billing (otherwise ignored).
   */
  billNow?: boolean;
}

const blankTerms = { rentAmount: null, managementFeeAmount: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, graceDays: null, endDate: null } as const;

/** The agreements an account type creates, built only from the terms entered (nothing invented). */
function agreementsFor(input: NewAccountInput): { main: AgreementInput; management: AgreementInput | null } {
  const base = { unitId: input.unitId, partyId: "" };
  if (input.accountType === "TENANT") {
    if (!input.tenancy) throw new BusinessError("Enter the rental agreement details.");
    const t = input.tenancy;
    return { main: { ...blankTerms, ...base, type: "RENTAL", ...t }, management: null };
  }
  if (!input.ownership) throw new BusinessError("Enter the ownership record of the purchased unit.");
  const o = input.ownership;
  const main: AgreementInput = { ...blankTerms, ...base, type: "OWNERSHIP", startDate: o.startDate, purchaseDate: o.purchaseDate, ownershipEvidence: o.ownershipEvidence, reference: o.reference, dueDay: o.dueDay, notes: o.notes };
  if (input.accountType === "OWNER") return { main, management: null };
  if (!input.management) throw new BusinessError("Enter the management agreement with BAKAAL.");
  const m = input.management;
  if (m.startDate < o.startDate) throw new BusinessError("The management agreement cannot start before the owner's ownership starts.");
  return { main, management: { ...blankTerms, ...base, type: "MANAGEMENT", ...m } };
}

function checkCharges(charges: InitialCharge[], on: AgreementInput) {
  for (const c of charges) {
    if (c.category !== "SERVICE_CHARGE" && c.category !== "SHARED_CHARGE") throw new BusinessError("Only service or shared charges can be added here. Rent and management fees are set on their agreements.");
    if (!c.description.trim()) throw new BusinessError("Describe each recurring charge (e.g. the approved service charge).");
    if (!(c.amount > 0)) throw new BusinessError("Each recurring charge needs a positive amount.");
    if (c.effectiveTo && c.effectiveTo < c.effectiveFrom) throw new BusinessError("A charge's end date cannot be before its start date.");
    if (c.effectiveFrom < on.startDate) throw new BusinessError("A charge cannot start before its agreement starts.");
    if (on.endDate && c.effectiveFrom > on.endDate) throw new BusinessError("A charge cannot start after its agreement ends.");
  }
}

/** Terms the account still needs before billing can run normally (shown for review, never filled in). */
export function missingTermsFor(input: NewAccountInput): string[] {
  const flags: string[] = [];
  if (input.accountType === "MANAGED" && input.management && input.management.managementFeeAmount == null) {
    flags.push("No monthly management fee is recorded; no management fee will be billed until the agreed fee is confirmed.");
  }
  return flags;
}

/**
 * Registers an account of one of the three types, with its agreements, approved charges and
 * documents, in ONE transaction: if any part fails (duplicate details, unit already let or
 * owned, invalid terms, missing upload) nothing is saved.
 * - TENANT: a rental agreement (rent, plus any approved service/shared charges).
 * - OWNER: an ownership record only (no rent); optional approved service/shared charges.
 * - MANAGED: an ownership record and a management agreement (management fee as agreed);
 *   approved service/shared charges go on the management agreement.
 */
export async function createAccount(actor: Actor, input: NewAccountInput) {
  checkNewAccount(actor, input);
  // A new account is registered with an agreement on a unit: it belongs to that unit's property.
  const building = await unitProperty(actor, input.unitId);
  requireActiveProperty(building, "a new agreement");
  try {
    return await db.$transaction((tx) => insertAccount(tx, actor, building.id, input));
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    throw new BusinessError(describeDbError(e) ?? "Could not create the account.");
  }
}

/** The permission and term checks done before an account is saved (nothing is read or written). */
function checkNewAccount(actor: Actor, input: NewAccountInput) {
  requirePermission(actor, "accounts.manage");
  requirePermission(actor, "agreements.manage");
  if (!ACCOUNT_TYPES.includes(input.accountType)) throw new BusinessError("Choose an account type.");
  const { main, management } = agreementsFor(input);
  for (const ag of [main, management]) {
    const problem = ag && validateAgreement(ag);
    if (problem) throw new BusinessError(problem);
  }
  checkCharges(input.charges ?? [], management ?? main);
}

/** Saves a checked account with its agreements, charges, documents and optional first invoice, inside the caller's transaction. */
async function insertAccount(tx: Tx, actor: Actor, buildingId: string, input: NewAccountInput) {
  const building = { id: buildingId };
  const { main, management } = agreementsFor(input);
  const charges = input.charges ?? [];
  await lockAccountContacts(tx);
  const matches = await findDuplicates(tx, input.party);
  if (matches.length) throw new DuplicateAccountError(matches);
  const party = await tx.party.create({ data: { ...input.party, originBuildingId: buildingId } });
  await audit(tx, actor, { action: "account.create", entityType: "Party", entityId: party.id, summary: `Created account ${party.displayName} (${ACCOUNT_TYPE_LABELS[input.accountType]})`, after: { ...maskParty(party), accountType: input.accountType }, propertyId: buildingId });
  const mainAg = await insertAgreement(tx, actor, { ...main, partyId: party.id }, building.id);
  const managementAg = management ? await insertAgreement(tx, actor, { ...management, partyId: party.id }, building.id) : null;
  const chargedAg = managementAg ?? mainAg;
  for (const c of charges) await insertCharge(tx, actor, chargedAg, c);
  await attachStaged(tx, actor, input.documents.account, "PARTY", party.id);
  await attachStaged(tx, actor, input.documents.agreement, "AGREEMENT", mainAg.id);
  if (input.documents.management.length && !managementAg) throw new BusinessError("Management agreement documents need a management agreement.");
  if (managementAg) await attachStaged(tx, actor, input.documents.management, "AGREEMENT", managementAg.id);
  // The first invoice: this month, this account, every charge type. A part month, a missing due date or fee is
  // held for review exactly as in a billing run; if issuing fails, the account is not created either.
  const firstBilling = input.billNow && can(actor.role, "billing.issue") ? await billMonth(tx, actor, building.id, monthStart(todayISO()), { categories: [], partyIds: [party.id] }, "REGISTRATION") : null;
  return { party, agreement: mainAg, management: managementAg, flags: missingTermsFor(input), firstBilling };
}

/** Thrown inside a check-only registration so its transaction is rolled back after every step succeeded. */
class CheckOnly extends Error {}

/**
 * Register Unit & Account (2026-11-20): a new unit, and optionally its account with the agreement(s)
 * of the account type, in ONE transaction, using the same steps as Add unit and Add New Account (same
 * checks, audit entries and first-invoice rule). If any part fails nothing is saved: no unit without
 * its account. With `checkOnly` the whole registration is carried out and then rolled back, so the
 * review step reports exactly what saving would report (duplicate unit or account, agreement terms)
 * without creating anything. Without an account the unit is simply registered (vacant).
 */
export async function registerUnit(actor: Actor, unit: UnitInput, account: Omit<NewAccountInput, "unitId"> | null, { checkOnly = false }: { checkOnly?: boolean } = {}) {
  requirePermission(actor, "units.manage");
  const typeProblem = unitTypeProblem(unit.unitType, null, await unitTypeOptions());
  if (typeProblem) throw new BusinessError(typeProblem);
  // The unit's id is not known yet: the account's checks do not depend on it.
  if (account) checkNewAccount(actor, { ...account, unitId: "" });
  const building = await getBuilding(actor);
  if (building.status === "ARCHIVED" || (account && building.status !== "ACTIVE")) throw new BusinessError(`${building.code ?? building.name} is ${building.status.toLowerCase()}: ${account ? "a new agreement" : "a new unit"} is not allowed.`);
  try {
    return await db.$transaction(async (tx) => {
      const created = await insertUnit(tx, actor, building.id, unit);
      const result = account ? await insertAccount(tx, actor, building.id, { ...account, unitId: created.id }) : null;
      if (checkOnly) throw new CheckOnly();
      return { unit: created, account: result, checked: false as const };
    });
  } catch (e) {
    if (e instanceof CheckOnly) return { unit: null, account: null, checked: true as const, flags: account ? missingTermsFor({ ...account, unitId: "" }) : [] };
    if (e instanceof BusinessError) throw e;
    throw new BusinessError(describeDbError(e) === "A record with these details already exists." ? unitNumberTaken(unit) : (describeDbError(e) ?? "Could not register the unit."));
  }
}

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  TENANT: "Rent-paying tenant",
  OWNER: "Purchased unit owner",
  MANAGED: "Purchased unit managed by BAKAAL",
};

/** Account types from the agreements in force (an account can be, e.g., an owner who also rents). */
export function accountTypesOf(agreementTypes: Iterable<"RENTAL" | "OWNERSHIP" | "MANAGEMENT">): AccountType[] {
  const t = new Set(agreementTypes);
  const out: AccountType[] = [];
  if (t.has("RENTAL")) out.push("TENANT");
  if (t.has("MANAGEMENT")) out.push("MANAGED");
  else if (t.has("OWNERSHIP")) out.push("OWNER");
  return out;
}

async function insertCharge(tx: DbOrTx, actor: Actor, ag: { id: string; unit: { unitNumber: string } }, input: Omit<InitialCharge, "category"> & { category: "SERVICE_CHARGE" | "SHARED_CHARGE" | "OTHER" }) {
  // The same charge twice on one agreement for overlapping months would bill it twice (a repeated row,
  // a resubmitted form): refuse it. The agreement row lock makes simultaneous additions wait for each other.
  await tx.$queryRaw`SELECT id FROM "Agreement" WHERE id = ${ag.id} FOR UPDATE`;
  const description = input.description.trim();
  const same = await tx.agreementCharge.findFirst({
    where: {
      agreementId: ag.id,
      category: input.category,
      description: { equals: description, mode: "insensitive" },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDbDate(input.effectiveFrom) } }],
      ...(input.effectiveTo ? { effectiveFrom: { lte: toDbDate(input.effectiveTo) } } : {}),
    },
  });
  if (same) {
    throw new BusinessError(`"${description}" is already charged on this agreement for some of these months. End the existing charge first, or give the new charge its own description.`);
  }
  const charge = await tx.agreementCharge.create({
    data: {
      agreementId: ag.id,
      category: input.category,
      description: input.description.trim(),
      amount: centsToDecimalString(input.amount),
      effectiveFrom: toDbDate(input.effectiveFrom),
      effectiveTo: input.effectiveTo ? toDbDate(input.effectiveTo) : null,
    },
  });
  await audit(tx, actor, {
    action: "agreement.charge_add",
    entityType: "Agreement",
    entityId: ag.id,
    summary: `Added recurring charge "${input.description.trim()}" to agreement for unit ${ag.unit.unitNumber}`,
    after: { ...input, amount: centsToDecimalString(input.amount) },
  });
  return charge;
}

export async function addAgreementCharge(
  actor: Actor,
  agreementId: string,
  input: { category: "SERVICE_CHARGE" | "SHARED_CHARGE" | "OTHER"; description: string; amount: Cents; effectiveFrom: ISODate; effectiveTo: ISODate | null },
) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "agreement", agreementId);
  if (input.effectiveTo && input.effectiveTo < input.effectiveFrom) throw new BusinessError("The charge end date cannot be before its start date.");
  return db.$transaction(async (tx) => {
    const ag = await tx.agreement.findUniqueOrThrow({ where: { id: agreementId }, include: { unit: true } });
    if (ag.status !== "ACTIVE") throw new BusinessError(`Charges cannot be added to an ${ag.status === "ENDED" ? "ended" : "cancelled"} agreement.`);
    if (ag.endDate && input.effectiveFrom > fromDbDate(ag.endDate)) throw new BusinessError("A charge cannot start after the agreement ends.");
    if (input.effectiveFrom < fromDbDate(ag.startDate)) throw new BusinessError("A charge cannot start before the agreement starts.");
    return insertCharge(tx, actor, ag, input);
  });
}

/** Ends a recurring charge (no deletion, so issued invoices keep their history). */
export async function endAgreementCharge(actor: Actor, chargeId: string, effectiveTo: ISODate) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "agreementCharge", chargeId);
  return db.$transaction(async (tx) => {
    const before = await tx.agreementCharge.findUniqueOrThrow({ where: { id: chargeId } });
    if (effectiveTo < fromDbDate(before.effectiveFrom)) throw new BusinessError("End date cannot be before the charge started.");
    // Like ending an agreement: the record must not end before a month already invoiced with it.
    const lastBilled = await tx.invoice.findFirst({ where: { status: "ISSUED", lines: { some: { sourceType: "AGREEMENT_CHARGE", sourceId: chargeId } } }, orderBy: { periodEnd: "desc" } });
    if (lastBilled?.periodEnd && fromDbDate(lastBilled.periodEnd) > effectiveTo) {
      throw new BusinessError(`This charge has already been billed to ${fromDbDate(lastBilled.periodEnd)}. Choose an end date on or after that, or correct the later invoice with a credit note first.`);
    }
    const after = await tx.agreementCharge.update({ where: { id: chargeId }, data: { effectiveTo: toDbDate(effectiveTo) } });
    await audit(tx, actor, { action: "agreement.charge_end", entityType: "Agreement", entityId: before.agreementId, summary: `Ended recurring charge "${before.description}" on ${effectiveTo}`, before, after });
    return after;
  });
}

/**
 * A management agreement rests on the owner's ownership record for the same unit: the ownership
 * may not be cancelled (endDate null) or end before a management agreement that continues after it.
 */
async function requireNoManagementBeyond(tx: DbOrTx, ownership: { unitId: string; partyId: string }, endDate: ISODate | null) {
  const management = await tx.agreement.findFirst({
    where: {
      type: "MANAGEMENT",
      unitId: ownership.unitId,
      partyId: ownership.partyId,
      status: { not: "CANCELLED" },
      ...(endDate ? { OR: [{ endDate: null }, { endDate: { gt: toDbDate(endDate) } }] } : {}),
    },
  });
  if (management) {
    throw new BusinessError(
      endDate
        ? "BAKAAL's management agreement for this unit continues after this date. End the management agreement first (on or before this date), then the ownership record."
        : "This ownership record backs BAKAAL's management agreement for the unit. Cancel or end the management agreement first.",
    );
  }
}

/**
 * Ends an agreement (proposed Rule 8): recurring billing stops after the end date;
 * all invoices and debts are kept. Any final charges need a reviewed manual invoice.
 * A RENTAL agreement is not ended here: a tenant's rental agreement ends only when its move-out is
 * finalised (2026-11-23; also refused by the database). Ownership and management agreements end here.
 */
export async function endAgreement(actor: Actor, id: string, endDate: ISODate, reason: string) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "agreement", id);
  try {
    return await db.$transaction((tx) => endAgreementIn(tx, actor, id, endDate, reason));
  } catch (e) {
    if (e instanceof BusinessError) throw e;
    throw new BusinessError(describeDbError(e) ?? "Could not end the agreement.");
  }
}

/**
 * Ends an agreement inside the caller's transaction, with every rule of End agreement: only an active
 * agreement; not before it started; an ownership record not before its management agreement; not before a
 * month already billed (billedThroughProblem). A rental agreement only through its own move-out in progress
 * (`viaMoveOut`, given by finalizeMoveOut, which holds that move-out's lock). Nothing else changes.
 */
export async function endAgreementIn(tx: Tx, actor: Actor, id: string, endDate: ISODate, reason: string, viaMoveOut?: { moveOutId: string }) {
  await tx.$queryRaw`SELECT id FROM "Agreement" WHERE id = ${id} FOR UPDATE`;
  const before = await tx.agreement.findUniqueOrThrow({ where: { id }, include: { unit: true, party: true } });
  if (before.type === "RENTAL") {
    const m = viaMoveOut ? await tx.moveOut.findUnique({ where: { id: viaMoveOut.moveOutId }, select: { agreementId: true, status: true } }) : null;
    if (!m || m.agreementId !== id || m.status !== "IN_PROGRESS") {
      throw new BusinessError("A tenant's rental agreement is ended by finalising the tenant's move-out. Open the agreement and choose Initiate Move-Out (or continue the one in progress).");
    }
  }
  if (before.status !== "ACTIVE") throw new BusinessError("Only an active agreement can be ended.");
  if (endDate < fromDbDate(before.startDate)) throw new BusinessError("The end date cannot be before the agreement started.");
  if (before.type === "OWNERSHIP") await requireNoManagementBeyond(tx, before, endDate);
  const billed = await billedThroughProblem(tx, id, endDate);
  if (billed) throw new BusinessError(billed);
  const ag = await tx.agreement.update({ where: { id }, data: { endDate: toDbDate(endDate), status: "ENDED", endReason: reason } });
  await audit(tx, actor, {
    action: "agreement.end",
    entityType: "Agreement",
    entityId: id,
    summary: `Ended ${before.type.toLowerCase()} agreement for unit ${before.unit.unitNumber} (${before.party.displayName}) on ${endDate}`,
    before: { status: before.status, endDate: optionalFromDbDate(before.endDate) },
    after: { status: ag.status, endDate },
    reason,
  });
  return ag;
}

/**
 * Billing issue I-2 (fixed 2026-11-23; rule approved: "full credit only"). An agreement cannot end before
 * the end of a month it has already been billed for, unless that month's billing has been fully reversed by
 * credit notes. A month counts as billed when it has a BilledCharge (monthly runs, bulk billing and manual
 * Rent with its billing month all record one) or an issued monthly invoice whose period reaches past the
 * end date. It stops blocking only when the credit notes on its invoice add up to the invoice's whole total;
 * a partial credit does not shorten the billed period (no proration rule exists), payments never count, and a
 * credit note on another invoice does not count. Nothing is changed here; null = no problem.
 */
export async function billedThroughProblem(tx: DbOrTx, agreementId: string, endDate: ISODate): Promise<string | null> {
  const [charges, recurring] = await Promise.all([
    tx.billedCharge.findMany({ where: { agreementId, periodStart: { gt: toDbDate(monthStart(endDate)) } }, select: { periodStart: true, invoiceId: true } }),
    tx.invoice.findMany({ where: { agreementId, kind: "RECURRING", status: "ISSUED", periodEnd: { gt: toDbDate(endDate) } }, select: { id: true, periodStart: true, periodEnd: true } }),
  ]);
  // The month containing the end date counts too when it was billed: its billing runs to the month's end.
  const sameMonth = endDate < monthEnd(endDate) ? await tx.billedCharge.findMany({ where: { agreementId, periodStart: toDbDate(monthStart(endDate)) }, select: { periodStart: true, invoiceId: true } }) : [];
  const through = new Map<string, ISODate>(); // invoice id -> last day billed by it
  const later = (a: ISODate | undefined, b: ISODate) => (a && a > b ? a : b);
  for (const c of [...charges, ...sameMonth]) through.set(c.invoiceId, later(through.get(c.invoiceId), monthEnd(fromDbDate(c.periodStart))));
  for (const i of recurring) through.set(i.id, later(through.get(i.id), fromDbDate(i.periodEnd!)));
  if (through.size === 0) return null;
  const invoices = await tx.invoice.findMany({ where: { id: { in: [...through.keys()] } }, select: { id: true, number: true, total: true, creditNotes: { select: { amount: true } } } });
  const open = invoices
    .filter((i) => sumCents(i.creditNotes.map((c) => cents(c.amount)!)) < cents(i.total)!)
    .map((i) => ({ number: i.number ?? "a draft invoice", through: through.get(i.id)! }))
    .sort((a, b) => (a.through < b.through ? 1 : -1));
  if (open.length === 0) return null;
  const last = open[0].through;
  const names = [...new Set(open.map((o) => o.number))].join(", ");
  return `This agreement has already been billed to ${last} (invoice ${names}). Choose an end date on or after ${last}, or first fully credit the invoice${open.length > 1 ? "s" : ""} for the months after the end date; a partial credit does not shorten the billed period.`;
}

/** Cancels an agreement entered in error. Only allowed before anything was invoiced. */
export async function cancelAgreement(actor: Actor, id: string, reason: string) {
  requirePermission(actor, "agreements.manage");
  await requireRecordAccess(actor, "agreement", id);
  return db.$transaction(async (tx) => {
    // Locked like Initiate Move-Out, so a move-out cannot be started while the agreement is being cancelled.
    await tx.$queryRaw`SELECT id FROM "Agreement" WHERE id = ${id} FOR UPDATE`;
    const before = await tx.agreement.findUniqueOrThrow({ where: { id }, include: { unit: true } });
    if (before.status === "CANCELLED") throw new BusinessError("This agreement is already cancelled.");
    const moving = await tx.moveOut.count({ where: { agreementId: id, status: "IN_PROGRESS" } });
    if (moving > 0) throw new BusinessError("A tenant move-out is in progress on this agreement. Cancel the move-out first, then cancel the agreement.");
    const invoiced = await tx.invoice.count({ where: { agreementId: id } });
    if (invoiced > 0) throw new BusinessError("This agreement has invoices, so it cannot be cancelled. End it instead.");
    if (before.type === "OWNERSHIP") await requireNoManagementBeyond(tx, before, null);
    const ag = await tx.agreement.update({ where: { id }, data: { status: "CANCELLED", endReason: reason } });
    await audit(tx, actor, { action: "agreement.cancel", entityType: "Agreement", entityId: id, summary: `Cancelled agreement for unit ${before.unit.unitNumber} (entered in error)`, before: { status: before.status }, after: { status: "CANCELLED" }, reason });
    return ag;
  });
}

// ---------------------------------------------------------------- account lookup for forms

const BILLING_ORDER = { MANAGEMENT: 0, RENTAL: 1, OWNERSHIP: 2 } as const;

/**
 * An account's units with what its agreements say on a date: the agreement billing uses, the agreed
 * rent (rental agreements only), the agreed management fee (shown apart from rent) and the approved
 * charges in force. Read-only; forms use it to fill in the unit and show the terms, never to save them.
 * Amounts are shown only to roles that may see invoices.
 */
export async function accountContext(actor: Actor, partyId: string, on: ISODate): Promise<AccountContext | null> {
  requirePermission(actor, "accounts.view");
  if (!(await accountVisible(actor, partyId))) return null;
  requirePermission(actor, "agreements.view");
  const party = await db.party.findUnique({
    where: { id: partyId },
    include: { agreements: { where: { status: { not: "CANCELLED" }, ...propertyWhere(actor) }, include: { unit: true, charges: true }, orderBy: { startDate: "desc" } } },
  });
  if (!party) return null;
  const amountsShown = can(actor.role, "invoices.view");
  const byUnit = new Map<string, typeof party.agreements>();
  for (const a of party.agreements) byUnit.set(a.unitId, [...(byUnit.get(a.unitId) ?? []), a]);
  const units: ContextUnit[] = [...byUnit.values()].map((ags) => {
    const shaped = ags.map((a): ContextAgreement & { source: (typeof ags)[number] } => {
      const startDate = fromDbDate(a.startDate);
      const endDate = optionalFromDbDate(a.endDate);
      return { id: a.id, type: a.type, status: a.status as "ACTIVE" | "ENDED", reference: a.reference, startDate, endDate, inForce: startDate <= on && (endDate == null || endDate >= on), source: a };
    });
    const live = shaped.filter((a) => a.inForce).sort((x, y) => BILLING_ORDER[x.type] - BILLING_ORDER[y.type]);
    const main = live[0] ?? shaped[0]; // newest first when none is in force
    const rental = live.find((a) => a.type === "RENTAL");
    const management = live.find((a) => a.type === "MANAGEMENT");
    const strip = ({ source: _source, ...a }: (typeof shaped)[number]): ContextAgreement => a;
    return {
      unitId: ags[0].unitId,
      unitNumber: ags[0].unit.unitNumber,
      inForce: live.length > 0,
      agreement: main ? strip(main) : null,
      rent: amountsShown && rental && rental.source.rentAmount != null ? { amount: cents(rental.source.rentAmount)!, agreementId: rental.id } : null,
      deposit: amountsShown && rental ? cents(rental.source.depositAmount) : null,
      managementFee: amountsShown && management ? { amount: cents(management.source.managementFeeAmount), agreementId: management.id } : null,
      charges: amountsShown
        ? live.flatMap((a) =>
            a.source.charges
              .filter((c) => fromDbDate(c.effectiveFrom) <= on && (c.effectiveTo == null || fromDbDate(c.effectiveTo) >= on))
              .map((c) => ({ description: c.description, category: c.category, amount: cents(c.amount)! })),
          )
        : [],
      agreements: shaped.map(strip),
    };
  });
  units.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
  return { party: { id: party.id, name: party.displayName, archived: party.archivedAt != null }, on, amountsShown, units };
}
