// Revenue streams (2026-11-26): management fees, water, garbage and rent, billed / collected / still owed,
// from the invoices, verified allocations and credit notes (the same records as statements and balances).
// Reconciles: streams + not-attributable = invoice totals and payments; dashboard billed = report billed;
// reversed and unverified payments never count; properties never mix. Test database only.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import type { Actor } from "@/server/auth/actor";
import { addAgreementCharge, createAgreement, createParty, createUnit } from "@/server/services/property";
import { issueBilling } from "@/server/services/billing";
import { allocatePayment, createCreditNote, recordPayment, reversePayment, verifyPayment } from "@/server/services/finance";
import { dashboard } from "@/server/services/reports";
import { runReport } from "@/server/reports/catalog";
import { reportPdf } from "@/server/reports/pdf";
import { reportXlsx } from "@/server/reports/xlsx";
import { streamOf } from "@/server/reports/revenue";
import { addMonths, monthStart, todayISO } from "@/lib/dates";
import type { ReportDoc } from "@/lib/report-doc";

assertTestDatabase();

const today = todayISO();
const month = monthStart(today);
const start = addMonths(month, -1);
let A = "";
let B = "";
const inP = (p: string, role: Actor["role"] = "ADMIN", id = `${role.toLowerCase()}-${p.slice(-4)}`): Actor => ({ ...actor(role, id), propertyIds: "ALL", propertyId: p });
const all = (): Actor => ({ ...actor("ADMIN", "portfolio"), propertyIds: "ALL", propertyId: null });
const terms = { reference: null, endDate: null, managementFeeAmount: null, dueDay: 5, graceDays: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, notes: null };
const ids: Record<string, string> = {};

async function run(a: Actor, key: "revenue" | "managementfees" | "water" | "garbage", p: Record<string, string> = {}): Promise<ReportDoc> {
  const r = await runReport(a, key, { from: start, to: today, ...p });
  if (!("doc" in r)) throw new Error(JSON.stringify(r));
  return r.doc;
}
const summary = (d: ReportDoc, label: string) => d.summary.find((s) => s.label === label)?.value;

beforeEach(async () => {
  await resetTestData();
  A = (await db.building.create({ data: { name: "Bakaal Tower", code: "BKL-01" } })).id;
  B = (await db.building.create({ data: { name: "tayo plaza", code: "22426272" } })).id;
  const unit = async (p: string, n: string) => (await createUnit(inP(p, "MANAGER"), { unitNumber: n, floor: null, unitType: null, notes: null })).id;
  const party = async (p: string, n: string) => (await createParty(inP(p), { displayName: n, phone: null, email: null, idNumber: null, notes: null })).id;
  // A: tenant T1 rent 10,000 + water 500 + garbage 200; owner O1 managed (fee 3,000).
  const a1 = await unit(A, "A1");
  const a2 = await unit(A, "A2");
  ids.t1 = await party(A, "Tenant One");
  ids.o1 = await party(A, "Owner One");
  const rent = await createAgreement(inP(A, "MANAGER"), { ...terms, type: "RENTAL", unitId: a1, partyId: ids.t1, startDate: start, rentAmount: 1000000 });
  await addAgreementCharge(inP(A, "MANAGER"), rent.id, { category: "SERVICE_CHARGE", description: "Water", amount: 50000, effectiveFrom: start, effectiveTo: null });
  await addAgreementCharge(inP(A, "MANAGER"), rent.id, { category: "SHARED_CHARGE", description: "Garbage collection", amount: 20000, effectiveFrom: start, effectiveTo: null });
  await createAgreement(inP(A, "MANAGER"), { ...terms, type: "OWNERSHIP", unitId: a2, partyId: ids.o1, startDate: start, rentAmount: null, purchaseDate: start, ownershipEvidence: "Sale agreement" });
  await createAgreement(inP(A, "MANAGER"), { ...terms, type: "MANAGEMENT", unitId: a2, partyId: ids.o1, startDate: start, rentAmount: null, managementFeeAmount: 300000 });
  // B: tenant T2 rent 20,000 + water 800.
  const b1 = await unit(B, "B1");
  ids.t2 = await party(B, "Tenant Two");
  const rentB = await createAgreement(inP(B, "MANAGER"), { ...terms, type: "RENTAL", unitId: b1, partyId: ids.t2, startDate: start, rentAmount: 2000000 });
  await addAgreementCharge(inP(B, "MANAGER"), rentB.id, { category: "SERVICE_CHARGE", description: "water", amount: 80000, effectiveFrom: start, effectiveTo: null });
  for (const m of [start, month]) {
    await issueBilling(inP(A, "FINANCE"), m);
    await issueBilling(inP(B, "FINANCE"), m);
  }
});

const invoicesOf = (partyId: string) => db.invoice.findMany({ where: { partyId, status: "ISSUED" }, orderBy: { periodStart: "asc" } });
const pay = async (p: string, partyId: string, ref: string, amount: number, verify = true) => {
  const x = await recordPayment(inP(p, "FINANCE", "rec"), { partyId, method: "MPESA", reference: ref, amount, receivedDate: today, evidenceNote: null });
  if (verify) await verifyPayment(inP(p, "FINANCE", "ver"), x.id);
  return x.id;
};

describe("where each stream comes from", () => {
  it("recognises water and garbage by description; a line naming both is another charge", () => {
    expect(streamOf({ category: "SERVICE_CHARGE", description: "Water" })).toBe("WATER");
    expect(streamOf({ category: "SHARED_CHARGE", description: "Garbage collection" })).toBe("GARBAGE");
    expect(streamOf({ category: "SERVICE_CHARGE", description: "Water and garbage" })).toBe("OTHER_CHARGE");
    expect(streamOf({ category: "SERVICE_CHARGE", description: "Security" })).toBe("OTHER_CHARGE");
    expect(streamOf({ category: "MANAGEMENT_FEE", description: "Management fee" })).toBe("MANAGEMENT_FEE");
    expect(streamOf({ category: "RENT", description: "Rent (water included)" })).toBe("RENT");
  });
});

describe("billed, collected and owed", () => {
  it("before any payment: everything billed is owed; nothing collected", async () => {
    const water = await run(inP(A), "water");
    expect([summary(water, "Water billed"), summary(water, "Water collected"), summary(water, "Water still owed")]).toEqual([100000, 0, 100000]);
    const fees = await run(inP(A), "managementfees");
    expect([summary(fees, "Management fees billed"), summary(fees, "Management fees collected"), summary(fees, "Management fees still owed")]).toEqual([600000, 0, 600000]);
    expect(summary(fees, "Accounts billed")).toBe(1);
  });

  it("collects exactly: paid-in-full mixed invoice, partial on a single-stream invoice; part-paid mixed invoice is not split", async () => {
    const [t1a, t1b] = await invoicesOf(ids.t1); // each: rent 10,000 + water 500 + garbage 200 = 10,700
    const [o1a] = await invoicesOf(ids.o1); // management fee 3,000
    await allocatePayment(inP(A, "FINANCE", "ver"), await pay(A, ids.t1, "R1", 1070000), [{ invoiceId: t1a.id, amount: 1070000 }]); // full
    await allocatePayment(inP(A, "FINANCE", "ver"), await pay(A, ids.t1, "R2", 500000), [{ invoiceId: t1b.id, amount: 500000 }]); // partial, mixed
    await allocatePayment(inP(A, "FINANCE", "ver"), await pay(A, ids.o1, "R3", 100000), [{ invoiceId: o1a.id, amount: 100000 }]); // partial, single stream
    const water = await run(inP(A), "water");
    expect([summary(water, "Water billed"), summary(water, "Water collected"), summary(water, "Water still owed")]).toEqual([100000, 50000, 0]);
    expect(summary(water, "Billed on part-paid mixed invoices")).toBe(50000);
    expect(water.sections[0].rows.map((r) => r.status)).toEqual(["Paid", "Not attributable"]);
    const fees = await run(inP(A), "managementfees");
    expect([summary(fees, "Management fees collected"), summary(fees, "Management fees still owed")]).toEqual([100000, 500000]);
    // The breakdown reconciles: streams + not attributable = every allocation and balance.
    const rev = await run(inP(A), "revenue");
    expect(summary(rev, "Total billed")).toBe(2 * 1070000 + 2 * 300000);
    expect(summary(rev, "Total collected")).toBe(1070000 + 500000 + 100000);
    expect(summary(rev, "Total still owed")).toBe(2 * 1070000 + 2 * 300000 - (1070000 + 500000 + 100000));
    const notAttr = rev.sections[0].rows.find((r) => String(r.stream).startsWith("Part-paid"))!;
    expect([notAttr.collected, notAttr.owed]).toEqual([500000, 570000]);
  });

  it("reversed and unverified payments never count; unallocated money is not revenue of any stream; credits are adjustments", async () => {
    const [o1a, o1b] = await invoicesOf(ids.o1);
    const p = await pay(A, ids.o1, "R4", 300000);
    await allocatePayment(inP(A, "FINANCE", "ver"), p, [{ invoiceId: o1a.id, amount: 300000 }]);
    await reversePayment(inP(A, "FINANCE", "ver"), p, "Bounced");
    await pay(A, ids.o1, "R5", 300000, false); // pending, not verified
    await pay(A, ids.o1, "R6", 999900); // verified, never allocated
    await createCreditNote(inP(A, "FINANCE", "credit"), o1b.id, 100000, "Fee waived in part");
    const fees = await run(inP(A), "managementfees");
    expect([summary(fees, "Management fees collected"), summary(fees, "Credited (adjustments)"), summary(fees, "Management fees still owed")]).toEqual([0, 100000, 500000]);
  });
});

// BBR-001 (2026-11-27): the status tells money received apart from credit notes. Each management-fee
// invoice (3,000) carries one stream, so its status is the invoice's own.
describe("collection status: payments and credit notes kept apart (BBR-001)", () => {
  const rowsOf = async (collection?: string) => (await run(inP(A), "managementfees", collection ? { collection } : {})).sections[0].rows.map((r) => [r.status, r.collected, r.outstanding]);
  const reconciles = async () => {
    const fees = await run(inP(A), "managementfees");
    const credited = Number(summary(fees, "Credited (adjustments)") ?? 0);
    expect(Number(summary(fees, "Management fees collected")) + credited + Number(summary(fees, "Management fees still owed"))).toBe(summary(fees, "Management fees billed"));
  };

  it("a credit note alone is Partially credited or Credited, never Part-paid; nothing counts as collected", async () => {
    const [o1a, o1b] = await invoicesOf(ids.o1);
    await createCreditNote(inP(A, "FINANCE", "credit"), o1a.id, 50000, "Fee reduced");
    await createCreditNote(inP(A, "FINANCE", "credit"), o1b.id, 300000, "Fee waived");
    expect(await rowsOf()).toEqual([["Partially credited", 0, 250000], ["Credited", 0, 0]]);
    expect(await rowsOf("PART")).toEqual([]); // the BBR-001 case is no longer listed as part-paid
    expect(await rowsOf("PART_CREDITED")).toEqual([["Partially credited", 0, 250000]]);
    expect(await rowsOf("CREDITED")).toEqual([["Credited", 0, 0]]);
    // Balances are unchanged by the wording: still owed 2,500 on the first invoice, nothing on the second.
    const fees = await run(inP(A), "managementfees");
    expect([summary(fees, "Management fees collected"), summary(fees, "Credited (adjustments)"), summary(fees, "Management fees still owed")]).toEqual([0, 350000, 250000]);
    await reconciles();
  });

  it("payment and credit together: Settled when nothing is owed, Part-paid while something is", async () => {
    const [o1a, o1b] = await invoicesOf(ids.o1);
    await createCreditNote(inP(A, "FINANCE", "credit"), o1a.id, 50000, "Fee reduced");
    await allocatePayment(inP(A, "FINANCE", "ver"), await pay(A, ids.o1, "S1", 250000), [{ invoiceId: o1a.id, amount: 250000 }]);
    await createCreditNote(inP(A, "FINANCE", "credit"), o1b.id, 50000, "Fee reduced");
    await allocatePayment(inP(A, "FINANCE", "ver"), await pay(A, ids.o1, "S2", 100000), [{ invoiceId: o1b.id, amount: 100000 }]);
    expect(await rowsOf()).toEqual([["Settled", 250000, 0], ["Part-paid", 100000, 150000]]);
    expect(await rowsOf("SETTLED")).toEqual([["Settled", 250000, 0]]);
    await reconciles();
  });

  it("paid in full is Paid; a reversed payment is not money received (Unpaid again); a real part-payment is Part-paid", async () => {
    const [o1a, o1b] = await invoicesOf(ids.o1);
    const p = await pay(A, ids.o1, "P1", 300000);
    await allocatePayment(inP(A, "FINANCE", "ver"), p, [{ invoiceId: o1a.id, amount: 300000 }]);
    await allocatePayment(inP(A, "FINANCE", "ver"), await pay(A, ids.o1, "P2", 300000), [{ invoiceId: o1b.id, amount: 300000 }]);
    expect(await rowsOf()).toEqual([["Paid", 300000, 0], ["Paid", 300000, 0]]);
    await reversePayment(inP(A, "FINANCE", "ver"), p, "Bounced");
    expect(await rowsOf()).toEqual([["Unpaid", 0, 300000], ["Paid", 300000, 0]]);
    await allocatePayment(inP(A, "FINANCE", "ver"), await pay(A, ids.o1, "P3", 100000), [{ invoiceId: o1a.id, amount: 100000 }]);
    expect(await rowsOf()).toEqual([["Part-paid", 100000, 200000], ["Paid", 300000, 0]]);
    await reconciles();
  });

  it("links each row from its invoice number and leaves the totals row's text cells blank (BBR-003)", async () => {
    const fees = await run(inP(A), "managementfees");
    const sec = fees.sections[0];
    expect(sec.columns.find((c) => c.link)?.key).toBe("number");
    expect(sec.columns.filter((c) => c.nowrap).map((c) => c.key)).toEqual(["number", "refs"]);
    expect(Object.entries(sec.totals!).filter(([, v]) => v === "")).toEqual([]);
    expect(sec.totals!.number).toBe("Total");
  });
});

describe("property isolation, portfolio, filters, dashboard and exports", () => {
  it("each property holds its own revenue; the portfolio adds them up by property", async () => {
    const waterA = await run(inP(A), "water");
    const waterB = await run(inP(B), "water");
    const waterAll = await run(all(), "water");
    expect([summary(waterA, "Water billed"), summary(waterB, "Water billed"), summary(waterAll, "Water billed")]).toEqual([100000, 160000, 260000]);
    expect(JSON.stringify(waterA.sections)).not.toContain("Tenant Two");
    const rev = await run(all(), "revenue");
    const byProperty = rev.sections.find((s) => s.title === "By property")!;
    expect(byProperty.rows.map((r) => [r.property, r.billed])).toEqual([["22426272 · tayo plaza", 2 * 2080000], ["BKL-01 · Bakaal Tower", 2 * 1070000 + 2 * 300000]]);
    expect(waterAll.sections[0].columns[0].key).toBe("_property"); // portfolio rows name their property
  });

  it("filters by billing period, account and collection status", async () => {
    const thisMonth = await run(inP(A), "water", { from: month, to: today });
    expect(summary(thisMonth, "Water billed")).toBe(50000);
    const one = await run(inP(A), "managementfees", { partyId: ids.o1, collection: "UNPAID" });
    expect(one.sections[0].rows).toHaveLength(2);
    expect((await run(inP(A), "managementfees", { collection: "PAID" })).sections[0].rows).toHaveLength(0);
  });

  it("agrees with the dashboard's billed figure for the month, and with its outstanding balance", async () => {
    const rev = await run(inP(A), "revenue", { from: month, to: today });
    const d = await dashboard(inP(A), "month");
    expect(summary(rev, "Total billed")).toBe(d.money!.billed);
    const ever = await run(inP(A), "revenue", { from: "2000-01-01", to: today });
    expect(summary(ever, "Total still owed")).toBe(d.money!.outstanding);
  });

  it("exports PDF and Excel with the same figures and the property's identity", async () => {
    const doc = await run(inP(A), "garbage");
    expect(summary(doc, "Garbage billed")).toBe(40000);
    expect(doc.property?.name).toBe("Bakaal Tower");
    expect(reportPdf(doc).length).toBeGreaterThan(1000);
    expect(reportXlsx(doc).length).toBeGreaterThan(1000);
  });

  it("is refused to roles without financial reports", async () => {
    await expect(runReport(inP(A, "OPERATIONS"), "water", {})).rejects.toThrow();
  });
});
