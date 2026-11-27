// Multi-property access and context (2026-11-25).
//
// Roles say WHAT a staff member may do (src/server/auth/permissions.ts, unchanged); property access says
// WHERE. Every service resolves the property of the records it touches and checks it here, on the server;
// hiding things in the interface is never the control. A record of a property the actor may not reach is
// reported as "not found" (PropertyAccessError), so its existence is not revealed.
//
// The Building model is the property (its name is kept so every existing relation is unchanged).
import { db, type DbOrTx } from "@/server/db";
import { BusinessError, PropertyAccessError, type Actor } from "@/server/auth/actor";

/** "ALL", or the property ids the actor may reach. Scripts and tests (no session) are organization-wide. */
export function accessibleIds(actor: Actor): string[] | "ALL" {
  return actor.propertyIds ?? "ALL";
}

export function canAccessProperty(actor: Actor, propertyId: string | null | undefined): boolean {
  if (!propertyId) return false;
  const ids = accessibleIds(actor);
  return ids === "ALL" || ids.includes(propertyId);
}

/** Refuses (as "not found") a record whose property the actor may not reach. */
export function requirePropertyAccess(actor: Actor, propertyId: string | null | undefined): void {
  if (!canAccessProperty(actor, propertyId)) throw new PropertyAccessError();
}

/** True when the actor may see organization-level records (head-office expenses, organization settings). */
export function hasOrganizationAccess(actor: Actor): boolean {
  return accessibleIds(actor) === "ALL";
}

/**
 * The property ids a read is limited to: the selected property, or every accessible one in
 * "All properties" mode. `null` means "no limit" (organization-wide actor in All mode, or a script).
 */
export function scopeIds(actor: Actor): string[] | null {
  if (actor.propertyId) return [actor.propertyId];
  const ids = accessibleIds(actor);
  return ids === "ALL" ? null : ids;
}

/** Prisma filter on `buildingId` for models that store the property directly. */
export function propertyWhere(actor: Actor): { buildingId?: string | { in: string[] } } {
  const ids = scopeIds(actor);
  if (ids === null) return {};
  return ids.length === 1 ? { buildingId: ids[0] } : { buildingId: { in: ids } };
}

/** The same filter one relation away, e.g. `relationWhere(actor, "invoice")` → `{ invoice: { buildingId } }`. */
export function relationWhere<K extends string>(actor: Actor, relation: K): Record<K, { buildingId?: string | { in: string[] } }> | Record<string, never> {
  const w = propertyWhere(actor);
  return Object.keys(w).length ? ({ [relation]: w } as Record<K, { buildingId?: string | { in: string[] } }>) : {};
}

/**
 * Decision (2026-11-26): "All properties" is for viewing and reporting. Every operational change (create,
 * edit, delete, approve, record, allocate, move out, property administration) needs one property selected.
 */
export const ALL_PROPERTIES_READ_ONLY = "Select a specific property to perform this action. All Properties mode is for viewing and reporting.";

/** Refuses an operational change in "All properties" mode (scripts and tests without a session are not limited). */
export function requireOperationalContext(actor: Actor): void {
  if (actor.propertyId === null) throw new BusinessError(ALL_PROPERTIES_READ_ONLY);
}

/**
 * The property a new record is created in when it has no parent to inherit from (a unit, a staff member,
 * a billing run…): the selected property. Refused in "All properties" mode.
 */
export async function currentProperty(actor: Actor, tx: DbOrTx = db) {
  if (actor.propertyId === undefined) {
    // Scripts and tests without a session: the original (first) property, as before multi-property.
    const first = await tx.building.findFirst({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    if (!first) throw new BusinessError("No building has been set up yet. An administrator must create it under Settings.");
    return first;
  }
  if (!actor.propertyId) throw new BusinessError(ALL_PROPERTIES_READ_ONLY);
  const b = await tx.building.findUnique({ where: { id: actor.propertyId } });
  if (!b) throw new PropertyAccessError();
  requirePropertyAccess(actor, b.id);
  return b;
}

/** Loads a property the actor may reach, or throws "not found". */
export async function accessibleProperty(actor: Actor, propertyId: string, tx: DbOrTx = db) {
  requirePropertyAccess(actor, propertyId);
  const b = await tx.building.findUnique({ where: { id: propertyId } });
  if (!b) throw new PropertyAccessError();
  return b;
}

/** Refuses new operational records on a property that is not active (decision D11; the database checks too). */
export function requireActiveProperty(b: { status: string; name: string; code: string | null }, what: string) {
  if (b.status !== "ACTIVE") throw new BusinessError(`${b.code ?? b.name} is ${b.status.toLowerCase()}: ${what} is not allowed.`);
}

/** Every property the actor may reach (for the switcher and pickers), oldest first; archived ones last. */
export async function accessibleProperties(actor: Actor, { includeArchived = false }: { includeArchived?: boolean } = {}) {
  const ids = accessibleIds(actor);
  return db.building.findMany({
    where: { ...(ids === "ALL" ? {} : { id: { in: ids } }), ...(includeArchived ? {} : { status: { not: "ARCHIVED" } }) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true, code: true, type: true, status: true, city: true, currency: true, timezone: true, logoSha256: true },
  });
}

/** The property of an account for an actor: the accessible properties it has agreements, invoices or payments in (or was created in). */
export async function accountPropertyIds(partyId: string, tx: DbOrTx = db): Promise<string[]> {
  const [p, a, i, pay] = await Promise.all([
    tx.party.findUnique({ where: { id: partyId }, select: { originBuildingId: true } }),
    tx.agreement.findMany({ where: { partyId }, select: { buildingId: true }, distinct: ["buildingId"] }),
    tx.invoice.findMany({ where: { partyId }, select: { buildingId: true }, distinct: ["buildingId"] }),
    tx.payment.findMany({ where: { partyId }, select: { buildingId: true }, distinct: ["buildingId"] }),
  ]);
  return [...new Set([p?.originBuildingId, ...a.map((x) => x.buildingId), ...i.map((x) => x.buildingId), ...pay.map((x) => x.buildingId)].filter((x): x is string => !!x))];
}

/** Refuses an account the actor cannot see in any accessible property (decision D5: accounts are global, visibility is not). */
export async function requireAccountAccess(actor: Actor, partyId: string, tx: DbOrTx = db) {
  const ids = scopeIds(actor);
  if (ids === null) return;
  const props = await accountPropertyIds(partyId, tx);
  if (props.some((p) => ids.includes(p))) return;
  // An account with no property at all (only possible outside the application) stays reachable by organization-wide staff.
  if (props.length === 0 && hasOrganizationAccess(actor)) return;
  throw new PropertyAccessError();
}

/** Prisma filter selecting the accounts visible in the actor's scope. */
export function accountWhere(actor: Actor) {
  const ids = scopeIds(actor);
  if (ids === null) return {};
  const inIds = { in: ids };
  return {
    OR: [
      { originBuildingId: inIds },
      // An account with no property at all (only possible outside the application): organization-wide staff still see it.
      ...(hasOrganizationAccess(actor) ? [{ originBuildingId: null, agreements: { none: {} }, invoices: { none: {} }, payments: { none: {} } }] : []),
      { agreements: { some: { buildingId: inIds } } },
      { invoices: { some: { buildingId: inIds } } },
      { payments: { some: { buildingId: inIds } } },
    ],
  };
}

// ---------------------------------------------------------------- record access (by id)

export type ScopedRecord = "unit" | "agreement" | "agreementCharge" | "invoice" | "creditNote" | "payment" | "expense" | "workOrder" | "staffMember" | "staffTask" | "moveOut" | "billingRun" | "block" | "policy";

/** The property of a record, or `undefined` when the record does not exist (`null` = organization-level). */
export async function recordProperty(kind: ScopedRecord, id: string, tx: DbOrTx = db): Promise<string | null | undefined> {
  const by = { where: { id }, select: { buildingId: true } } as const;
  switch (kind) {
    case "unit": return (await tx.unit.findUnique(by))?.buildingId;
    case "agreement": return (await tx.agreement.findUnique(by))?.buildingId;
    case "invoice": return (await tx.invoice.findUnique(by))?.buildingId;
    case "payment": return (await tx.payment.findUnique(by))?.buildingId;
    case "workOrder": return (await tx.workOrder.findUnique(by))?.buildingId;
    case "staffMember": return (await tx.staffMember.findUnique(by))?.buildingId;
    case "billingRun": return (await tx.billingRun.findUnique(by))?.buildingId;
    case "block": return (await tx.block.findUnique(by))?.buildingId;
    case "policy": return (await tx.buildingPolicy.findUnique(by))?.buildingId;
    case "staffTask": { const t = await tx.staffTask.findUnique(by); return t ? t.buildingId : undefined; }
    case "expense": { const e = await tx.expense.findUnique(by); return e ? e.buildingId : undefined; }
    case "agreementCharge": return (await tx.agreementCharge.findUnique({ where: { id }, select: { agreement: { select: { buildingId: true } } } }))?.agreement.buildingId;
    case "creditNote": return (await tx.creditNote.findUnique({ where: { id }, select: { invoice: { select: { buildingId: true } } } }))?.invoice.buildingId;
    case "moveOut": return (await tx.moveOut.findUnique({ where: { id }, select: { agreement: { select: { buildingId: true } } } }))?.agreement.buildingId;
  }
}

/** True when the record exists and the actor may reach it (organization-level records need organization access). */
export async function recordVisible(actor: Actor, kind: ScopedRecord, id: string, tx: DbOrTx = db): Promise<boolean> {
  const p = await recordProperty(kind, id, tx);
  if (p === undefined) return false;
  if (p === null) return hasOrganizationAccess(actor);
  return canAccessProperty(actor, p);
}

/**
 * For writes and record pages: refuses a record of a property the actor may not reach ("not found").
 * A record that does not exist is left to the caller's own "not found" handling.
 */
export async function requireRecordAccess(actor: Actor, kind: ScopedRecord, id: string, tx: DbOrTx = db): Promise<void> {
  const p = await recordProperty(kind, id, tx);
  if (p === undefined) return;
  if (p === null) {
    // An organization-level record (head-office expense): organization-wide staff, from a selected property.
    if (!hasOrganizationAccess(actor)) throw new PropertyAccessError();
    requireOperationalContext(actor);
    return;
  }
  await requireWorkingProperty(actor, p, tx);
}

/**
 * The selected property is the authoritative context (2026-11-26). Work on a record, or a new record that
 * takes its property from a parent (a unit, a staff member, a work order), is allowed only in the property
 * selected in the top bar (never in "All properties", which is read-only: decision 2026-11-26).
 * A property the user cannot reach stays "not found"; one they can reach but have not selected is refused
 * with its name, so they can switch on purpose. Scripts and tests (no session context) are not limited.
 */
export async function requireWorkingProperty(actor: Actor, propertyId: string, tx: DbOrTx = db): Promise<void> {
  requirePropertyAccess(actor, propertyId);
  requireOperationalContext(actor); // "All properties" is read-only (decision 2026-11-26)
  if (typeof actor.propertyId !== "string" || actor.propertyId === propertyId) return;
  const b = await tx.building.findUnique({ where: { id: propertyId }, select: { code: true, name: true } });
  const label = b ? `${b.code ? `${b.code} · ` : ""}${b.name}` : "another property";
  throw new BusinessError(`This belongs to ${label}, not to the property selected in the top bar. Switch to ${label} first if you mean to change it; nothing was saved.`);
}

/** True when the account is visible in the actor's scope (decision D5). */
export async function accountVisible(actor: Actor, partyId: string, tx: DbOrTx = db): Promise<boolean> {
  const ids = scopeIds(actor);
  if (ids === null) return true;
  const props = await accountPropertyIds(partyId, tx);
  return props.some((p) => ids.includes(p)) || (props.length === 0 && hasOrganizationAccess(actor));
}
