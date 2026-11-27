// Property management (multi-property, 2026-11-25): the property register, lifecycle, blocks, staff
// access and the portfolio figures. The Building model is the property; its name is kept so every
// existing relation is unchanged. See Docs/MULTI_PROPERTY_ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md §5.
import { db, type DbOrTx } from "@/server/db";
import { cents } from "@/server/services/common";
import { sumCents } from "@/lib/money";
import { audit } from "@/server/audit";
import { BusinessError, requirePermission, type Actor } from "@/server/auth/actor";
import { accessibleIds, accessibleProperties, accessibleProperty, hasOrganizationAccess, requirePropertyAccess, requireWorkingProperty } from "@/server/properties/access";
import { capacityProblem } from "@/lib/capacity";
import { toDbDate, todayISO } from "@/lib/dates";

export const PROPERTY_TYPES = ["RESIDENTIAL", "COMMERCIAL", "MIXED_USE"] as const;
export type PropertyTypeName = (typeof PROPERTY_TYPES)[number];
export const PROPERTY_TYPE_LABELS: Record<PropertyTypeName, string> = { RESIDENTIAL: "Residential", COMMERCIAL: "Commercial", MIXED_USE: "Mixed use" };
export const PROPERTY_STATUS_LABELS = { ACTIVE: "Active", INACTIVE: "Inactive", ARCHIVED: "Archived" } as const;

/**
 * Currencies a property may use. Decision D4 (other currencies) is pending, and amounts across the
 * application are still displayed in the organization currency, so only KES is offered: a property in
 * another currency would be shown with the wrong symbol. The data model already stores a currency per
 * property, and portfolio figures are grouped by currency, so adding one later is a configuration step
 * after the display pass (see the final implementation report).
 */
export const SUPPORTED_CURRENCIES = ["KES"] as const;
/**
 * Time zones a property may use: those with the same calendar as Africa/Nairobi (UTC+3, no daylight
 * saving), so "today", due dates and billing months are identical. Other offsets need the time-zone pass.
 */
export const SUPPORTED_TIME_ZONES = ["Africa/Nairobi", "Africa/Mogadishu", "Africa/Addis_Ababa", "Africa/Dar_es_Salaam", "Africa/Kampala", "Africa/Djibouti", "Africa/Asmara"] as const;

const CODE = /^[A-Z0-9][A-Z0-9-]{1,11}$/;

export interface PropertyInput {
  name: string;
  code: string | null;
  type: PropertyTypeName;
  address: string | null;
  city: string | null;
  country: string | null;
  description: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  managerUserId: string | null;
  currency: string;
  timezone: string;
  totalUnits: number | null;
}

function requireOrganizationAdmin(actor: Actor) {
  requirePermission(actor, "settings.manage");
  // Creating, archiving and restoring properties is for organization-wide administrators (decision D12).
  if (!hasOrganizationAccess(actor)) throw new BusinessError("Only staff with access to every property can manage the property register.");
}

function checkInput(input: PropertyInput) {
  if (!input.name.trim()) throw new BusinessError("Enter the property name.");
  if (input.code != null && !CODE.test(input.code)) throw new BusinessError("The property code uses capital letters, digits and dashes (2 to 12 characters), e.g. EST-02.");
  if (!PROPERTY_TYPES.includes(input.type)) throw new BusinessError("Choose the property type.");
  if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(input.currency)) throw new BusinessError("Only KES is available until another currency is approved and supported (decision D4).");
  if (!(SUPPORTED_TIME_ZONES as readonly string[]).includes(input.timezone)) throw new BusinessError("Choose a supported time zone (East Africa Time, UTC+3).");
  const capacity = capacityProblem(input.totalUnits);
  if (capacity) throw new BusinessError(capacity);
}

/** Every property the actor may reach, with its unit, occupancy and open-work counts. */
export async function listProperties(actor: Actor, { includeArchived = true }: { includeArchived?: boolean } = {}) {
  requirePermission(actor, "dashboard.view");
  const props = await accessibleProperties(actor, { includeArchived });
  if (props.length === 0) return [];
  const ids = props.map((p) => p.id);
  const [units, retired, blocks, openWork] = await Promise.all([
    db.unit.groupBy({ by: ["buildingId"], where: { buildingId: { in: ids }, isActive: true }, _count: { _all: true } }),
    db.unit.groupBy({ by: ["buildingId"], where: { buildingId: { in: ids }, isActive: false }, _count: { _all: true } }),
    db.block.groupBy({ by: ["buildingId"], where: { buildingId: { in: ids }, isActive: true }, _count: { _all: true } }),
    db.workOrder.groupBy({ by: ["buildingId"], where: { buildingId: { in: ids }, status: { in: ["OPEN", "ASSIGNED", "IN_PROGRESS"] } }, _count: { _all: true } }),
  ]);
  const count = (rows: { buildingId: string; _count: { _all: number } }[], id: string) => rows.find((r) => r.buildingId === id)?._count._all ?? 0;
  const full = await db.building.findMany({ where: { id: { in: ids } }, select: { id: true, address: true, totalUnits: true, managerUserId: true, createdAt: true } });
  return props.map((p) => {
    const f = full.find((x) => x.id === p.id)!;
    return { ...p, address: f.address, totalUnits: f.totalUnits, managerUserId: f.managerUserId, createdAt: f.createdAt, units: count(units, p.id), retiredUnits: count(retired, p.id), blocks: count(blocks, p.id), openWorkOrders: count(openWork, p.id) };
  });
}

export async function getProperty(actor: Actor, id: string) {
  requirePermission(actor, "dashboard.view");
  if (!(accessibleIds(actor) === "ALL" || (accessibleIds(actor) as string[]).includes(id))) return null;
  const p = await db.building.findUnique({ where: { id }, include: { blocks: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: { _count: { select: { units: true } } } } } });
  if (!p) return null;
  const [moneyRecords, staffWithAccess] = await Promise.all([
    moneyRecordCount(id),
    db.user.findMany({ where: { isActive: true, OR: [{ allProperties: true }, { propertyAccess: { some: { buildingId: id } } }] }, select: { id: true, name: true, email: true, role: true, allProperties: true }, orderBy: { name: "asc" } }),
  ]);
  return { property: p, currencyLocked: moneyRecords > 0, staffWithAccess };
}

async function moneyRecordCount(id: string) {
  const [i, p, e] = await Promise.all([db.invoice.count({ where: { buildingId: id } }), db.payment.count({ where: { buildingId: id } }), db.expense.count({ where: { buildingId: id } })]);
  return i + p + e;
}

/**
 * Registers a new property (organization administrators). It starts INACTIVE: units, blocks, accounts and
 * staff access can be prepared, but no agreement or billing run is possible until it is activated.
 * The creating administrator already reaches it (organization-wide access); nobody else is granted it
 * automatically (decision D7).
 */
export async function createProperty(actor: Actor, input: PropertyInput) {
  requireOrganizationAdmin(actor);
  checkInput(input);
  if (!input.code) throw new BusinessError("Enter a property code, e.g. EST-02.");
  return db.$transaction(async (tx) => {
    // One registration at a time, so two simultaneous submissions cannot both pass the checks below.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bakaal.property.register'))`;
    if (await tx.building.findUnique({ where: { code: input.code! } })) throw new BusinessError(`The code ${input.code} is already used by another property.`);
    await refuseDuplicateProperty(tx, input);
    const b = await tx.building.create({ data: { ...input, name: input.name.trim(), status: "INACTIVE", statusReason: "New property: being set up", statusChangedAt: new Date() } });
    await audit(tx, actor, { action: "property.create", entityType: "Building", entityId: b.id, summary: `Registered property ${b.code} ${b.name} (inactive until activated)`, after: b, propertyId: b.id });
    return b;
  });
}

/** Text compared for duplicates: case, spacing and punctuation ignored ("Sunrise  Residency." = "sunrise residency"). */
export function normalizedText(s: string | null | undefined): string {
  return (s ?? "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * Refuses registering the same property twice: the same name at the same address and city (each compared
 * ignoring case, spacing and punctuation). Similar names elsewhere stay allowed (two "Sunrise Residency"
 * in different cities are different properties); the code is unique in any case.
 */
async function refuseDuplicateProperty(tx: DbOrTx, input: Pick<PropertyInput, "name" | "address" | "city">, excludeId?: string) {
  const name = normalizedText(input.name);
  const all = await tx.building.findMany({ where: excludeId ? { id: { not: excludeId } } : {}, select: { code: true, name: true, address: true, city: true } });
  const twin = all.find((b) => normalizedText(b.name) === name && normalizedText(b.address) === normalizedText(input.address) && normalizedText(b.city) === normalizedText(input.city));
  if (twin) throw new BusinessError(`This property is already registered as ${twin.code ? `${twin.code} · ` : ""}${twin.name} (same name, address and city). Open it from Properties instead of registering it again.`);
}

/** Edits a property's details. The code cannot change once set; the currency cannot change once money is recorded. */
export async function updateProperty(actor: Actor, id: string, input: PropertyInput) {
  requirePermission(actor, "settings.manage");
  await requireWorkingProperty(actor, id); // administration happens in the property's own selected context
  checkInput(input);
  const before = await db.building.findUniqueOrThrow({ where: { id } });
  if (before.code && input.code !== before.code) throw new BusinessError("A property code cannot change once it is set.");
  if (input.code && input.code !== before.code && (await db.building.findUnique({ where: { code: input.code } }))) throw new BusinessError(`The code ${input.code} is already used by another property.`);
  if (input.currency !== before.currency && (await moneyRecordCount(id)) > 0) throw new BusinessError("The currency cannot change once invoices, payments or expenses are recorded for the property.");
  if (before.status === "ARCHIVED") throw new BusinessError("An archived property is read-only. Restore it first.");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bakaal.property.register'))`;
    await refuseDuplicateProperty(tx, input, id);
    const after = await tx.building.update({ where: { id }, data: { ...input, name: input.name.trim() } });
    await audit(tx, actor, { action: "property.update", entityType: "Building", entityId: id, summary: `Updated property ${after.code ?? after.name}`, before, after, propertyId: id });
    return after;
  });
}

/** What prevents archiving: agreements in force or starting later, open move-outs or work orders, unallocated money, drafts. */
export async function archiveChecks(id: string) {
  const today = toDbDate(todayISO());
  const [agreements, moveOuts, workOrders, drafts, payments] = await Promise.all([
    db.agreement.count({ where: { buildingId: id, status: { not: "CANCELLED" }, OR: [{ endDate: null }, { endDate: { gte: today } }] } }),
    db.moveOut.count({ where: { status: "IN_PROGRESS", agreement: { buildingId: id } } }),
    db.workOrder.count({ where: { buildingId: id, status: { in: ["OPEN", "ASSIGNED", "IN_PROGRESS"] } } }),
    db.invoice.count({ where: { buildingId: id, status: "DRAFT" } }),
    db.payment.findMany({ where: { buildingId: id, status: { in: ["PENDING", "VERIFIED"] } }, select: { status: true, amount: true, allocations: { where: { reversedAt: null }, select: { amount: true } } } }),
  ]);
  const pending = payments.filter((p) => p.status === "PENDING").length;
  // Whole cents (never floating-point sums of decimal amounts), as everywhere else in the money code.
  const unallocated = payments.filter((p) => p.status === "VERIFIED" && cents(p.amount)! > sumCents(p.allocations.map((a) => cents(a.amount)!))).length;
  return [
    { label: "No agreement in force or starting later", count: agreements },
    { label: "No move-out in progress", count: moveOuts },
    { label: "No open work order", count: workOrders },
    { label: "No draft invoice", count: drafts },
    { label: "No payment awaiting verification", count: pending },
    { label: "No verified payment with unallocated money", count: unallocated },
  ];
}

/**
 * Changes the lifecycle: ACTIVE ⇄ INACTIVE; INACTIVE → ARCHIVED (after the checks); ARCHIVED → INACTIVE
 * (restore). A reason is required and audited. Nothing is ever deleted; archiving keeps every record.
 */
export async function setPropertyStatus(actor: Actor, id: string, status: "ACTIVE" | "INACTIVE" | "ARCHIVED", reason: string) {
  requireOrganizationAdmin(actor);
  const why = reason.trim();
  if (why.length < 3) throw new BusinessError("Give the reason for the change.");
  await requireWorkingProperty(actor, id); // select the property first (never from "All properties" or another property)
  const p = await accessibleProperty(actor, id);
  if (p.status === status) throw new BusinessError(`The property is already ${status.toLowerCase()}.`);
  const allowed: Record<string, string[]> = { ACTIVE: ["INACTIVE"], INACTIVE: ["ACTIVE", "ARCHIVED"], ARCHIVED: ["INACTIVE"] };
  if (!allowed[p.status].includes(status)) throw new BusinessError(status === "ARCHIVED" ? "Deactivate the property before archiving it." : "Restore an archived property to inactive first.");
  if (status === "ACTIVE" && !p.code) throw new BusinessError("Give the property a code before activating it.");
  if (status === "ARCHIVED") {
    const blocking = (await archiveChecks(id)).filter((c) => c.count > 0);
    if (blocking.length) throw new BusinessError(`The property cannot be archived yet: ${blocking.map((c) => `${c.label.replace(/^No /, "")} (${c.count})`).join("; ")}.`);
  }
  return db.$transaction(async (tx) => {
    const after = await tx.building.update({ where: { id }, data: { status, statusReason: why, statusChangedAt: new Date() } });
    await audit(tx, actor, { action: `property.${status.toLowerCase()}`, entityType: "Building", entityId: id, summary: `Changed ${p.code ?? p.name} from ${p.status.toLowerCase()} to ${status.toLowerCase()}`, reason: why, before: { status: p.status }, after: { status }, propertyId: id });
    return after;
  });
}

// ---------------------------------------------------------------- blocks

export async function createBlock(actor: Actor, propertyId: string, name: string) {
  requirePermission(actor, "units.manage");
  await requireWorkingProperty(actor, propertyId);
  const p = await accessibleProperty(actor, propertyId);
  if (p.status === "ARCHIVED") throw new BusinessError("An archived property is read-only.");
  const n = name.trim();
  if (n.length < 1 || n.length > 60) throw new BusinessError("Give the block a name (up to 60 characters).");
  return db.$transaction(async (tx) => {
    // Per property, one block at a time: "Block A" and "block a" submitted together cannot both pass.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"bakaal.block:" + propertyId}))`;
    if (await tx.block.findFirst({ where: { buildingId: propertyId, name: { equals: n, mode: "insensitive" } } })) throw new BusinessError(`${p.code ?? p.name} already has a block named ${n}.`);
    const count = await tx.block.count({ where: { buildingId: propertyId } });
    const b = await tx.block.create({ data: { buildingId: propertyId, name: n, sortOrder: count } });
    await audit(tx, actor, { action: "block.create", entityType: "Block", entityId: b.id, summary: `Added block ${n} to ${p.code ?? p.name}`, propertyId });
    return b;
  });
}

/** Takes a block out of use (its units keep it as history) or back into use. */
export async function setBlockActive(actor: Actor, blockId: string, isActive: boolean) {
  requirePermission(actor, "units.manage");
  const b = await db.block.findUnique({ where: { id: blockId } });
  if (!b) throw new BusinessError("Block not found.");
  await requireWorkingProperty(actor, b.buildingId);
  return db.$transaction(async (tx) => {
    const after = await tx.block.update({ where: { id: blockId }, data: { isActive } });
    await audit(tx, actor, { action: isActive ? "block.reactivate" : "block.retire", entityType: "Block", entityId: blockId, summary: `${isActive ? "Returned" : "Took"} block ${b.name} ${isActive ? "to" : "out of"} use`, propertyId: b.buildingId });
    return after;
  });
}

export async function listBlocks(actor: Actor, propertyId: string, { activeOnly = false }: { activeOnly?: boolean } = {}) {
  requirePermission(actor, "units.view");
  requirePropertyAccess(actor, propertyId);
  return db.block.findMany({ where: { buildingId: propertyId, ...(activeOnly ? { isActive: true } : {}) }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}

// ---------------------------------------------------------------- staff access (decision D7)

/**
 * Sets where a staff user may work: every property (organization-wide) or the listed ones. Roles are
 * unchanged. Takes effect on the user's next request; historical records of a property they lose are
 * no longer reachable by them.
 */
export async function setUserPropertyAccess(actor: Actor, userId: string, input: { allProperties: boolean; propertyIds: string[] }) {
  requirePermission(actor, "users.manage");
  if (!hasOrganizationAccess(actor)) throw new BusinessError("Only staff with access to every property can change property access.");
  if (userId === actor.id && !input.allProperties) throw new BusinessError("You cannot remove your own organization-wide access.");
  const ids = [...new Set(input.propertyIds)];
  if (!input.allProperties && ids.length === 0) throw new BusinessError("Choose at least one property, or every property.");
  if (ids.length && (await db.building.count({ where: { id: { in: ids } } })) !== ids.length) throw new BusinessError("Choose existing properties.");
  return db.$transaction(async (tx) => {
    const before = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, allProperties: true, propertyAccess: { select: { buildingId: true } } } });
    if (before.allProperties && !input.allProperties) {
      const otherOrgAdmins = await tx.user.count({ where: { id: { not: userId }, isActive: true, role: "ADMIN", allProperties: true } });
      const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
      if (u.role === "ADMIN" && otherOrgAdmins === 0) throw new BusinessError("At least one active administrator must keep access to every property.");
    }
    await tx.user.update({ where: { id: userId }, data: { allProperties: input.allProperties } });
    await tx.userPropertyAccess.deleteMany({ where: { userId, buildingId: { notIn: input.allProperties ? [] : ids } } });
    if (!input.allProperties) for (const b of ids) await tx.userPropertyAccess.upsert({ where: { userId_buildingId: { userId, buildingId: b } }, update: {}, create: { userId, buildingId: b, grantedById: actor.id } });
    const after = { allProperties: input.allProperties, propertyIds: input.allProperties ? [] : ids };
    await audit(tx, actor, { action: "user.property_access", entityType: "User", entityId: userId, summary: `Changed the property access of ${before.email}`, before: { allProperties: before.allProperties, propertyIds: before.propertyAccess.map((a) => a.buildingId) }, after, propertyId: null });
    return after;
  });
}

// ---------------------------------------------------------------- portfolio

/**
 * One row per accessible, non-archived property for the portfolio dashboard: the same figures as that
 * property's own dashboard (computed by the same function, scoped to it), so the two always agree.
 * Totals are grouped by currency: different currencies are never added together.
 */
export async function portfolioComparison(actor: Actor) {
  requirePermission(actor, "dashboard.view");
  const { dashboard } = await import("@/server/services/reports");
  const props = await accessibleProperties(actor);
  const rows = [];
  for (const p of props) {
    const d = await dashboard({ ...actor, propertyId: p.id }, "month");
    rows.push({
      id: p.id,
      code: p.code,
      name: p.name,
      logoSha256: p.logoSha256,
      status: p.status,
      currency: p.currency,
      units: d.totalUnits,
      occupied: d.occupied,
      vacant: d.vacant,
      occupancyPct: d.totalUnits ? Math.round((d.occupied / d.totalUnits) * 1000) / 10 : null,
      outstanding: d.money?.outstanding ?? null,
      collected: d.money?.collected ?? null,
      billed: d.money?.billed ?? null,
      pendingPayments: d.pendingPayments,
      openWorkOrders: d.openWorkOrders,
      expiringAgreements: d.expiringAgreements,
    });
  }
  const byCurrency = new Map<string, { currency: string; properties: number; units: number; occupied: number; outstanding: number; collected: number; billed: number }>();
  for (const r of rows) {
    const t = byCurrency.get(r.currency) ?? { currency: r.currency, properties: 0, units: 0, occupied: 0, outstanding: 0, collected: 0, billed: 0 };
    t.properties += 1;
    t.units += r.units;
    t.occupied += r.occupied;
    t.outstanding += r.outstanding ?? 0;
    t.collected += r.collected ?? 0;
    t.billed += r.billed ?? 0;
    byCurrency.set(r.currency, t);
  }
  return { rows, totals: [...byCurrency.values()] };
}
