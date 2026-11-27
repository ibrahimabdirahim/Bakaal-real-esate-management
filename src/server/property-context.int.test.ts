// End-to-end property context (2026-11-26): the property selected in the top bar is the authoritative
// context. A user who may reach Bakaal Tower and tayo plaza, working in tayo plaza, registers units,
// accounts and agreements in tayo plaza only; work on Bakaal Tower's records (from a link, history or
// another tab) is refused until they switch; "All properties" works across both; a user who may not reach
// a property gets "not found". Test database only; fictional data.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import type { Actor } from "@/server/auth/actor";
import { createAgreement, createParty, createUnit, getUnit, listParties, listUnits, registerUnit, updateUnit } from "@/server/services/property";
import { issueBilling } from "@/server/services/billing";
import { allocatePayment, createManualInvoice, recordPayment, verifyPayment } from "@/server/services/finance";
import { createExpense, createTask, createWorkOrder, saveStaff, updateWorkOrder } from "@/server/services/operations";
import { createBlock, createProperty, setBlockActive, setPropertyStatus, updateProperty } from "@/server/services/properties";
import { archiveParty, createUnitType, updateParty } from "@/server/services/property";
import { decideExpense, listExpenses } from "@/server/services/operations";
import { listPayments } from "@/server/services/finance";
import { startMoveOut } from "@/server/services/move-out";
import { stageUpload } from "@/server/services/documents";
import { setPropertyLogo } from "@/server/properties/logo";
import { reportPdf } from "@/server/reports/pdf";
import { reportXlsx } from "@/server/reports/xlsx";
import { REPORT_DEFS, type ReportKey } from "@/server/reports/catalog";
import sharp from "sharp";
import { dashboard } from "@/server/services/reports";
import { runReport } from "@/server/reports/catalog";
import { addMonths, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const today = todayISO();
const lastMonth = addMonths(monthStart(today), -1);
let BKL = "";
let TAYO = "";
/** Staff who may reach both properties (the case where a wrong property is possible), working in one. */
const workingIn = (propertyId: string | null, role: Actor["role"] = "ADMIN", id = `both-${role.toLowerCase()}`): Actor => ({ ...actor(role, id), propertyIds: [BKL, TAYO], propertyId });
/** Organization-wide staff (every property), working in one property or in "All properties" (null). */
const orgWide = (propertyId: string | null, role: Actor["role"] = "ADMIN"): Actor => ({ ...actor(role, `org-${role.toLowerCase()}`), propertyIds: "ALL", propertyId });
const onlyTayo = (role: Actor["role"] = "ADMIN"): Actor => ({ ...actor(role, "only-tayo"), propertyIds: [TAYO], propertyId: TAYO });
const unit = (n: string, blockId?: string | null) => ({ unitNumber: n, floor: null, unitType: null, notes: null, ...(blockId !== undefined ? { blockId } : {}) });
const rental = (unitId: string, partyId: string) => ({ type: "RENTAL" as const, unitId, partyId, reference: null, startDate: lastMonth, endDate: null, rentAmount: 2500000, managementFeeAmount: null, dueDay: 5, graceDays: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, notes: null });
const WRONG = /belongs to BKL-01 · Bakaal Tower, not to the property selected/;
const READ_ONLY = /^Select a specific property to perform this action\. All Properties mode is for viewing and reporting\.$/;

let bklUnit = "";
let bklTenant = "";

beforeEach(async () => {
  await resetTestData();
  BKL = (await db.building.create({ data: { name: "Bakaal Tower", code: "BKL-01" } })).id;
  TAYO = (await db.building.create({ data: { name: "tayo plaza", code: "22426272" } })).id;
  bklUnit = (await createUnit(workingIn(BKL, "MANAGER"), unit("A-1"))).id;
  bklTenant = (await createParty(workingIn(BKL), { displayName: "Bakaal Tenant", phone: "0711 100 001", email: null, idNumber: null, notes: null })).id;
  await createAgreement(workingIn(BKL, "MANAGER"), rental(bklUnit, bklTenant));
  await issueBilling(workingIn(BKL, "FINANCE"), lastMonth);
});

describe("Register Unit & Account in the selected property (the reported workflow)", () => {
  it("registers the unit, account and agreement in tayo plaza, never in Bakaal Tower", async () => {
    const block = await createBlock(workingIn(TAYO), TAYO, "Block T");
    const reg = await registerUnit(workingIn(TAYO), unit("T-1", block.id), null);
    const u = await db.unit.findUniqueOrThrow({ where: { id: reg.unit!.id } });
    expect([u.buildingId, u.blockId]).toEqual([TAYO, block.id]);
    const tenant = await createParty(workingIn(TAYO), { displayName: "Tayo Tenant", phone: "0711 200 002", email: null, idNumber: null, notes: null });
    expect((await db.party.findUniqueOrThrow({ where: { id: tenant.id } })).originBuildingId).toBe(TAYO);
    const ag = await createAgreement(workingIn(TAYO, "MANAGER"), rental(u.id, tenant.id));
    expect(ag.buildingId).toBe(TAYO);
    // It shows in tayo plaza's register, accounts and dashboard, and not in Bakaal Tower's.
    expect((await listUnits(workingIn(TAYO))).map((x) => x.unitNumber)).toEqual(["T-1"]);
    expect((await listParties(workingIn(TAYO))).map((p) => p.displayName)).toEqual(["Tayo Tenant"]);
    expect((await listParties(workingIn(BKL))).map((p) => p.displayName)).toEqual(["Bakaal Tenant"]);
    expect((await dashboard(workingIn(TAYO))).totalUnits).toBe(1);
    const occ = await runReport(workingIn(TAYO), "occupancy", {});
    if (!("doc" in occ)) throw new Error("no doc");
    expect(occ.doc.property?.name).toBe("tayo plaza");
    expect(JSON.stringify(occ.doc.sections)).not.toContain("A-1");
  });

  it("refuses a block of another property, and refuses registering in All properties (no silent default)", async () => {
    const bklBlock = await createBlock(workingIn(BKL), BKL, "Block B");
    await expect(registerUnit(workingIn(TAYO), unit("T-2", bklBlock.id), null)).rejects.toThrow(/block of this property/);
    await expect(registerUnit(workingIn(null), unit("T-3"), null)).rejects.toThrow(READ_ONLY);
    expect(await db.unit.count({ where: { unitNumber: { in: ["T-2", "T-3"] } } })).toBe(0);
  });
});

describe("the selected property is authoritative for work on records", () => {
  it("refuses changing a Bakaal Tower record while tayo plaza is selected or in All properties; allows it after switching", async () => {
    // Reading is allowed (the page shows a notice offering to switch).
    expect(await getUnit(workingIn(TAYO), bklUnit)).not.toBeNull();
    await expect(updateUnit(workingIn(TAYO), bklUnit, unit("A-1X"))).rejects.toThrow(WRONG);
    expect((await db.unit.findUniqueOrThrow({ where: { id: bklUnit } })).unitNumber).toBe("A-1");
    await updateUnit(workingIn(BKL), bklUnit, unit("A-1B"));
    // "All properties" is read-only (decision 2026-11-26).
    await expect(updateUnit(workingIn(null), bklUnit, unit("A-1C"))).rejects.toThrow(READ_ONLY);
    expect((await db.unit.findUniqueOrThrow({ where: { id: bklUnit } })).unitNumber).toBe("A-1B");
  });

  it("a user who may not reach Bakaal Tower gets 'not found', not its name", async () => {
    await expect(updateUnit(onlyTayo(), bklUnit, unit("X"))).rejects.toThrow(/not found/);
  });

  it("refuses new records that would land in Bakaal Tower through a parent while tayo plaza is selected", async () => {
    const t = workingIn(TAYO);
    await expect(createAgreement(workingIn(TAYO, "MANAGER"), rental(bklUnit, bklTenant))).rejects.toThrow(WRONG);
    await expect(createManualInvoice(workingIn(TAYO, "FINANCE"), { partyId: bklTenant, unitId: bklUnit, agreementId: null, notes: null, dueDate: today, lines: [{ category: "OTHER", description: "Keys", amount: 10000 }] })).rejects.toThrow(WRONG);
    await expect(createWorkOrder(t, { title: "Leak", description: null, unitId: bklUnit, location: null, priority: "LOW", reportedVia: null })).rejects.toThrow(WRONG);
    const wo = await createWorkOrder(workingIn(BKL), { title: "Leak", description: null, unitId: bklUnit, location: null, priority: "LOW", reportedVia: null });
    await expect(createExpense(t, { category: "OTHER", payee: "Plumber", description: "Fix", amount: 1000, servicePeriodStart: null, servicePeriodEnd: null, costCentre: null, evidenceNote: null, workOrderId: wo.id, staffMemberId: null }, false)).rejects.toThrow(WRONG);
    await expect(updateWorkOrder(t, wo.id, { status: "IN_PROGRESS" } as never)).rejects.toThrow(WRONG);
    const staff = await saveStaff(workingIn(BKL), null, { fullName: "Guard", position: "Security", phone: null, salaryAmount: null, startDate: null, endDate: null, notes: null });
    await expect(createTask(t, { title: "Patrol", staffMemberId: staff.id, dueDate: null, notes: null })).rejects.toThrow(WRONG);
    expect(await db.agreement.count({ where: { buildingId: TAYO } })).toBe(0);
    expect(await db.expense.count()).toBe(0);
  });

  it("refuses allocating a Bakaal Tower payment while tayo plaza is selected", async () => {
    const pay = await recordPayment(workingIn(BKL, "FINANCE", "fin-rec"), { partyId: bklTenant, method: "MPESA", reference: "CTX1", amount: 100000, receivedDate: today, evidenceNote: null });
    await verifyPayment(workingIn(BKL, "FINANCE", "fin-ver"), pay.id);
    const inv = await db.invoice.findFirstOrThrow({ where: { buildingId: BKL } });
    await expect(allocatePayment(workingIn(TAYO, "FINANCE", "fin-ver"), pay.id, [{ invoiceId: inv.id, amount: 100000 }])).rejects.toThrow(WRONG);
    expect(await db.paymentAllocation.count()).toBe(0);
  });

  it("records a payment only in the selected property, and only for an account visible there", async () => {
    await expect(recordPayment(workingIn(TAYO, "FINANCE"), { partyId: bklTenant, method: "MPESA", reference: "CTX2", amount: 1000, receivedDate: today, evidenceNote: null })).rejects.toThrow(/not found/); // in tayo plaza the Bakaal Tower account is not even visible
    await expect(recordPayment(workingIn(null, "FINANCE"), { partyId: bklTenant, method: "MPESA", reference: "CTX3", amount: 1000, receivedDate: today, evidenceNote: null })).rejects.toThrow(READ_ONLY);
    expect(await db.payment.count()).toBe(0);
  });
});

describe("decision 1 (2026-11-26): All Properties mode is read-only", () => {
  const all = (role: Actor["role"] = "ADMIN", id?: string) => workingIn(null, role, id);

  it("still allows viewing, searching, comparing, reporting and downloading across properties", async () => {
    await registerUnit(workingIn(TAYO), unit("T-9"), null);
    expect((await listUnits(all())).map((u) => u.unitNumber).sort()).toEqual(["A-1", "T-9"]);
    expect((await listParties(all())).map((p) => p.displayName)).toContain("Bakaal Tenant");
    expect((await dashboard(all())).totalUnits).toBe(2);
    expect(await listPayments(all("FINANCE"))).toBeDefined();
    expect(await listExpenses(all())).toBeDefined();
    for (const def of REPORT_DEFS) {
      if (def.key === "tenant" || def.key === "property") continue;
      const r = await runReport(all(), def.key as ReportKey, {});
      if (!("doc" in r)) throw new Error(`${def.key} did not run`);
      expect(r.doc.property?.scope).toBe("PORTFOLIO");
      expect(reportPdf(r.doc).length).toBeGreaterThan(500); // PDF download
      expect(reportXlsx(r.doc).length).toBeGreaterThan(500); // Excel download
    }
  });

  it("refuses every operational change with the standard message, and saves nothing", async () => {
    const png = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#123456" } }).png().toBuffer();
    const attempts: [string, () => Promise<unknown>][] = [
      ["create unit", () => createUnit(all("MANAGER"), unit("Z-1"))],
      ["register unit", () => registerUnit(all(), unit("Z-2"), null)],
      ["create account", () => createParty(all(), { displayName: "Z Person", phone: null, email: null, idNumber: null, notes: null })],
      ["edit account", () => updateParty(all(), bklTenant, { displayName: "Renamed", phone: "0711 100 001", email: null, idNumber: null, notes: null })],
      ["archive account", () => archiveParty(all(), bklTenant, "test")],
      ["edit unit", () => updateUnit(all(), bklUnit, unit("A-1Z"))],
      ["create agreement", () => createAgreement(all("MANAGER"), rental(bklUnit, bklTenant))],
      ["move out", async () => startMoveOut(all("MANAGER"), (await db.agreement.findFirstOrThrow({ where: { buildingId: BKL } })).id)],
      ["record payment", () => recordPayment(all("FINANCE"), { partyId: bklTenant, method: "MPESA", reference: "RO1", amount: 1000, receivedDate: today, evidenceNote: null })],
      ["issue billing", () => issueBilling(all("FINANCE"), monthStart(today))],
      ["create work order", () => createWorkOrder(all(), { title: "X", description: null, unitId: bklUnit, location: null, priority: "LOW", reportedVia: null })],
      ["record expense", () => createExpense(all(), { category: "OTHER", payee: "P", description: "D", amount: 100, servicePeriodStart: null, servicePeriodEnd: null, costCentre: null, evidenceNote: null, workOrderId: null, staffMemberId: null }, false)],
      ["record organization expense", () => createExpense(orgWide(null), { category: "OTHER", payee: "Audit", description: "D", amount: 100, servicePeriodStart: null, servicePeriodEnd: null, costCentre: null, evidenceNote: null, workOrderId: null, staffMemberId: null, organization: true }, false)],
      ["add staff", () => saveStaff(all(), null, { fullName: "Z", position: "Z", phone: null, salaryAmount: null, startDate: null, endDate: null, notes: null })],
      ["create task", () => createTask(all(), { title: "Z", staffMemberId: null, dueDate: null, notes: null })],
      ["add unit type", () => createUnitType(all(), { name: "Penthouse Z", description: null })],
      ["upload document", () => stageUpload(all(), { ownerType: "UNIT", category: "PHOTO" as never, fileName: "x.png", bytes: png })],
      ["edit property", () => updateProperty(all(), BKL, { name: "Bakaal Tower", code: "BKL-01", type: "RESIDENTIAL", address: null, city: null, country: null, description: null, contactPhone: null, contactEmail: null, managerUserId: null, currency: "KES", timezone: "Africa/Nairobi", totalUnits: 9 })],
      ["property image", () => setPropertyLogo(all(), BKL, png)],
      ["add block", () => createBlock(all(), BKL, "Block Z")],
      ["property status", () => setPropertyStatus(orgWide(null), TAYO, "INACTIVE", "test")],
    ];
    for (const [what, run] of attempts) await expect(run(), what).rejects.toThrow(READ_ONLY);
    // Approving an expense that exists (recorded in its property) is refused too.
    const e = await createExpense(workingIn(BKL, "MANAGER", "mgr-1"), { category: "OTHER", payee: "P", description: "D", amount: 100, servicePeriodStart: null, servicePeriodEnd: null, costCentre: null, evidenceNote: null, workOrderId: null, staffMemberId: null }, true);
    await expect(decideExpense(all("ADMIN", "approver"), e.id, "APPROVED", null)).rejects.toThrow(READ_ONLY);
    expect(await db.unit.count({ where: { unitNumber: { startsWith: "Z-" } } })).toBe(0);
    expect((await db.unit.findUniqueOrThrow({ where: { id: bklUnit } })).unitNumber).toBe("A-1");
    expect((await db.party.findUniqueOrThrow({ where: { id: bklTenant } })).displayName).toBe("Bakaal Tenant");
    expect(await db.payment.count()).toBe(0);
    expect(await db.block.count()).toBe(0);
    expect((await db.building.findUniqueOrThrow({ where: { id: TAYO } })).status).toBe("ACTIVE");
  });

  it("records an organization expense with a property selected (it still has no property)", async () => {
    const e = await createExpense(orgWide(TAYO), { category: "OTHER", payee: "Auditors", description: "Annual audit", amount: 50000, servicePeriodStart: null, servicePeriodEnd: null, costCentre: null, evidenceNote: null, workOrderId: null, staffMemberId: null, organization: true, allocations: [{ propertyId: BKL, amount: 25000 }, { propertyId: TAYO, amount: 25000 }] }, false);
    expect(e.buildingId).toBeNull();
  });
});

describe("decision 2 (2026-11-26): property administration respects the selected property", () => {
  const details = (name: string, code: string, totalUnits: number) => ({ name, code, type: "RESIDENTIAL" as const, address: null, city: null, country: null, description: null, contactPhone: null, contactEmail: null, managerUserId: null, currency: "KES", timezone: "Africa/Nairobi", totalUnits });
  const png = () => sharp({ create: { width: 100, height: 100, channels: 3, background: "#0c60e7" } }).png().toBuffer();

  it("with tayo plaza selected: administers tayo plaza; Bakaal Tower's administration is refused by name", async () => {
    const t = orgWide(TAYO); // property administration: organization-wide administrators
    await updateProperty(t, TAYO, details("tayo plaza", "22426272", 40));
    const blk = await createBlock(t, TAYO, "Block T");
    await setBlockActive(t, blk.id, false);
    await setPropertyLogo(t, TAYO, await png());
    expect((await db.building.findUniqueOrThrow({ where: { id: TAYO } })).totalUnits).toBe(40);
    const BKL_WRONG = /belongs to BKL-01 · Bakaal Tower/;
    await expect(updateProperty(t, BKL, details("Bakaal Tower", "BKL-01", 1))).rejects.toThrow(BKL_WRONG);
    await expect(createBlock(t, BKL, "Block X")).rejects.toThrow(BKL_WRONG);
    await expect(setPropertyLogo(t, BKL, await png())).rejects.toThrow(BKL_WRONG);
    await expect(setPropertyStatus(t, BKL, "INACTIVE", "test")).rejects.toThrow(BKL_WRONG);
    const b = await db.building.findUniqueOrThrow({ where: { id: BKL } });
    expect([b.totalUnits, b.logoKey, b.status]).toEqual([null, null, "ACTIVE"]);
  });

  it("with Bakaal Tower selected: administers Bakaal Tower; tayo plaza's is refused; a block of tayo plaza cannot be toggled", async () => {
    const k = orgWide(BKL);
    await updateProperty(k, BKL, details("Bakaal Tower", "BKL-01", 50));
    const tBlock = await createBlock(workingIn(TAYO), TAYO, "Block T2");
    await expect(setBlockActive(k, tBlock.id, false)).rejects.toThrow(/belongs to 22426272 · tayo plaza/);
    await expect(updateProperty(k, TAYO, details("tayo plaza", "22426272", 1))).rejects.toThrow(/belongs to 22426272 · tayo plaza/);
    expect((await db.building.findUniqueOrThrow({ where: { id: BKL } })).totalUnits).toBe(50);
    expect((await db.block.findUniqueOrThrow({ where: { id: tBlock.id } })).isActive).toBe(true);
  });

  it("keeps existing authorization: a user who may not reach Bakaal Tower gets 'not found'; a manager cannot change status", async () => {
    await expect(updateProperty(onlyTayo(), BKL, details("x", "BKL-01", 1))).rejects.toThrow(/not found/);
    await expect(setPropertyStatus(workingIn(TAYO, "MANAGER"), TAYO, "INACTIVE", "test")).rejects.toThrow();
  });

  it("registering a property is organization administration (allowed from All properties); the new property starts inactive", async () => {
    const p = await createProperty({ ...actor("ADMIN", "org-admin-2"), propertyIds: "ALL", propertyId: null }, details("New Place", "NEW-01", 10));
    expect(p.status).toBe("INACTIVE");
  });
});

describe("property images stay with their property (2026-11-26)", () => {
  const png = (color: string) => sharp({ create: { width: 120, height: 120, channels: 3, background: color } }).png().toBuffer();

  it("setting, replacing or removing one property's image never touches another's", async () => {
    await setPropertyLogo(orgWide(TAYO), TAYO, await png("#00aa00"));
    const tayo1 = await db.building.findUniqueOrThrow({ where: { id: TAYO } });
    expect((await db.building.findUniqueOrThrow({ where: { id: BKL } })).logoKey).toBeNull();
    await setPropertyLogo(orgWide(BKL), BKL, await png("#aa0000"));
    const bkl1 = await db.building.findUniqueOrThrow({ where: { id: BKL } });
    expect((await db.building.findUniqueOrThrow({ where: { id: TAYO } })).logoKey).toBe(tayo1.logoKey);
    await setPropertyLogo(orgWide(TAYO), TAYO, await png("#0000aa"));
    await setPropertyLogo(orgWide(TAYO), TAYO, null);
    expect((await db.building.findUniqueOrThrow({ where: { id: TAYO } })).logoKey).toBeNull();
    expect((await db.building.findUniqueOrThrow({ where: { id: BKL } })).logoKey).toBe(bkl1.logoKey);
    // And one property's image cannot be set while the other is selected, or from All properties.
    await expect(setPropertyLogo(orgWide(TAYO), BKL, await png("#123456"))).rejects.toThrow(/belongs to BKL-01/);
    await expect(setPropertyLogo(orgWide(null), TAYO, await png("#123456"))).rejects.toThrow(READ_ONLY);
  });
});
