// Property identity, report and export isolation, and duplicate prevention (2026-11-25). Two properties
// with the same unit number: every report names the right property from the database and holds only that
// property's records; the portfolio is named as such; PDF and Excel files carry the identity; duplicate
// properties and blocks are refused, also when submitted at the same time.
import { beforeEach, describe, expect, it } from "vitest";
import { inflateRawSync } from "node:zlib";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import type { Actor } from "@/server/auth/actor";
import { createAgreement, createParty, createUnit } from "@/server/services/property";
import { issueBilling } from "@/server/services/billing";
import { recordPayment, verifyPayment } from "@/server/services/finance";
import { createExpense, listExpenses } from "@/server/services/operations";
import { collectionsReport, expenseReport, occupancyReport, rentRoll } from "@/server/services/reports";
import { REPORT_DEFS, reportFilterOptions, runReport, type ReportKey } from "@/server/reports/catalog";
import { reportPdf } from "@/server/reports/pdf";
import { reportXlsx } from "@/server/reports/xlsx";
import { createBlock, createProperty } from "@/server/services/properties";
import { propertyIdentity } from "@/server/properties/identity";
import { rowPropertyLabels } from "@/server/properties/export-labels";
import { propertyTitle, reportFileName } from "@/lib/report-doc";
import { addMonths, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const today = todayISO();
const lastMonth = addMonths(monthStart(today), -1);
let A = "";
let B = "";
const inA = (role: Actor["role"] = "ADMIN", id = "admin-a"): Actor => ({ ...actor(role, id), propertyIds: "ALL", propertyId: A });
const inB = (role: Actor["role"] = "ADMIN", id = "admin-b"): Actor => ({ ...actor(role, id), propertyIds: "ALL", propertyId: B });
const portfolio = (): Actor => ({ ...actor("ADMIN", "admin-all"), propertyIds: "ALL", propertyId: null });
const rental = (unitId: string, partyId: string, rent: number) => ({ type: "RENTAL" as const, unitId, partyId, reference: null, startDate: lastMonth, endDate: null, rentAmount: rent, managementFeeAmount: null, dueDay: 5, graceDays: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, notes: null });
const party = (name: string, phone: string) => ({ displayName: name, phone, email: null, idNumber: null, notes: null });
const property = (name: string, code: string, extra: Partial<{ address: string | null; city: string | null }> = {}) => ({ name, code, type: "RESIDENTIAL" as const, address: null, city: null, country: null, description: null, contactPhone: null, contactEmail: null, managerUserId: null, currency: "KES", timezone: "Africa/Nairobi", totalUnits: null, ...extra });
const expense = (payee: string, amount: number) => ({ category: "OTHER" as const, payee, description: `Repairs by ${payee}`, amount, servicePeriodStart: today, servicePeriodEnd: today, costCentre: null, evidenceNote: null, workOrderId: null, staffMemberId: null });

/** The text of a generated PDF (its content streams, inflated when compressed). */
function pdfText(buf: Buffer): string {
  const raw = buf.toString("latin1");
  const parts = [raw];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      parts.push(inflateRawSync(Buffer.from(m[1], "latin1").subarray(2)).toString("latin1"));
    } catch {
      // not compressed
    }
  }
  return parts.join("\n");
}
const hexOf = (s: string) => Buffer.from(s, "latin1").toString("hex");
const sheetOf = (zip: Buffer) => {
  let i = 0;
  while (zip.readUInt32LE(i) === 0x04034b50) {
    const size = zip.readUInt32LE(i + 18), nameLen = zip.readUInt16LE(i + 26), extra = zip.readUInt16LE(i + 28);
    const name = zip.subarray(i + 30, i + 30 + nameLen).toString();
    if (name === "xl/worksheets/sheet1.xml") return inflateRawSync(zip.subarray(i + 30 + nameLen + extra, i + 30 + nameLen + extra + size)).toString();
    i += 30 + nameLen + extra + size;
  }
  return "";
};

beforeEach(async () => {
  await resetTestData();
  A = (await db.building.create({ data: { name: "Green Valley Apartments", code: "GVA-01", address: "Ngong Road", city: "Nairobi" } })).id;
  B = (await db.building.create({ data: { name: "Sunrise Residency", code: "SUN-02", address: "Moi Avenue", city: "Mombasa" } })).id;
  const uA = (await createUnit(inA("MANAGER"), { unitNumber: "101", floor: null, unitType: null, notes: null })).id;
  const uB = (await createUnit(inB("MANAGER"), { unitNumber: "101", floor: null, unitType: null, notes: null })).id;
  const tA = (await createParty(inA(), party("Alice Green", "0711 000 001"))).id;
  const tB = (await createParty(inB(), party("Bob Sunrise", "0711 000 002"))).id;
  await createAgreement(inA("MANAGER"), rental(uA, tA, 3000000));
  await createAgreement(inB("MANAGER"), rental(uB, tB, 5000000));
  await issueBilling(inA("FINANCE"), lastMonth);
  await issueBilling(inB("FINANCE"), lastMonth);
  const pA = await recordPayment(inA("FINANCE", "fin-a"), { partyId: tA, method: "MPESA", reference: "GVA1", amount: 1000000, receivedDate: today, evidenceNote: null });
  await verifyPayment(inA("FINANCE", "fin-a2"), pA.id);
  const pB = await recordPayment(inB("FINANCE", "fin-b"), { partyId: tB, method: "MPESA", reference: "SUN1", amount: 2000000, receivedDate: today, evidenceNote: null });
  await verifyPayment(inB("FINANCE", "fin-b2"), pB.id);
  await createExpense(inA("MANAGER"), expense("Plumber A", 11100), false);
  await createExpense(inB("MANAGER"), expense("Plumber B", 22200), false);
});

describe("property identity comes from the database", () => {
  it("names the selected property, or the portfolio", async () => {
    expect(await propertyIdentity(inA())).toMatchObject({ scope: "PROPERTY", id: A, name: "Green Valley Apartments", code: "GVA-01", address: "Ngong Road", city: "Nairobi", logoSha256: null });
    expect(await propertyIdentity(inB())).toMatchObject({ name: "Sunrise Residency", code: "SUN-02" });
    expect(await propertyIdentity(portfolio())).toMatchObject({ scope: "PORTFOLIO", count: 2 });
    // A renamed property is named by its new name at once (nothing is cached or hard-coded).
    await db.building.update({ where: { id: B }, data: { name: "Sunrise Residency II" } });
    expect((await propertyIdentity(inB())).name).toBe("Sunrise Residency II");
  });
});

describe("every catalog report names its property and holds only its data", () => {
  const keys = REPORT_DEFS.map((d) => d.key as ReportKey).filter((k) => k !== "tenant" && k !== "property");

  it.each(keys)("%s: property A, property B and the portfolio", async (key) => {
    const a = await runReport(inA(), key, {});
    const b = await runReport(inB(), key, {});
    const all = await runReport(portfolio(), key, {});
    if (!("doc" in a) || !("doc" in b) || !("doc" in all)) throw new Error(`report ${key} did not run`);
    expect(propertyTitle(a.doc.property)).toBe("GVA-01 · Green Valley Apartments");
    expect(propertyTitle(b.doc.property)).toBe("SUN-02 · Sunrise Residency");
    expect(all.doc.property).toMatchObject({ scope: "PORTFOLIO", count: 2 });
    // No record of the other property appears in the document.
    const textA = JSON.stringify(a.doc.sections);
    const textB = JSON.stringify(b.doc.sections);
    expect(textA).not.toMatch(/Bob Sunrise|SUN1|Plumber B/);
    expect(textB).not.toMatch(/Alice Green|GVA1|Plumber A/);
  });

  it("puts the identity into the PDF and Excel files and into the file name", async () => {
    const a = await runReport(inA(), "collections", {});
    if (!("doc" in a)) throw new Error("no doc");
    const pdf = pdfText(reportPdf(a.doc));
    expect(pdf.includes(hexOf("GVA-01 · Green Valley Apartments")) || pdf.includes("Green Valley Apartments")).toBe(true);
    expect(pdf.includes(hexOf("Sunrise")) || pdf.includes("Sunrise")).toBe(false);
    const sheet = sheetOf(reportXlsx(a.doc));
    // The identity block (2026-11-26 layout): name, code, location; then the report title and a Property row.
    for (const t of ["GREEN VALLEY APARTMENTS", "Property code: GVA-01", "Ngong Road, Nairobi", "COLLECTIONS REPORT", "GVA-01 · Green Valley Apartments"]) expect(sheet).toContain(t);
    expect(sheet).not.toContain("Sunrise");
    expect(reportFileName(a.doc.property, "Collections Report", "2026-11-25", "pdf")).toBe("Green-Valley-Apartments_Collections-Report_2026-11-25.pdf");
    const all = await runReport(portfolio(), "collections", {});
    if (!("doc" in all)) throw new Error("no doc");
    const allSheet = sheetOf(reportXlsx(all.doc));
    for (const t of ["BAKAAL PROPERTY PORTFOLIO", "All properties (2)", "COLLECTIONS REPORT"]) expect(allSheet).toContain(t);
    expect(allSheet).not.toContain("GREEN VALLEY APARTMENTS");
  });

  it("refuses a statement for another property's account or unit", async () => {
    const tB = (await db.party.findFirstOrThrow({ where: { displayName: "Bob Sunrise" } })).id;
    const uB = (await db.unit.findFirstOrThrow({ where: { buildingId: B } })).id;
    const limitedA: Actor = { ...actor("ADMIN", "lim-a"), propertyIds: [A], propertyId: A };
    expect(await runReport(limitedA, "tenant", { partyId: tB })).toEqual({ error: "That account was not found." });
    expect(await runReport(limitedA, "property", { unitId: uB })).toEqual({ error: "That unit was not found." });
  });

  it("scopes the report filter options to the property", async () => {
    const o = await reportFilterOptions(inA());
    expect(o.parties.map((p) => p.label)).toEqual(["Alice Green"]);
    expect(o.units.map((u) => u.label)).toEqual(["101"]);
  });
});

describe("export data (the queries behind CSV downloads)", () => {
  it("holds only the property's rows; totals match; portfolio rows name their property", async () => {
    expect((await collectionsReport(inA(), monthStart(today), today)).rows.map((r) => r.reference)).toEqual(["GVA1"]);
    expect((await collectionsReport(inB(), monthStart(today), today)).rows.map((r) => r.reference)).toEqual(["SUN1"]);
    // Drafts are not costs (the expense report counts approved/paid ones); the property's list holds its own only.
    expect((await expenseReport(inA(), monthStart(today), today)).rows.map((r) => r.payee)).not.toContain("Plumber B");
    expect((await listExpenses(inA())).map((e) => e.payee)).toEqual(["Plumber A"]);
    expect((await listExpenses(inB())).map((e) => e.payee)).toEqual(["Plumber B"]);
    expect((await rentRoll(inB(), today)).map((r) => r.rent)).toEqual([5000000]);
    const occ = await occupancyReport(portfolio(), today);
    expect(occ).toHaveLength(2);
    const labels = await rowPropertyLabels(portfolio(), "unit", occ.map((r) => r.id));
    expect([...labels.values()].sort()).toEqual(["GVA-01", "SUN-02"]);
    const all = await collectionsReport(portfolio(), monthStart(today), today);
    const payLabels = await rowPropertyLabels(portfolio(), "payment", all.rows.map((r) => r.href.replace("/payments/", "")));
    // A property-limited reader gets no label for another property's record, even if handed its id.
    expect((await rowPropertyLabels({ ...actor("ADMIN", "lim"), propertyIds: [A], propertyId: A }, "unit", occ.map((r) => r.id))).size).toBe(1);
    expect(all.rows.map((r) => `${payLabels.get(r.href.replace("/payments/", ""))}:${r.reference}`).sort()).toEqual(["GVA-01:GVA1", "SUN-02:SUN1"]);
  });
});

describe("duplicate prevention", () => {
  const admin = portfolio;

  it("refuses the same property registered twice (name, address, city), but not a similar one elsewhere", async () => {
    await expect(createProperty(admin(), property("green valley  apartments.", "GVA-09", { address: "ngong road", city: "NAIROBI" }))).rejects.toThrow(/already registered as GVA-01/);
    await expect(createProperty(admin(), property("Other", "GVA-01"))).rejects.toThrow(/already used/);
    const elsewhere = await createProperty(admin(), property("Green Valley Apartments", "GVA-03", { address: "Thika Road", city: "Nairobi" }));
    expect(elsewhere.code).toBe("GVA-03");
  });

  it("registers only one of two identical properties submitted at the same time", async () => {
    const results = await Promise.allSettled([createProperty(admin(), property("Lake View", "LKV-01")), createProperty(admin(), property("Lake View", "LKV-02"))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.building.count({ where: { name: "Lake View" } })).toBe(1);
  });

  it("refuses a duplicate block (any case), also concurrently; the same block name in another property is fine", async () => {
    await createBlock(inA(), A, "Block A");
    await expect(createBlock(inA(), A, "block a")).rejects.toThrow(/already has a block/);
    await createBlock(inB(), B, "Block A");
    await Promise.allSettled([createBlock(inA(), A, "Tower 1"), createBlock(inA(), A, "TOWER 1")]);
    expect(await db.block.count({ where: { buildingId: A, name: { equals: "tower 1", mode: "insensitive" } } })).toBe(1);
  });

  it("keeps unit numbers unique per property (101 in both is fine; a second 101 in A is refused)", async () => {
    await expect(createUnit(inA("MANAGER"), { unitNumber: " 101 ", floor: null, unitType: null, notes: null })).rejects.toThrow(/already exists/);
    expect(await db.unit.count({ where: { unitNumber: "101" } })).toBe(2);
  });

  it("refuses a payment reference used before, whichever property", async () => {
    const tB = (await db.party.findFirstOrThrow({ where: { displayName: "Bob Sunrise" } })).id;
    await expect(recordPayment(inB("FINANCE", "fin-b"), { partyId: tB, method: "MPESA", reference: "gva1", amount: 1000, receivedDate: today, evidenceNote: null })).rejects.toThrow(/already been recorded/);
  });
});
