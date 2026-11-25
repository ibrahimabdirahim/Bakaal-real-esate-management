// Register Unit & Account (2026-11-20): a unit, and optionally its account with the agreement(s) of the
// account type, registered in one transaction; the review step checks everything and saves nothing.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import { createAccount, createUnit, DuplicateAccountError, listUnits, registerUnit, type NewAccountInput } from "@/server/services/property";
import { addMonths, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const admin = actor("ADMIN");
const manager = actor("MANAGER");
const thisMonth = monthStart(todayISO());
const start = addMonths(thisMonth, -1);
const noDocs = { account: [], agreement: [], management: [] };
const unit = (unitNumber: string) => ({ unitNumber, floor: "2", unitType: null, notes: null });
const party = (displayName: string, phone: string | null = null) => ({ displayName, phone, email: null, idNumber: null, notes: null });
type Account = Omit<NewAccountInput, "unitId">;
const tenant = (name = "Rita Tenant", over: Partial<Account> = {}): Account => ({
  party: party(name, "0711 000 111"),
  accountType: "TENANT",
  tenancy: { startDate: start, endDate: null, rentAmount: 2_500_000, depositAmount: 5_000_000, dueDay: 5, graceDays: 3, reference: "RA-9", lateFeeTerms: null, allocationTerms: null, notes: null },
  charges: [{ category: "SERVICE_CHARGE", description: "Service charge", amount: 200_000, effectiveFrom: start, effectiveTo: null }],
  documents: noDocs,
  ...over,
});
const ownership = { startDate: start, purchaseDate: start, ownershipEvidence: "Sale agreement SA-1", reference: null, dueDay: 10, notes: null };
const counts = async () => ({ units: await db.unit.count(), parties: await db.party.count(), agreements: await db.agreement.count(), charges: await db.agreementCharge.count(), invoices: await db.invoice.count() });
const occupancyOf = async (unitNumber: string) => (await listUnits(manager)).find((u) => u.unitNumber === unitNumber)?.occupancy;

beforeEach(async () => {
  await resetTestData();
  await db.building.create({ data: { name: "Register Building", totalUnits: 10 } });
});

describe("Unit Only", () => {
  it("registers just the unit, vacant, with no account or agreement", async () => {
    const r = await registerUnit(manager, unit("H1"), null);
    expect(r.checked).toBe(false);
    expect(await counts()).toEqual({ units: 1, parties: 0, agreements: 0, charges: 0, invoices: 0 });
    expect(await occupancyOf("H1")).toBe("VACANT");
    expect(await db.auditEvent.count({ where: { action: "unit.create", entityId: r.unit!.id } })).toBe(1);
  });

  it("refuses a duplicate unit number (any letter case) and an unknown unit type", async () => {
    await registerUnit(manager, unit("H1"), null);
    await expect(registerUnit(manager, unit("h1"), null)).rejects.toThrow(/already exists in this building/);
    await expect(registerUnit(manager, { ...unit("H2"), unitType: "Castle" }, null)).rejects.toThrow();
    expect((await counts()).units).toBe(1);
  });
});

describe("Unit & Account", () => {
  it("rent-paying tenant: the unit, the account and the rental agreement with its charges, linked; the unit is let", async () => {
    const r = await registerUnit(manager, unit("A101"), tenant());
    expect(await counts()).toEqual({ units: 1, parties: 1, agreements: 1, charges: 1, invoices: 0 });
    const ag = await db.agreement.findFirstOrThrow({ include: { charges: true } });
    expect([ag.unitId, ag.partyId, ag.type, String(ag.rentAmount), String(ag.depositAmount), ag.dueDay, ag.graceDays]).toEqual([r.unit!.id, r.account!.party.id, "RENTAL", "25000", "50000", 5, 3]);
    expect(await occupancyOf("A101")).toBe("RENTED");
  });

  it("purchased unit owner: an ownership record only, never rent", async () => {
    await registerUnit(manager, unit("B1"), { party: party("Omar Owner"), accountType: "OWNER", ownership, documents: noDocs });
    expect((await db.agreement.findMany()).map((a) => [a.type, a.rentAmount])).toEqual([["OWNERSHIP", null]]);
    expect(await occupancyOf("B1")).toBe("OWNER_HELD");
  });

  it("managed by BAKAAL: ownership and management agreements; a missing fee is allowed and flagged at review", async () => {
    const managed = (fee: number | null): Account => ({
      party: party(fee ? "Mona Managed" : "Nora NoFee"), accountType: "MANAGED", ownership,
      management: { startDate: start, endDate: null, managementFeeAmount: fee, dueDay: 10, graceDays: null, reference: null, notes: null }, documents: noDocs,
    });
    const check = await registerUnit(manager, unit("C1"), managed(null), { checkOnly: true });
    expect(check).toMatchObject({ checked: true, flags: [expect.stringMatching(/No monthly management fee is recorded/)] });
    await registerUnit(manager, unit("C2"), managed(500_000));
    expect((await db.agreement.findMany({ orderBy: { type: "asc" } })).map((a) => [a.type, a.managementFeeAmount?.toString() ?? null])).toEqual([["OWNERSHIP", null], ["MANAGEMENT", "5000"]]);
    expect(await occupancyOf("C2")).toBe("OWNER_MANAGED");
  });

  it("issues the first invoice with the account by the monthly billing rules, when asked", async () => {
    await registerUnit(admin, unit("D1"), tenant("First Bill", { tenancy: { ...tenant().tenancy!, startDate: thisMonth }, charges: [], billNow: true }));
    const inv = await db.invoice.findFirstOrThrow({ include: { lines: true, billingRun: true } });
    expect([inv.status, inv.lines.map((l) => [l.category, String(l.amount)]), inv.billingRun?.source]).toEqual(["ISSUED", [["RENT", "25000"]], "REGISTRATION"]);
  });
});

describe("the review step saves nothing", () => {
  it("checks the whole registration, then leaves no unit, account, agreement, charge or audit entry", async () => {
    const auditBefore = await db.auditEvent.count();
    const r = await registerUnit(manager, unit("R1"), tenant(), { checkOnly: true });
    expect(r).toMatchObject({ checked: true, unit: null, account: null, flags: [] });
    expect(await counts()).toEqual({ units: 0, parties: 0, agreements: 0, charges: 0, invoices: 0 });
    expect(await db.auditEvent.count()).toBe(auditBefore);
    // And it reports what saving would report.
    await createUnit(manager, unit("R1"));
    await expect(registerUnit(manager, unit("R1"), tenant(), { checkOnly: true })).rejects.toThrow(/already exists/);
  });
});

describe("all or nothing", () => {
  it("an account that already exists: the new unit is not created either", async () => {
    const other = await createUnit(manager, unit("X1"));
    await createAccount(manager, { ...tenant("Rita Tenant"), unitId: other.id });
    const before = await counts();
    await expect(registerUnit(manager, unit("X2"), tenant("Rita Tenant"))).rejects.toBeInstanceOf(DuplicateAccountError);
    expect(await counts()).toEqual(before);
    expect(await db.unit.count({ where: { unitNumber: "X2" } })).toBe(0);
  });

  it("a failure after the unit, account and agreement were written (a missing upload) rolls everything back", async () => {
    await expect(registerUnit(manager, unit("Y1"), tenant("Upload Fail", { documents: { account: ["missing-document"], agreement: [], management: [] } }))).rejects.toThrow(/could not be found/);
    expect(await counts()).toEqual({ units: 0, parties: 0, agreements: 0, charges: 0, invoices: 0 });
  });

  it("invalid agreement terms are refused before anything is written", async () => {
    await expect(registerUnit(manager, unit("Z1"), tenant("Bad Dates", { tenancy: { ...tenant().tenancy!, endDate: addMonths(start, -1) } }))).rejects.toThrow(/End date cannot be before the start date/);
    await expect(registerUnit(manager, unit("Z1"), { party: party("Mgmt Early"), accountType: "MANAGED", ownership, management: { startDate: addMonths(start, -1), endDate: null, managementFeeAmount: 1, dueDay: null, graceDays: null, reference: null, notes: null }, documents: noDocs })).rejects.toThrow(/cannot start before the owner's ownership/);
    expect(await counts()).toEqual({ units: 0, parties: 0, agreements: 0, charges: 0, invoices: 0 });
  });
});

describe("permissions are unchanged", () => {
  it("only roles that may add units can register one; adding the account also needs the account permissions", async () => {
    for (const role of ["FINANCE", "OPERATIONS", "AUDITOR"] as const) {
      await expect(registerUnit(actor(role), unit(`P-${role}`), null)).rejects.toThrow(/permission/);
      await expect(registerUnit(actor(role), unit(`P-${role}`), tenant(`T-${role}`), { checkOnly: true })).rejects.toThrow(/permission/);
    }
    expect(await counts()).toEqual({ units: 0, parties: 0, agreements: 0, charges: 0, invoices: 0 });
    await registerUnit(manager, unit("P-OK"), tenant());
    expect((await counts()).agreements).toBe(1);
  });
});
