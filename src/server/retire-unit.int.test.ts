// Retire Unit (2026-11-20): a reviewed, reasoned and audited retirement that never ends or cancels an
// agreement, never touches money or history, and is refused while any agreement is in force or starting
// later (the existing rule) — for each of the three account types.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData, endRentalByMoveOut } from "@/server/testing";
import {
  cancelAgreement,
  createAccount,
  createAgreement,
  createUnit,
  endAgreement,
  listUnits,
  retireUnit,
  retirementOverview,
  returnUnitToUse,
  unitRetirementRecord,
  updateUnit,
  type NewAccountInput,
} from "@/server/services/property";
import { issueBilling } from "@/server/services/billing";
import { accountBalance } from "@/server/services/finance";
import { createWorkOrder } from "@/server/services/operations";
import { addDays, addMonths, monthEnd, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const admin = actor("ADMIN");
const manager = actor("MANAGER");
const finance = actor("FINANCE");
const today = todayISO();
const thisMonth = monthStart(today);
const start = addMonths(thisMonth, -3);
const lastMonthEnd = monthEnd(addMonths(thisMonth, -1));
const docs = { account: [], agreement: [], management: [] };
const REMOVED = { reason: "REMOVED", otherReason: null, notes: null };
const party = (n: string) => ({ displayName: n, phone: null, email: null, idNumber: null, notes: null });
const ownership = { startDate: start, purchaseDate: start, ownershipEvidence: "Sale agreement", reference: null, dueDay: 10, notes: null };

let n = 0;
const newUnit = () => createUnit(manager, { unitNumber: `R-${++n}`, floor: "1", unitType: "Shop", notes: null });
const tenant = async (unitId: string, over: Partial<NonNullable<NewAccountInput["tenancy"]>> = {}) =>
  createAccount(manager, { party: party(`Tenant ${n}`), accountType: "TENANT", unitId, documents: docs, tenancy: { startDate: start, endDate: null, rentAmount: 2_000_000, dueDay: 5, graceDays: null, reference: null, lateFeeTerms: null, allocationTerms: null, notes: null, ...over } });
const isActive = async (id: string) => (await db.unit.findUniqueOrThrow({ where: { id } })).isActive;
const retireEvents = (id: string) => db.auditEvent.count({ where: { entityType: "Unit", entityId: id, action: "unit.retire" } });

beforeEach(async () => {
  await resetTestData();
  await db.building.create({ data: { name: "Retire Building", totalUnits: 20 } });
});

describe("vacant units", () => {
  it("a unit that never had an account is retired with its reason, recorded and moved to the Retired filter", async () => {
    const u = await newUnit();
    await retireUnit(manager, u.id, { reason: "RENOVATION", otherReason: null, notes: "Floor rebuilt" });
    expect(await isActive(u.id)).toBe(false);
    const record = await unitRetirementRecord(manager, u.id);
    expect(record).toMatchObject({ reason: "Property renovation or reconstruction", notes: "Floor rebuilt", statusAtRetirement: "Vacant (no agreement in force)", lastAgreement: null });
    const event = await db.auditEvent.findFirstOrThrow({ where: { entityId: u.id, action: "unit.retire" } });
    expect(event.after).toMatchObject({ unitNumber: u.unitNumber, building: "Retire Building", reason: "RENOVATION" });
    expect((await listUnits(manager, { occupancy: "VACANT" })).map((x) => x.id)).not.toContain(u.id);
    expect((await listUnits(manager, { occupancy: "RETIRED" })).map((x) => x.id)).toEqual([u.id]);
  });

  it("a unit whose tenancy has ended is retired; the account, agreement, invoices and balance stay exactly as they were", async () => {
    const u = await newUnit();
    const t = await tenant(u.id);
    await issueBilling(finance, addMonths(thisMonth, -1)); // an unpaid invoice for last month
    await endRentalByMoveOut(manager, t.agreement.id, lastMonthEnd, "Moved out");
    const before = { balance: await accountBalance(finance, t.party.id), invoices: await db.invoice.findMany({ where: { unitId: u.id } }), agreement: await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } }) };
    expect(before.balance.outstanding).toBe(2_000_000);
    expect((await retirementOverview(manager, u.id))?.outstanding).toBe(2_000_000);
    await retireUnit(manager, u.id, REMOVED);
    expect(await accountBalance(finance, t.party.id)).toEqual(before.balance);
    expect(await db.invoice.findMany({ where: { unitId: u.id } })).toEqual(before.invoices);
    expect(await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } })).toEqual(before.agreement);
    expect(await db.party.count({ where: { id: t.party.id } })).toBe(1);
    const record = await unitRetirementRecord(manager, u.id);
    expect(record?.lastAgreement).toMatchObject({ type: "RENTAL", account: t.party.displayName, status: "ENDED", endDate: lastMonthEnd });
    expect((await db.auditEvent.findFirstOrThrow({ where: { entityId: u.id, action: "unit.retire" } })).after).toMatchObject({ outstandingOnUnit: "20000.00" });
  });

  it("a cancelled agreement (entered in error) does not stop retirement", async () => {
    const u = await newUnit();
    const t = await tenant(u.id);
    await cancelAgreement(manager, t.agreement.id, "Entered in error");
    await retireUnit(manager, u.id, REMOVED);
    expect(await isActive(u.id)).toBe(false);
  });
});

describe("an agreement in force or starting later must be ended first (never by retiring)", () => {
  it("rent-paying tenant: refused while the tenancy is in force, also when it ends in the future; nothing changes", async () => {
    const u = await newUnit();
    const t = await tenant(u.id, { endDate: addDays(today, 30) });
    const overview = await retirementOverview(manager, u.id);
    expect(overview?.blockers.map((b) => [b.type, b.party.displayName])).toEqual([["RENTAL", t.party.displayName]]);
    await expect(retireUnit(manager, u.id, REMOVED)).rejects.toThrow(/cannot be retired while an agreement is in force or starting later \(rental agreement with Tenant/);
    expect([await isActive(u.id), (await db.agreement.findUniqueOrThrow({ where: { id: t.agreement.id } })).status, await retireEvents(u.id)]).toEqual([true, "ACTIVE", 0]);
  });

  it("an agreement starting later also blocks retirement", async () => {
    const u = await newUnit();
    await tenant(u.id, { startDate: addMonths(thisMonth, 1) });
    expect((await retirementOverview(manager, u.id))?.blockers[0]).toMatchObject({ startsLater: true });
    await expect(retireUnit(manager, u.id, REMOVED)).rejects.toThrow(/cannot be retired/);
  });

  it("purchased unit owner: refused while the ownership record is in force; once ended, retired with the owner and history kept", async () => {
    const u = await newUnit();
    const o = await createAccount(manager, { party: party("Owner O"), accountType: "OWNER", unitId: u.id, ownership, documents: docs });
    expect((await retirementOverview(manager, u.id))?.holders).toEqual([{ id: o.party.id, name: "Owner O", types: ["OWNER"] }]);
    await expect(retireUnit(manager, u.id, { reason: "SOLD", otherReason: null, notes: null })).rejects.toThrow(/ownership record with Owner O/);
    await endAgreement(manager, o.agreement.id, lastMonthEnd, "Sold to a third party");
    await retireUnit(manager, u.id, { reason: "SOLD", otherReason: null, notes: null });
    expect([await isActive(u.id), await db.party.count({ where: { id: o.party.id } }), (await db.agreement.findUniqueOrThrow({ where: { id: o.agreement.id } })).status]).toEqual([false, 1, "ENDED"]);
  });

  it("purchased unit managed by BAKAAL: the management agreement is ended first (then the ownership record); fees and history kept", async () => {
    const u = await newUnit();
    const m = await createAccount(manager, {
      party: party("Managed M"), accountType: "MANAGED", unitId: u.id, ownership, documents: docs,
      management: { startDate: start, endDate: null, managementFeeAmount: 500_000, dueDay: 10, graceDays: null, reference: null, notes: null },
    });
    const blockers = (await retirementOverview(manager, u.id))?.blockers.map((b) => b.type).sort();
    expect(blockers).toEqual(["MANAGEMENT", "OWNERSHIP"]);
    await expect(retireUnit(manager, u.id, { reason: "NOT_MANAGED", otherReason: null, notes: null })).rejects.toThrow(/management agreement with Managed M/);
    await expect(endAgreement(manager, m.agreement.id, lastMonthEnd, "Sold")).rejects.toThrow(); // ownership cannot end before management (existing rule)
    await endAgreement(manager, m.management!.id, lastMonthEnd, "Management ended");
    await expect(retireUnit(manager, u.id, { reason: "NOT_MANAGED", otherReason: null, notes: null })).rejects.toThrow(/ownership record/);
    await endAgreement(manager, m.agreement.id, lastMonthEnd, "Owner sold");
    await retireUnit(manager, u.id, { reason: "NOT_MANAGED", otherReason: null, notes: null });
    expect(await db.agreement.count({ where: { unitId: u.id, status: "ENDED" } })).toBe(2);
  });
});

describe("safeguards", () => {
  it("open work orders are shown but not changed, and do not block retirement", async () => {
    const u = await newUnit();
    const wo = await createWorkOrder(manager, { title: "Leaking pipe", description: null, unitId: u.id, location: null, priority: "HIGH", reportedVia: null });
    expect((await retirementOverview(manager, u.id))?.openWorkOrders?.map((w) => w.id)).toEqual([wo.id]);
    await retireUnit(manager, u.id, REMOVED);
    expect((await db.workOrder.findUniqueOrThrow({ where: { id: wo.id } })).status).toBe(wo.status);
    expect((await db.auditEvent.findFirstOrThrow({ where: { entityId: u.id, action: "unit.retire" } })).after).toMatchObject({ openWorkOrders: 1 });
  });

  it("only staff who may manage units can retire, review or return a unit", async () => {
    const u = await newUnit();
    for (const role of ["FINANCE", "OPERATIONS", "AUDITOR"] as const) {
      await expect(retireUnit(actor(role), u.id, REMOVED)).rejects.toThrow(/permission/);
      await expect(retirementOverview(actor(role), u.id)).rejects.toThrow(/permission/);
    }
    await retireUnit(admin, u.id, REMOVED);
    await expect(returnUnitToUse(finance, u.id, null)).rejects.toThrow(/permission/);
  });

  it("refuses a missing or unknown reason, and Other without a description", async () => {
    const u = await newUnit();
    for (const reason of ["", "WHATEVER"]) await expect(retireUnit(manager, u.id, { reason, otherReason: null, notes: null })).rejects.toThrow(/Choose the reason/);
    await expect(retireUnit(manager, u.id, { reason: "OTHER", otherReason: "  ", notes: null })).rejects.toThrow(/Describe the reason/);
    expect([await isActive(u.id), await retireEvents(u.id)]).toEqual([true, 0]);
    await retireUnit(manager, u.id, { reason: "OTHER", otherReason: "Converted to a storage room", notes: null });
    expect((await unitRetirementRecord(manager, u.id))?.reason).toBe("Converted to a storage room");
  });

  it("a double or simultaneous submission retires once, with one record", async () => {
    const u = await newUnit();
    const results = await Promise.allSettled([retireUnit(manager, u.id, REMOVED), retireUnit(admin, u.id, REMOVED), retireUnit(manager, u.id, REMOVED)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results.filter((x) => x.status === "rejected")) expect(String((r as PromiseRejectedResult).reason)).toMatch(/already retired/);
    expect(await retireEvents(u.id)).toBe(1);
  });

  it("a failure inside the transaction (the audit record cannot be written) leaves the unit in use", async () => {
    const u = await newUnit();
    await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION test_fail_retire() RETURNS trigger AS $$ BEGIN IF NEW.action = 'unit.retire' THEN RAISE EXCEPTION 'simulated failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER test_fail_retire BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION test_fail_retire()`);
    try {
      await expect(retireUnit(manager, u.id, REMOVED)).rejects.toThrow();
      expect([await isActive(u.id), await retireEvents(u.id)]).toEqual([true, 0]);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_retire ON "AuditEvent"`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS test_fail_retire()`);
    }
  });
});

describe("returning a unit to use", () => {
  it("recreates or changes nothing: its ended agreement, invoices and the account's balance stay as they were, and it is vacant", async () => {
    const u = await newUnit();
    const t = await tenant(u.id);
    await issueBilling(finance, addMonths(thisMonth, -1));
    await endRentalByMoveOut(manager, t.agreement.id, lastMonthEnd, "Moved out");
    await retireUnit(manager, u.id, REMOVED);
    const before = { agreements: await db.agreement.findMany({ where: { unitId: u.id } }), invoices: await db.invoice.findMany({ where: { unitId: u.id } }), balance: await accountBalance(finance, t.party.id) };
    await returnUnitToUse(admin, u.id, null);
    expect(await db.agreement.findMany({ where: { unitId: u.id } })).toEqual(before.agreements);
    expect(await db.invoice.findMany({ where: { unitId: u.id } })).toEqual(before.invoices);
    expect(await accountBalance(finance, t.party.id)).toEqual(before.balance);
    expect((await listUnits(manager)).find((x) => x.id === u.id)?.occupancy).toBe("VACANT");
    expect((await unitRetirementRecord(manager, u.id))?.reason).toBe("Unit removed from property"); // history kept
  });
});

describe("a retired unit", () => {
  it("is not edited or given an agreement through the normal actions; Return to use is its own audited action", async () => {
    const u = await newUnit();
    await retireUnit(manager, u.id, REMOVED);
    await expect(updateUnit(manager, u.id, { unitNumber: u.unitNumber, floor: "9", unitType: null, notes: null })).rejects.toThrow(/retired, so its details are not edited/);
    const p = await db.party.create({ data: party("Would-be tenant") });
    await expect(createAgreement(manager, { type: "RENTAL", unitId: u.id, partyId: p.id, reference: null, startDate: thisMonth, endDate: null, rentAmount: 100_000, managementFeeAmount: null, dueDay: 5, graceDays: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, notes: null })).rejects.toThrow(/retired/);
    await expect(retireUnit(manager, u.id, REMOVED)).rejects.toThrow(/already retired/);
    await returnUnitToUse(manager, u.id, "Renovation finished");
    expect(await isActive(u.id)).toBe(true);
    expect((await listUnits(manager)).find((x) => x.id === u.id)?.occupancy).toBe("VACANT"); // returning does not make it occupied
    expect(await db.auditEvent.findFirstOrThrow({ where: { entityId: u.id, action: "unit.return_to_use" } })).toMatchObject({ reason: "Renovation finished" });
    await expect(returnUnitToUse(manager, u.id, null)).rejects.toThrow(/already in use/);
    expect((await updateUnit(manager, u.id, { unitNumber: u.unitNumber, floor: "9", unitType: null, notes: null })).floor).toBe("9");
  });
});
