// Multi-property isolation (2026-11-25): two properties side by side. A user limited to one property never
// reads or changes the other's records (refused as "not found"); money never crosses properties; the
// database triggers refuse what a service bug would let through; organization expenses are shared only
// by explicit allocations; property status rules hold.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import type { Actor } from "@/server/auth/actor";
import { createAgreement, createParty, createUnit, getParty, getUnit, listParties, listUnits, updateUnit } from "@/server/services/property";
import { issueBilling, previewBilling } from "@/server/services/billing";
import { allocatePayment, getInvoice, listInvoices, listPayments, recordPayment, verifyPayment } from "@/server/services/finance";
import { createExpense, getExpense, listExpenses } from "@/server/services/operations";
import { dashboard } from "@/server/services/reports";
import { createProperty, portfolioComparison, setPropertyStatus, setUserPropertyAccess } from "@/server/services/properties";
import { addMonths, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const today = todayISO();
const lastMonth = addMonths(monthStart(today), -1);
const NOT_FOUND = /not found/;

let A = "";
let B = "";
/** Organization-wide staff working in one property / in "All properties". */
const inProperty = (role: Actor["role"], propertyId: string, id = `${role.toLowerCase()}-${propertyId.slice(-4)}`): Actor => ({ ...actor(role, id), propertyIds: "ALL", propertyId });
/** Staff limited to one property (the session gives them exactly that list). */
const limitedTo = (role: Actor["role"], propertyId: string): Actor => ({ ...actor(role, `${role.toLowerCase()}-only-${propertyId.slice(-4)}`), propertyIds: [propertyId], propertyId });

const rental = (unitId: string, partyId: string) => ({ type: "RENTAL" as const, unitId, partyId, reference: null, startDate: lastMonth, endDate: null, rentAmount: 2000000, managementFeeAmount: null, dueDay: 5, graceDays: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, notes: null });
const party = (name: string) => ({ displayName: name, phone: null, email: null, idNumber: null, notes: null });
const unit = (n: string) => ({ unitNumber: n, floor: null, unitType: null, notes: null });

let unitA = "";
let unitB = "";
let tenantA = "";
let tenantB = "";

beforeEach(async () => {
  await resetTestData();
  A = (await db.building.create({ data: { name: "Property A", code: "PRA-01" } })).id;
  B = (await db.building.create({ data: { name: "Property B", code: "PRB-02" } })).id;
  // The same unit number in both properties is allowed (decision D3: unique per property).
  unitA = (await createUnit(inProperty("MANAGER", A), unit("H1"))).id;
  unitB = (await createUnit(inProperty("MANAGER", B), unit("H1"))).id;
  tenantA = (await createParty(inProperty("ADMIN", A), party("Tenant A"))).id;
  tenantB = (await createParty(inProperty("ADMIN", B), party("Tenant B"))).id;
  await createAgreement(inProperty("MANAGER", A), rental(unitA, tenantA));
  await createAgreement(inProperty("MANAGER", B), rental(unitB, tenantB));
  await issueBilling(inProperty("FINANCE", A), lastMonth);
  await issueBilling(inProperty("FINANCE", B), lastMonth);
});

describe("records stay in their property", () => {
  it("allows the same unit number in two properties and creates each record in its own property", async () => {
    const units = await db.unit.findMany({ select: { buildingId: true, unitNumber: true } });
    expect(units.map((u) => u.buildingId).sort()).toEqual([A, B].sort());
    const invoices = await db.invoice.findMany({ select: { buildingId: true, unitId: true } });
    expect(invoices).toHaveLength(2);
    expect(invoices.find((i) => i.unitId === unitA)?.buildingId).toBe(A);
    expect(invoices.find((i) => i.unitId === unitB)?.buildingId).toBe(B);
  });

  it("lists only the property in context, and both in All properties", async () => {
    const a = limitedTo("MANAGER", A);
    expect((await listUnits(a)).map((u) => u.id)).toEqual([unitA]);
    expect((await listInvoices(limitedTo("FINANCE", A))).map((i) => i.unit.id)).toEqual([unitA]);
    expect((await listParties(a)).map((p) => p.id)).toEqual([tenantA]);
    const all: Actor = { ...actor("MANAGER"), propertyIds: "ALL", propertyId: null };
    expect((await listUnits(all)).map((u) => u.id).sort()).toEqual([unitA, unitB].sort());
  });

  it("refuses another property's records by id as not found, without revealing them", async () => {
    const a = limitedTo("MANAGER", A);
    expect(await getUnit(a, unitB)).toBeNull();
    expect(await getParty(a, tenantB)).toBeNull();
    const invoiceB = await db.invoice.findFirstOrThrow({ where: { buildingId: B } });
    expect(await getInvoice(limitedTo("FINANCE", A), invoiceB.id)).toBeNull();
    await expect(updateUnit(a, unitB, unit("H9"))).rejects.toThrow(NOT_FOUND);
    expect((await db.unit.findUniqueOrThrow({ where: { id: unitB } })).unitNumber).toBe("H1");
  });

  it("keeps an account with no property at all reachable by organization-wide staff only", async () => {
    const orphan = (await db.party.create({ data: { displayName: "No Property Yet" } })).id;
    expect(await getParty(inProperty("MANAGER", A), orphan)).not.toBeNull();
    expect((await listParties(inProperty("MANAGER", A))).map((p) => p.id)).toContain(orphan);
    expect(await getParty(limitedTo("MANAGER", A), orphan)).toBeNull();
    expect((await listParties(limitedTo("MANAGER", A))).map((p) => p.id)).not.toContain(orphan);
  });

  it("refuses an agreement for a unit of another property", async () => {
    await expect(createAgreement(limitedTo("MANAGER", A), rental(unitB, tenantA))).rejects.toThrow(NOT_FOUND);
  });

  it("bills each property separately", async () => {
    const preview = await previewBilling(inProperty("FINANCE", A), today.slice(0, 7) + "-01");
    expect(preview.invoices.every((i) => i.unitNumber === "H1")).toBe(true);
    expect(preview.invoices).toHaveLength(1);
    const runs = await db.billingRun.findMany({ select: { buildingId: true } });
    expect(runs.map((r) => r.buildingId).sort()).toEqual([A, B].sort());
  });
});

describe("money never crosses properties", () => {
  it("refuses to allocate a payment of property A to an invoice of property B (service and database)", async () => {
    // An organization-wide account present in both properties: the case where a mistake is possible.
    const shared = (await createParty(inProperty("ADMIN", A), party("Shared Tenant"))).id;
    const uA = (await createUnit(inProperty("MANAGER", A), unit("H2"))).id;
    const uB = (await createUnit(inProperty("MANAGER", B), unit("H2"))).id;
    await createAgreement(inProperty("MANAGER", A), rental(uA, shared));
    await createAgreement(inProperty("MANAGER", B), rental(uB, shared));
    await issueBilling(inProperty("FINANCE", A), today.slice(0, 7) + "-01");
    await issueBilling(inProperty("FINANCE", B), today.slice(0, 7) + "-01");
    const invB = await db.invoice.findFirstOrThrow({ where: { partyId: shared, buildingId: B } });
    const payA = await recordPayment(inProperty("FINANCE", A, "finance-rec"), { partyId: shared, method: "MPESA", reference: "MP-A1", amount: 500000, receivedDate: today, evidenceNote: null });
    expect(payA.buildingId).toBe(A);
    await verifyPayment(inProperty("FINANCE", A, "finance-ver"), payA.id);
    await expect(allocatePayment(inProperty("FINANCE", A, "finance-ver"), payA.id, [{ invoiceId: invB.id, amount: 100000 }])).rejects.toThrow(/another property/);
    // Even written directly, the database refuses it (trigger).
    await expect(db.paymentAllocation.create({ data: { paymentId: payA.id, invoiceId: invB.id, amount: "1000.00", createdById: "finance-ver" } })).rejects.toThrow();
    expect(await db.paymentAllocation.count({ where: { invoiceId: invB.id } })).toBe(0);
    // Payments list in property B does not show A's payment.
    expect((await listPayments(limitedTo("FINANCE", B))).map((p) => p.id)).not.toContain(payA.id);
  });

  it("refuses at the database an agreement or invoice whose property differs from its unit's", async () => {
    await expect(
      db.agreement.create({ data: { buildingId: B, unitId: unitA, partyId: tenantA, type: "RENTAL", startDate: new Date(), status: "ACTIVE", createdById: "x" } as never }),
    ).rejects.toThrow();
    await expect(db.unit.update({ where: { id: unitA }, data: { buildingId: B } })).rejects.toThrow();
  });

  it("keeps the dashboard of each property to its own figures", async () => {
    const dA = await dashboard(limitedTo("ADMIN", A));
    expect(dA.totalUnits).toBe(1);
    const dAll = await dashboard({ ...actor("ADMIN"), propertyIds: "ALL", propertyId: null });
    expect(dAll.totalUnits).toBe(2);
    const comparison = await portfolioComparison({ ...actor("ADMIN"), propertyIds: "ALL", propertyId: null });
    expect(comparison.rows.map((r) => r.code).sort()).toEqual(["PRA-01", "PRB-02"]);
  });
});

describe("organization expenses (decision D10)", () => {
  const base = { category: "OTHER" as const, payee: "Auditors Ltd", description: "Annual audit", servicePeriodStart: null, servicePeriodEnd: null, costCentre: null, evidenceNote: null, workOrderId: null, staffMemberId: null };
  // Organization-wide staff record organization expenses with a property selected ("All properties" is read-only, 2026-11-26).
  const orgAdmin = (): Actor => ({ ...actor("ADMIN"), propertyIds: "ALL", propertyId: A });

  it("records a shared expense only when the shares add up exactly, and shows it to organization-wide staff only", async () => {
    await expect(createExpense(orgAdmin(), { ...base, amount: 100000, organization: true, allocations: [{ propertyId: A, amount: 60000 }, { propertyId: B, amount: 30000 }] }, false)).rejects.toThrow(/add up exactly/);
    const e = await createExpense(orgAdmin(), { ...base, amount: 100000, organization: true, allocations: [{ propertyId: A, amount: 60000 }, { propertyId: B, amount: 40000 }] }, false);
    expect(e.buildingId).toBeNull();
    expect(await db.expenseAllocation.count({ where: { expenseId: e.id } })).toBe(2);
    expect(await getExpense(limitedTo("MANAGER", A), e.id)).toBeNull();
    expect((await listExpenses(limitedTo("MANAGER", A))).map((x) => x.id)).not.toContain(e.id);
    expect(await getExpense(orgAdmin(), e.id)).not.toBeNull();
    await expect(createExpense(limitedTo("ADMIN", A), { ...base, amount: 1000, organization: true }, false)).rejects.toThrow(/access to every property/);
  });

  it("does not let a property expense carry allocations", async () => {
    await expect(createExpense(inProperty("MANAGER", A), { ...base, amount: 1000, allocations: [{ propertyId: B, amount: 1000 }] }, false)).rejects.toThrow(/Only an organization expense/);
  });
});

describe("property access and status", () => {
  it("grants and revokes a user's property access; the last organization-wide administrator cannot be removed", async () => {
    const admin = await db.user.create({ data: { email: "org.admin@test.local", name: "Org Admin", role: "ADMIN", passwordHash: "x", allProperties: true } });
    const ops = await db.user.create({ data: { email: "ops@test.local", name: "Ops", role: "OPERATIONS", passwordHash: "x" } });
    const adminActor: Actor = { id: admin.id, email: admin.email, name: admin.name, role: "ADMIN", propertyIds: "ALL", propertyId: null };
    await setUserPropertyAccess(adminActor, ops.id, { allProperties: false, propertyIds: [A] });
    expect((await db.userPropertyAccess.findMany({ where: { userId: ops.id } })).map((r) => r.buildingId)).toEqual([A]);
    // Revoking A (moving the user to B): A's records are no longer reachable from the next request.
    await setUserPropertyAccess(adminActor, ops.id, { allProperties: false, propertyIds: [B] });
    expect((await db.userPropertyAccess.findMany({ where: { userId: ops.id } })).map((r) => r.buildingId)).toEqual([B]);
    // Nobody is left with no property at all (deactivate the user instead).
    await expect(setUserPropertyAccess(adminActor, ops.id, { allProperties: false, propertyIds: [] })).rejects.toThrow(/at least one property/);
    await expect(setUserPropertyAccess(adminActor, admin.id, { allProperties: false, propertyIds: [A] })).rejects.toThrow();
    expect(await db.auditEvent.count({ where: { entityId: ops.id } })).toBeGreaterThanOrEqual(2);
  });

  it("starts a new property inactive: no agreements or billing until it is activated; archived is read-only", async () => {
    const admin: Actor = { ...actor("ADMIN"), propertyIds: "ALL", propertyId: null };
    const c = await createProperty(admin, { name: "Property C", code: "PRC-03", type: "COMMERCIAL", address: null, city: null, country: null, description: null, contactPhone: null, contactEmail: null, managerUserId: null, currency: "KES", timezone: "Africa/Nairobi", totalUnits: null });
    expect(c.status).toBe("INACTIVE");
    const inC = inProperty("MANAGER", c.id);
    const uC = (await createUnit(inC, unit("S1"))).id;
    await expect(createAgreement(inC, rental(uC, tenantA))).rejects.toThrow(/active/i);
    await expect(issueBilling(inProperty("FINANCE", c.id), lastMonth)).rejects.toThrow(/active/i);
    // Property administration happens with the property selected (decision 2026-11-26).
    await expect(setPropertyStatus(admin, c.id, "ARCHIVED", "Never used")).rejects.toThrow(/All Properties mode is for viewing/);
    await setPropertyStatus({ ...admin, propertyId: c.id }, c.id, "ARCHIVED", "Never used");
    await expect(createUnit(inC, unit("S2"))).rejects.toThrow(/archived/i);
    await expect(db.building.update({ where: { id: c.id }, data: { code: "PRC-99" } })).rejects.toThrow();
  });
});
