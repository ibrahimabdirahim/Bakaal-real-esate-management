// Billing & Payments audit (2026-11-17): every charge category billed separately and together, the
// selected-accounts and missing-configuration paths, duplicate prevention (sequential, simultaneous and
// below the application), individual (manual) invoices, every kind of payment allocation, credit notes,
// and one reconciliation of every balance figure in the application against an independent SQL sum.
// Runs only against the test database (assertTestDatabase).
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ChargeCategory } from "@/generated/prisma/enums";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import { addAgreementCharge, createAccount, createUnit, type NewAccountInput } from "@/server/services/property";
import { approvePolicy, issueBilling, previewBilling } from "@/server/services/billing";
import { proposePolicy } from "@/server/services/billing";
import { LINE_CATEGORIES, type LineCategory } from "@/server/billing/compute";
import {
  accountBalance,
  allocatePayment,
  billingSummary,
  createCreditNote,
  createManualInvoice,
  issueManualInvoice,
  listInvoices,
  listPayments,
  partyFinancialSummary,
  recordPayment,
  rejectPayment,
  reversePayment,
  verifyPayment,
} from "@/server/services/finance";
import { accountStatement, arrearsReport, collectionsReport, dashboard, financeLedger, reconciliationCheck } from "@/server/services/reports";
import { cents } from "@/server/services/common";
import { sumCents } from "@/lib/money";
import { addDays, addMonths, formatMonth, monthEnd, monthStart, todayISO, type ISODate } from "@/lib/dates";

assertTestDatabase();

const admin = actor("ADMIN");
const manager = actor("MANAGER");
const finance = actor("FINANCE");
const admin2 = actor("ADMIN", "admin-2"); // approves what admin proposes (policies need a second person)
const today = todayISO();
const thisMonth = monthStart(today);
const p1 = addMonths(thisMonth, -2); // a whole past month
const p2 = addMonths(thisMonth, -1); // the month after it
const s0 = addMonths(thisMonth, -6); // when the long-running agreements started
const noDocs = { account: [], agreement: [], management: [] };
const party = (name: string) => ({ displayName: name, phone: null, email: null, idNumber: null, notes: null });
const tenancy = (rent: number, dueDay: number | null, graceDays: number | null, start = s0, end: ISODate | null = null) => ({
  startDate: start, endDate: end, rentAmount: rent, dueDay, graceDays, reference: null, lateFeeTerms: null, allocationTerms: null, notes: null,
});
const svc = (amount: number, from = s0, to: ISODate | null = null) => ({ category: "SERVICE_CHARGE" as const, description: "Service charge", amount, effectiveFrom: from, effectiveTo: to });
const shr = (amount: number) => ({ category: "SHARED_CHARGE" as const, description: "Water share", amount, effectiveFrom: s0, effectiveTo: null });

type Fixture = Awaited<ReturnType<typeof setup>>;
let f: Fixture;

/**
 * The building used by every test (amounts in cents):
 * A tenant: rent 30,000 + service 2,000 + shared 1,500 + other 500, due day 5, grace 3 days.
 * B tenant: rent 25,000, no due day and no building policy (a missing billing configuration).
 * C owner: shared 1,200 (never rent). D managed owner: fee 5,000 + service 800. E managed owner: no fee.
 * F tenant whose agreement expired months ago. G tenant starting mid-month in p2. H tenant whose
 * service charge ends mid-month in p2. U-7 is vacant.
 */
async function setup() {
  await resetTestData();
  await db.building.create({ data: { name: "Audit Building" } });
  const u: Record<string, string> = {};
  for (const n of ["U-1", "U-2", "U-3", "U-4", "U-5", "U-6", "U-7", "U-8", "U-9"]) u[n] = (await createUnit(manager, { unitNumber: n, floor: null, unitType: null, notes: null })).id;
  const add = async (input: Omit<NewAccountInput, "documents">) => (await createAccount(admin, { ...input, documents: noDocs })).party.id;
  const A = await add({ party: party("A Tenant"), accountType: "TENANT", unitId: u["U-1"], tenancy: tenancy(3_000_000, 5, 3), charges: [svc(200_000), shr(150_000)] });
  const B = await add({ party: party("B NoDueDay"), accountType: "TENANT", unitId: u["U-2"], tenancy: tenancy(2_500_000, null, null) });
  const C = await add({ party: party("C Owner"), accountType: "OWNER", unitId: u["U-3"], ownership: { startDate: s0, purchaseDate: s0, ownershipEvidence: "Sale agreement", reference: null, dueDay: 10, notes: null }, charges: [shr(120_000)] });
  const D = await add({
    party: party("D Managed"), accountType: "MANAGED", unitId: u["U-4"],
    ownership: { startDate: s0, purchaseDate: s0, ownershipEvidence: "Sale agreement", reference: null, dueDay: null, notes: null },
    management: { startDate: s0, endDate: null, managementFeeAmount: 500_000, dueDay: 10, graceDays: null, reference: null, notes: null },
    charges: [svc(80_000)],
  });
  const E = await add({
    party: party("E NoFee"), accountType: "MANAGED", unitId: u["U-5"],
    ownership: { startDate: s0, purchaseDate: s0, ownershipEvidence: "Sale agreement", reference: null, dueDay: null, notes: null },
    management: { startDate: s0, endDate: null, managementFeeAmount: null, dueDay: 10, graceDays: null, reference: null, notes: null },
  });
  const F = await add({ party: party("F Expired"), accountType: "TENANT", unitId: u["U-6"], tenancy: tenancy(1_000_000, 5, null, addMonths(thisMonth, -10), monthEnd(addMonths(thisMonth, -4))) });
  const G = await add({ party: party("G MidMonth"), accountType: "TENANT", unitId: u["U-8"], tenancy: tenancy(1_800_000, 5, null, addDays(p2, 14)) });
  const H = await add({ party: party("H PartCharge"), accountType: "TENANT", unitId: u["U-9"], tenancy: tenancy(2_000_000, 5, null), charges: [svc(100_000, s0, addDays(p2, 14))] });
  const agA = await db.agreement.findFirstOrThrow({ where: { partyId: A, type: "RENTAL" } });
  await addAgreementCharge(manager, agA.id, { category: "OTHER", description: "Parking", amount: 50_000, effectiveFrom: s0, effectiveTo: null });
  const name = { [A]: "A", [B]: "B", [C]: "C", [D]: "D", [E]: "E", [F]: "F", [G]: "G", [H]: "H" } as Record<string, string>;
  return { u, A, B, C, D, E, F, G, H, name, agA: agA.id };
}

beforeEach(async () => {
  f = await setup();
});

/** Every issued invoice with its lines, keyed for comparison (what must never change once issued). */
async function snapshot() {
  const rows = await db.invoice.findMany({ where: { status: "ISSUED" }, include: { lines: true }, orderBy: { number: "asc" } });
  return rows.map((i) => ({ id: i.id, number: i.number, partyId: i.partyId, unitId: i.unitId, total: i.total.toString(), periodStart: i.periodStart?.toISOString() ?? null, dueDate: i.dueDate?.toISOString() ?? null, lines: i.lines.map((l) => `${l.category}:${l.amount}`).sort() }));
}
/** The invoices of one month, as { account letter: amount } (one entry per invoice). */
async function billedFor(period: ISODate, category?: LineCategory) {
  const rows = await db.invoice.findMany({ where: { periodStart: new Date(`${period}T00:00:00Z`), ...(category ? { lines: { some: { category } } } : {}) }, include: { lines: true } });
  return rows.map((i) => ({ who: f.name[i.partyId], total: cents(i.total)!, categories: [...new Set(i.lines.map((l) => l.category))].sort() }));
}
const whoTotals = (xs: { who: string; total: number }[]) => Object.fromEntries([...xs].sort((a, b) => a.who.localeCompare(b.who)).map((x) => [x.who, x.total]));

// ------------------------------------------------------------------ 1. charge categories

describe("charge categories", () => {
  it("bills exactly the categories the database defines", () => {
    expect([...LINE_CATEGORIES].sort()).toEqual(Object.values(ChargeCategory).sort());
    expect(Object.values(ChargeCategory).sort()).toEqual(["MANAGEMENT_FEE", "OTHER", "RENT", "SERVICE_CHARGE", "SHARED_CHARGE"]);
  });
});

// ------------------------------------------------------------------ 2–4. bulk and separate billing

const EXPECTED_P1: Record<LineCategory, Record<string, number>> = {
  RENT: { A: 3_000_000, H: 2_000_000 },
  SERVICE_CHARGE: { A: 200_000, D: 80_000, H: 100_000 },
  SHARED_CHARGE: { A: 150_000, C: 120_000 },
  MANAGEMENT_FEE: { D: 500_000 },
  OTHER: { A: 50_000 },
};

describe("bulk billing, one charge category at a time", () => {
  it("previews, then bills each category only to its eligible accounts with the agreed amounts", async () => {
    for (const category of LINE_CATEGORIES) {
      const before = await snapshot();
      const preview = await previewBilling(finance, p1, { categories: [category] });
      // Preview: the eligible accounts, their amounts and the total, before anything is created.
      expect(whoTotals(preview.invoices.map((i) => ({ who: f.name[i.partyId], total: i.total }))), category).toEqual(EXPECTED_P1[category]);
      expect(preview.invoices.every((i) => i.lines.every((l) => l.category === category))).toBe(true);
      expect(await snapshot()).toEqual(before); // previewing creates nothing

      const run = await issueBilling(finance, p1, { categories: [category] });
      expect(run.invoices).toHaveLength(Object.keys(EXPECTED_P1[category]).length);
      expect(run.total).toBe(sumCents(Object.values(EXPECTED_P1[category])));
      const billed = await billedFor(p1, category);
      expect(whoTotals(billed), category).toEqual(EXPECTED_P1[category]);
      expect(billed.every((b) => b.categories.length === 1 && b.categories[0] === category), `${category} invoices hold only ${category}`).toBe(true);
      // Earlier invoices are untouched by a later category's run.
      const after = await snapshot();
      expect(after.filter((i) => before.some((b) => b.id === i.id))).toEqual(before);
      // Recorded on the run: the category, and the run's own totals.
      const stored = await db.billingRun.findUniqueOrThrow({ where: { id: run.run!.id } });
      expect(stored.chargeTypes).toEqual([category]);
      expect(cents(stored.totalAmount)).toBe(run.total);
    }
    // Every account got exactly what its agreement says for p1, no more.
    const all = await billedFor(p1);
    const perAccount = (who: string) => sumCents(all.filter((b) => b.who === who).map((b) => b.total));
    expect([perAccount("A"), perAccount("C"), perAccount("D"), perAccount("H")]).toEqual([3_400_000, 120_000, 580_000, 2_100_000]);
    expect(all.some((b) => ["B", "E", "F", "G"].includes(b.who))).toBe(false);
  });

  it("explains every account left out: missing due day, missing fee, nothing of that type", async () => {
    const rent = await previewBilling(finance, p1, { categories: ["RENT"] });
    expect(rent.exceptions.map((e) => [f.name[e.partyId], e.code])).toEqual([["B", "NO_DUE_DATE"]]);
    expect(rent.exceptions[0].message).toMatch(/no due day and no approved building-wide due-day policy/);
    expect(new Set(rent.nothingToBill.map((n) => f.name[n.partyId]))).toEqual(new Set(["C", "D", "E"])); // owners: never rent
    const fee = await previewBilling(finance, p1, { categories: ["MANAGEMENT_FEE"] });
    expect(fee.reviews.map((r) => [f.name[r.partyId], r.message])).toEqual([["E", expect.stringMatching(/No management fee is recorded/)]]);
    // Expired agreements, vacant units and agreements not yet started are not candidates at all.
    const all = await previewBilling(finance, p1);
    const mentioned = new Set([...all.invoices, ...all.exceptions, ...all.nothingToBill, ...all.reviews].map((x) => f.name[x.partyId]));
    expect(mentioned.has("F") || mentioned.has("G")).toBe(false);
    expect([...all.invoices, ...all.exceptions].some((x) => x.unitNumber === "U-7")).toBe(false);
  });

  it("re-running any category, or all of them, bills nothing more and changes nothing", async () => {
    for (const category of LINE_CATEGORIES) await issueBilling(finance, p1, { categories: [category] });
    const before = await snapshot();
    const billedRows = await db.billedCharge.count();
    for (const category of LINE_CATEGORIES) await expect(issueBilling(finance, p1, { categories: [category] })).rejects.toThrow(/nothing new to invoice/);
    // A, C, D and H already billed; B (no due day) and E (no fee) held; the two ownership records have nothing to bill.
    await expect(issueBilling(finance, p1)).rejects.toThrow(/nothing new to invoice for this month: 4 already billed, 2 held for review, 2 with no charge/);
    expect(await snapshot()).toEqual(before);
    expect(await db.billedCharge.count()).toBe(billedRows);
    // One BilledCharge per recurring line, each traceable to its invoice, category and month.
    const lines = await db.invoiceLine.findMany({ where: { invoice: { kind: "RECURRING" } }, include: { invoice: true } });
    const charges = await db.billedCharge.findMany();
    expect(charges).toHaveLength(lines.length);
    for (const l of lines) {
      expect(charges.filter((c) => c.invoiceId === l.invoiceId && c.sourceId === l.sourceId && c.category === l.category && c.periodStart.getTime() === l.invoice.periodStart!.getTime())).toHaveLength(1);
    }
  });
});

describe("combined monthly billing and chosen accounts", () => {
  it("puts each agreement's charges for the month on one invoice, and holds what it must not guess", async () => {
    const run = await issueBilling(finance, p2);
    expect(whoTotals(await billedFor(p2))).toEqual({ A: 3_400_000, C: 120_000, D: 580_000 });
    const a = (await billedFor(p2)).find((b) => b.who === "A")!;
    expect(a.categories).toEqual(["OTHER", "RENT", "SERVICE_CHARGE", "SHARED_CHARGE"]);
    expect(run.total).toBe(4_100_000);
    const held = Object.fromEntries(run.preview.exceptions.map((e) => [f.name[e.partyId], e.code]));
    expect(held).toEqual({ B: "NO_DUE_DATE", G: "PARTIAL_PERIOD", H: "PARTIAL_CHARGE_PERIOD" });
    expect(run.preview.reviews.map((r) => f.name[r.partyId])).toEqual(["E"]);
    // Due date and dates on the invoice: the agreement's due day in the billed month; issued today.
    const invA = await db.invoice.findFirstOrThrow({ where: { partyId: f.A, periodStart: new Date(`${p2}T00:00:00Z`) } });
    expect([invA.dueDate?.toISOString().slice(0, 10), invA.issueDate?.toISOString().slice(0, 10), invA.periodEnd?.toISOString().slice(0, 10)]).toEqual([`${p2.slice(0, 8)}05`, today, monthEnd(p2)]);
    expect([invA.unitId, invA.agreementId, invA.kind, invA.status]).toEqual([f.u["U-1"], f.agA, "RECURRING", "ISSUED"]);
  });

  it("bills only the chosen accounts; a later run for everyone skips them", async () => {
    const chosen = await issueBilling(finance, p2, { partyIds: [f.C, f.D] });
    expect(whoTotals(await billedFor(p2))).toEqual({ C: 120_000, D: 580_000 });
    expect(chosen.preview.invoices.every((i) => [f.C, f.D].includes(i.partyId))).toBe(true);
    const rest = await issueBilling(finance, p2);
    expect(rest.alreadyBilled).toBe(2);
    expect(whoTotals(await billedFor(p2))).toEqual({ A: 3_400_000, C: 120_000, D: 580_000 });
  });

  it("bills a missing-configuration account once an approved policy supplies its due day, and only once", async () => {
    await issueBilling(finance, p2);
    const policy = await proposePolicy(admin, { key: "DEFAULT_DUE_DAY", value: "7", effectiveFrom: p1, note: "Audit" });
    await expect(issueBilling(finance, p2)).rejects.toThrow(/nothing new/); // proposed, not approved: still held
    await approvePolicy(admin2, policy.id);
    const run = await issueBilling(finance, p2);
    expect(run.invoices.map((i) => f.name[i.partyId])).toEqual(["B"]);
    const inv = await db.invoice.findFirstOrThrow({ where: { partyId: f.B } });
    expect([cents(inv.total), inv.dueDate?.toISOString().slice(0, 10), inv.notes]).toEqual([2_500_000, `${p2.slice(0, 8)}07`, expect.stringMatching(/building-wide policy/)]);
    expect(run.alreadyBilled).toBe(3);
    await expect(issueBilling(finance, p2)).rejects.toThrow(/nothing new/);
  });

  it("keeps the previous month's unpaid balances when the next month is billed", async () => {
    await issueBilling(finance, p1);
    const p1Before = (await listInvoices(finance, { from: p1, to: monthEnd(p1) })).map((i) => [i.number, i.balance]);
    const owedBefore = (await accountBalance(finance, f.A)).outstanding;
    await issueBilling(finance, p2);
    expect((await listInvoices(finance, { from: p1, to: monthEnd(p1) })).map((i) => [i.number, i.balance])).toEqual(p1Before);
    expect((await accountBalance(finance, f.A)).outstanding).toBe(owedBefore + 3_400_000);
    expect((await accountBalance(finance, f.A)).openInvoices.map((i) => i.periodStart)).toEqual([p1, p2]); // oldest first
  });
});

// ------------------------------------------------------------------ 5. duplicate prevention

describe("duplicate prevention", () => {
  it("a repeated submission (double click, refresh, retry) bills once", async () => {
    await issueBilling(finance, p2, { categories: ["RENT"] });
    await expect(issueBilling(finance, p2, { categories: ["RENT"] })).rejects.toThrow(/nothing new/);
    await expect(issueBilling(admin, p2, { categories: ["RENT"] })).rejects.toThrow(/nothing new/); // another person, same month
    // A and H: H's service charge ends mid-month, but a rent-only run does not include it, so H's rent is billed.
    expect(whoTotals(await billedFor(p2))).toEqual({ A: 3_000_000, H: 2_000_000 });
  });

  it("simultaneous identical requests bill once", async () => {
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => issueBilling(finance, p2)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected").every((r) => /nothing new/.test(String((r as PromiseRejectedResult).reason)))).toBe(true);
    expect(whoTotals(await billedFor(p2))).toEqual({ A: 3_400_000, C: 120_000, D: 580_000 });
  });

  it("simultaneous runs of different categories, or of a category and everything, never overlap", async () => {
    await Promise.allSettled([issueBilling(finance, p1, { categories: ["RENT"] }), issueBilling(admin, p1, { categories: ["SERVICE_CHARGE"] }), issueBilling(finance, p1), issueBilling(admin, p1, { categories: ["RENT", "OTHER"] })]);
    const all = await billedFor(p1);
    const perAccount = (who: string) => sumCents(all.filter((b) => b.who === who).map((b) => b.total));
    expect([perAccount("A"), perAccount("C"), perAccount("D"), perAccount("H")]).toEqual([3_400_000, 120_000, 580_000, 2_100_000]);
    const keys = (await db.billedCharge.findMany()).map((c) => `${c.agreementId}|${c.periodStart.toISOString()}|${c.sourceType}|${c.sourceId}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("the database itself refuses a second billing of the same charge for the same month", async () => {
    await issueBilling(finance, p2, { categories: ["RENT"] });
    const existing = await db.billedCharge.findFirstOrThrow();
    const copy = { agreementId: existing.agreementId, periodStart: existing.periodStart, category: existing.category, sourceType: existing.sourceType, sourceId: existing.sourceId, invoiceId: existing.invoiceId, amount: existing.amount };
    await expect(db.billedCharge.create({ data: copy })).rejects.toThrow();
    await expect(db.$executeRaw`INSERT INTO "BilledCharge" (id, "agreementId", "periodStart", category, "sourceType", "sourceId", "invoiceId", amount) VALUES ('dup-1', ${copy.agreementId}, ${copy.periodStart}, 'RENT', ${copy.sourceType}, ${copy.sourceId}, ${copy.invoiceId}, 1)`).rejects.toThrow();
    expect(await db.billedCharge.count()).toBe(2); // A's and H's rent, each once
  });

  it("billed-charge records and issued invoices cannot be edited or deleted, even directly", async () => {
    await issueBilling(finance, p2, { categories: ["RENT"] });
    const charge = await db.billedCharge.findFirstOrThrow();
    const inv = await db.invoice.findFirstOrThrow({ include: { lines: true } });
    await expect(db.billedCharge.delete({ where: { id: charge.id } })).rejects.toThrow();
    await expect(db.billedCharge.update({ where: { id: charge.id }, data: { amount: "1" } })).rejects.toThrow();
    await expect(db.invoice.update({ where: { id: inv.id }, data: { total: "1" } })).rejects.toThrow();
    await expect(db.invoiceLine.update({ where: { id: inv.lines[0].id }, data: { amount: "1" } })).rejects.toThrow();
    await expect(db.invoiceLine.create({ data: { invoiceId: inv.id, category: "OTHER", description: "x", amount: "1", sourceType: "MANUAL" } })).rejects.toThrow();
    expect(cents((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).total)).toBe(3_000_000);
  });

  it("the first invoice issued with a new account is not billed again by the monthly run", async () => {
    const r = await createAccount(admin, { party: party("New Tenant"), accountType: "TENANT", unitId: f.u["U-7"], tenancy: tenancy(900_000, 5, null, thisMonth), documents: noDocs, billNow: true });
    expect(r.firstBilling?.invoices).toHaveLength(1);
    const run = await issueBilling(finance, thisMonth).catch(() => null);
    const count = await db.invoice.count({ where: { partyId: r.party.id } });
    expect(count).toBe(1);
    if (run) expect(run.invoices.some((i) => i.partyId === r.party.id)).toBe(false);
  });
});

// ------------------------------------------------------------------ 2. individual (manual) invoices

describe("individual invoices", () => {
  it("an issued manual invoice is linked to the right account, unit and agreement, and adds to its balance", async () => {
    const before = (await accountBalance(finance, f.A)).outstanding;
    const due = addDays(today, 14);
    const inv = await createManualInvoice(admin, { partyId: f.A, unitId: f.u["U-1"], agreementId: f.agA, notes: "Key replacement", dueDate: due, lines: [{ category: "OTHER", description: "Key replacement", amount: 150_000 }] }, { issue: true });
    const stored = await db.invoice.findUniqueOrThrow({ where: { id: inv.id }, include: { lines: true } });
    expect([stored.partyId, stored.unitId, stored.agreementId, stored.kind, stored.status, stored.periodStart]).toEqual([f.A, f.u["U-1"], f.agA, "MANUAL", "ISSUED", null]);
    expect([stored.issueDate?.toISOString().slice(0, 10), stored.dueDate?.toISOString().slice(0, 10), cents(stored.total)]).toEqual([today, due, 150_000]);
    expect(stored.lines.map((l) => [l.category, cents(l.amount)])).toEqual([["OTHER", 150_000]]);
    expect((await listInvoices(finance, { partyId: f.A })).map((i) => i.id)).toContain(inv.id);
    expect((await accountBalance(finance, f.A)).outstanding).toBe(before + 150_000);
  });

  it("a draft changes no balance, cannot be issued by its creator, and is issued by another person", async () => {
    const draft = await createManualInvoice(finance, { partyId: f.C, unitId: f.u["U-3"], agreementId: null, notes: null, dueDate: addDays(today, 7), lines: [{ category: "SHARED_CHARGE", description: "Lift repair share", amount: 40_000 }] });
    expect((await accountBalance(finance, f.C)).outstanding).toBe(0);
    await expect(issueManualInvoice(finance, draft.id)).rejects.toThrow();
    await issueManualInvoice(admin, draft.id);
    expect((await accountBalance(finance, f.C)).outstanding).toBe(40_000);
  });

  it("refuses rent for an owner, a management fee for a tenant, and a unit the account has no agreement on", async () => {
    const agC = await db.agreement.findFirstOrThrow({ where: { partyId: f.C } });
    const line = (category: "RENT" | "MANAGEMENT_FEE") => [{ category, description: "x", amount: 100 }];
    await expect(createManualInvoice(admin, { partyId: f.C, unitId: f.u["U-3"], agreementId: agC.id, notes: null, dueDate: today, lines: line("RENT") }, { issue: true })).rejects.toThrow(/Rent can only be invoiced/);
    await expect(createManualInvoice(admin, { partyId: f.A, unitId: f.u["U-1"], agreementId: f.agA, notes: null, dueDate: today, lines: line("MANAGEMENT_FEE") }, { issue: true })).rejects.toThrow(/management fee can only be invoiced/);
    await expect(createManualInvoice(admin, { partyId: f.A, unitId: f.u["U-7"], agreementId: null, notes: null, dueDate: today, lines: [{ category: "OTHER", description: "x", amount: 100 }] }, { issue: true })).rejects.toThrow(/no agreement on the selected unit/);
    await expect(createManualInvoice(admin, { partyId: f.A, unitId: f.u["U-1"], agreementId: f.agA, notes: null, dueDate: addDays(today, -1), lines: [{ category: "OTHER", description: "x", amount: 100 }] }, { issue: true })).rejects.toThrow(/cannot be before the invoice date/);
    expect(await db.invoice.count()).toBe(0);
  });
});

// ------------------------------------------------------------------ 7. payments and credit notes

const pay = (partyId: string, reference: string, amount: number, allocations: { invoiceId: string; amount: number }[] = []) =>
  recordPayment(admin, { partyId, method: "MPESA", reference, amount, receivedDate: today, evidenceNote: null }, { verify: true, allocations });
const inv = async (who: string, period: ISODate, category?: LineCategory) =>
  db.invoice.findFirstOrThrow({ where: { partyId: f[who as "A"], periodStart: new Date(`${period}T00:00:00Z`), ...(category ? { lines: { some: { category } } } : {}) } });
const status = async (id: string) => (await listInvoices(finance, {})).find((i) => i.id === id)!;

describe("payments, allocation and credit notes", () => {
  beforeEach(async () => {
    for (const c of LINE_CATEGORIES) await issueBilling(finance, p1, { categories: [c] });
    await issueBilling(finance, p2);
  });

  it("full, partial, repeated and split payments give the right balance and status, never changing the invoice", async () => {
    const rent = await inv("A", p1, "RENT");
    await pay(f.A, "FULL1", 3_000_000, [{ invoiceId: rent.id, amount: 3_000_000 }]);
    expect(await status(rent.id)).toMatchObject({ balance: 0, paymentStatus: "PAID", dueState: "SETTLED" });

    const combined = await inv("A", p2);
    await pay(f.A, "PART1", 1_000_000, [{ invoiceId: combined.id, amount: 1_000_000 }]);
    expect(await status(combined.id)).toMatchObject({ allocated: 1_000_000, balance: 2_400_000, paymentStatus: "PART_PAID", dueState: "OVERDUE" });
    await pay(f.A, "PART2", 400_000, [{ invoiceId: combined.id, amount: 400_000 }]);
    expect(await status(combined.id)).toMatchObject({ allocated: 1_400_000, balance: 2_000_000, paymentStatus: "PART_PAID" });

    const service = await inv("A", p1, "SERVICE_CHARGE");
    const shared = await inv("A", p1, "SHARED_CHARGE");
    await pay(f.A, "SPLIT1", 350_000, [{ invoiceId: service.id, amount: 200_000 }, { invoiceId: shared.id, amount: 150_000 }]);
    expect([(await status(service.id)).paymentStatus, (await status(shared.id)).paymentStatus]).toEqual(["PAID", "PAID"]);

    for (const i of [rent, combined, service, shared]) expect((await db.invoice.findUniqueOrThrow({ where: { id: i.id } })).total.toString()).toBe(i.total.toString());
  });

  it("overpayment stays unallocated and visible; over-allocation and another account's invoice are refused", async () => {
    const other = await inv("A", p1, "OTHER"); // 500.00
    const p = await pay(f.A, "OVER1", 80_000, [{ invoiceId: other.id, amount: 50_000 }]);
    expect(await status(other.id)).toMatchObject({ balance: 0, paymentStatus: "PAID" });
    expect((await accountBalance(finance, f.A)).unallocated).toBe(30_000);
    await expect(allocatePayment(admin, p.id, [{ invoiceId: (await inv("A", p2)).id, amount: 30_001 }])).rejects.toThrow(/Only KES 300.00 of this payment is unallocated/);
    await expect(allocatePayment(admin, p.id, [{ invoiceId: other.id, amount: 1 }])).rejects.toThrow(/more than the KES 0.00 outstanding/);
    await expect(allocatePayment(admin, p.id, [{ invoiceId: (await inv("C", p1)).id, amount: 1 }])).rejects.toThrow(/belongs to a different account/);
    const unalloc = await pay(f.C, "UNALLOC1", 10_000);
    expect((await accountBalance(finance, f.C)).unallocated).toBe(10_000);
    expect((await accountBalance(finance, f.C)).outstanding).toBe(240_000); // unallocated money reduces no invoice
    expect(unalloc.status).toBe("VERIFIED");
  });

  it("a credit note reduces the balance (never more than is owed); pending, rejected and reversed payments do not count", async () => {
    const shared = await inv("C", p1);
    await createCreditNote(admin, shared.id, 20_000, "Agreed correction");
    expect(await status(shared.id)).toMatchObject({ credited: 20_000, balance: 100_000, paymentStatus: "PART_PAID" });
    await expect(createCreditNote(admin, shared.id, 100_001, "Too much")).rejects.toThrow(/cannot exceed the invoice's outstanding balance/);

    const pending = await recordPayment(finance, { partyId: f.C, method: "BANK", reference: "PEND1", amount: 50_000, receivedDate: today, evidenceNote: null });
    expect((await accountBalance(finance, f.C)).outstanding).toBe(220_000);
    await expect(allocatePayment(admin, pending.id, [{ invoiceId: shared.id, amount: 1 }])).rejects.toThrow(/Only a verified payment/);
    await rejectPayment(admin, pending.id, "Not received");
    const pending2 = await recordPayment(finance, { partyId: f.C, method: "BANK", reference: "PEND2", amount: 100_000, receivedDate: today, evidenceNote: null });
    await verifyPayment(admin, pending2.id);
    await allocatePayment(admin, pending2.id, [{ invoiceId: shared.id, amount: 100_000 }]);
    expect(await status(shared.id)).toMatchObject({ balance: 0, paymentStatus: "PAID" });
    await reversePayment(admin, pending2.id, "Bounced");
    expect(await status(shared.id)).toMatchObject({ allocated: 0, credited: 20_000, balance: 100_000, paymentStatus: "PART_PAID" });
  });

  it("past-due status follows the agreement's grace period; without one it is past due with grace unknown", async () => {
    expect((await status((await inv("A", p1, "RENT")).id)).dueState).toBe("OVERDUE"); // grace 3 days, long past
    expect((await status((await inv("D", p1, "MANAGEMENT_FEE")).id)).dueState).toBe("PAST_DUE_GRACE_UNKNOWN");
    const pastDue = await listInvoices(finance, { status: "PAST_DUE" });
    expect(pastDue.every((i) => i.balance > 0 && i.dueDate! < today)).toBe(true);
  });
});

// ------------------------------------------------------------------ 6, 8. reconciliation

describe("every balance figure agrees, everywhere", () => {
  it("matches an independent SQL calculation on the invoice list, accounts, statements, arrears, dashboard and reports", async () => {
    // A realistic month-end: separate and combined runs, a policy-billed account, manual invoices,
    // full / partial / split / over- / unallocated payments, a credit note, a pending, a rejected and a reversed payment.
    for (const c of LINE_CATEGORIES) await issueBilling(finance, p1, { categories: [c] });
    await issueBilling(finance, p2);
    const policy = await proposePolicy(admin, { key: "DEFAULT_DUE_DAY", value: "7", effectiveFrom: p1, note: null });
    await approvePolicy(admin2, policy.id);
    await issueBilling(finance, p1);
    await issueBilling(finance, p2);
    await createManualInvoice(admin, { partyId: f.A, unitId: f.u["U-1"], agreementId: f.agA, notes: null, dueDate: addDays(today, 10), lines: [{ category: "OTHER", description: "Key", amount: 150_000 }] }, { issue: true });
    const agG = await db.agreement.findFirstOrThrow({ where: { partyId: f.G } }); // G's part-month rent, billed manually with its month
    await createManualInvoice(admin, { partyId: f.G, unitId: f.u["U-8"], agreementId: agG.id, notes: "Part month", dueDate: addDays(today, 10), rentMonth: p2, lines: [{ category: "RENT", description: "Rent 15–end of month", amount: 1_000_000 }] }, { issue: true });
    await pay(f.A, "R1", 3_000_000, [{ invoiceId: (await inv("A", p1, "RENT")).id, amount: 3_000_000 }]);
    await pay(f.A, "R2", 1_500_000, [{ invoiceId: (await inv("A", p2)).id, amount: 1_000_000 }]); // 5,000 left unallocated
    await pay(f.D, "R3", 580_000, [{ invoiceId: (await inv("D", p1, "SERVICE_CHARGE")).id, amount: 80_000 }, { invoiceId: (await inv("D", p1, "MANAGEMENT_FEE")).id, amount: 500_000 }]);
    await createCreditNote(admin, (await inv("C", p2)).id, 20_000, "Correction");
    const bounced = await pay(f.B, "R4", 2_500_000, [{ invoiceId: (await inv("B", p1)).id, amount: 2_500_000 }]);
    await reversePayment(admin, bounced.id, "Bounced");
    await recordPayment(finance, { partyId: f.H, method: "CASH", reference: "R5", amount: 70_000, receivedDate: today, evidenceNote: null }); // pending
    const rej = await recordPayment(finance, { partyId: f.H, method: "CASH", reference: "R6", amount: 10_000, receivedDate: today, evidenceNote: null });
    await rejectPayment(admin, rej.id, "Wrong account");

    // Independent figures, straight from the tables.
    const sql = await db.$queryRaw<{ id: string; partyId: string; total: string; alloc: string; credit: string; periodStart: Date | null; issueDate: Date; dueDate: Date | null }[]>`
      SELECT i.id, i."partyId", i.total::text AS total, i."periodStart", i."issueDate", i."dueDate",
        COALESCE((SELECT SUM(a.amount) FROM "PaymentAllocation" a WHERE a."invoiceId" = i.id AND a."reversedAt" IS NULL), 0)::text AS alloc,
        COALESCE((SELECT SUM(c.amount) FROM "CreditNote" c WHERE c."invoiceId" = i.id), 0)::text AS credit
      FROM "Invoice" i WHERE i.status = 'ISSUED'`;
    const c = (s: string) => Math.round(Number(s) * 100);
    const invBal = new Map(sql.map((r) => [r.id, c(r.total) - c(r.alloc) - c(r.credit)]));
    const unallocSql = await db.$queryRaw<{ partyId: string; unalloc: string }[]>`
      SELECT p."partyId", (p.amount - COALESCE((SELECT SUM(a.amount) FROM "PaymentAllocation" a WHERE a."paymentId" = p.id AND a."reversedAt" IS NULL), 0))::text AS unalloc
      FROM "Payment" p WHERE p.status = 'VERIFIED'`;
    const owedBy = (partyId: string) => sumCents(sql.filter((r) => r.partyId === partyId).map((r) => Math.max(0, invBal.get(r.id)!)));
    const unallocBy = (partyId: string) => sumCents(unallocSql.filter((r) => r.partyId === partyId).map((r) => c(r.unalloc)));
    const totalOwed = sumCents([...invBal.values()].filter((b) => b > 0));
    const totalUnalloc = sumCents(unallocSql.map((r) => c(r.unalloc)));
    expect([...invBal.values()].every((b) => b >= 0)).toBe(true); // no invoice paid or credited beyond its amount

    // Invoice register: every invoice's figures and outstanding = total − allocated − credited.
    const register = await listInvoices(finance, {});
    for (const i of register.filter((r) => r.status === "ISSUED")) expect([i.id, i.balance, i.total - i.allocated - i.credited]).toEqual([i.id, invBal.get(i.id), invBal.get(i.id)]);

    // Each account: account page / forms, statement, arrears report, reconciliation check.
    const arrears = await arrearsReport(finance);
    const recon = await reconciliationCheck(finance);
    for (const who of ["A", "B", "C", "D", "E", "F", "G", "H"]) {
      const id = f[who as "A"];
      const bal = await accountBalance(finance, id);
      const summary = await partyFinancialSummary(id);
      const statement = await accountStatement(finance, id, "1900-01-01", today);
      expect({ who, outstanding: bal.outstanding, unallocated: bal.unallocated }).toEqual({ who, outstanding: owedBy(id), unallocated: unallocBy(id) });
      expect(summary.accountBalance).toBe(owedBy(id) - unallocBy(id));
      expect({ who, closing: statement.closing }).toEqual({ who, closing: owedBy(id) - unallocBy(id) });
      expect(sumCents(bal.openInvoices.map((i) => i.balance))).toBe(owedBy(id));
      expect(arrears.rows.find((r) => r.partyId === id)?.total ?? 0).toBe(owedBy(id));
      const row = recon.find((r) => r.partyId === id);
      if (row) expect(row.matches, `${who} reconciles`).toBe(true);
    }
    expect(recon.every((r) => r.matches)).toBe(true);

    // Building-wide: Billing & Payments cards, arrears total, dashboard, ledger, payments register, collections.
    const summaryAll = await billingSummary(finance, null);
    const dash = (await dashboard(admin)).money!;
    const pastDueSql = sumCents(sql.filter((r) => invBal.get(r.id)! > 0 && r.dueDate && r.dueDate.toISOString().slice(0, 10) < today).map((r) => invBal.get(r.id)!));
    expect([summaryAll.outstanding, arrears.grandTotal, dash.outstanding, dash.outstandingBroughtForward + dash.outstandingThisMonth]).toEqual([totalOwed, totalOwed, totalOwed, totalOwed]);
    expect([summaryAll.pastDue, dash.pastDue]).toEqual([pastDueSql, pastDueSql]);
    expect(summaryAll.unallocated).toBe(totalUnalloc);
    const payments = await listPayments(finance);
    expect(sumCents(payments.map((p) => p.unallocated))).toBe(totalUnalloc);
    const ledger = await financeLedger(finance, "1900-01-01", today);
    expect(ledger.closing).toBe(totalOwed - totalUnalloc);
    expect(ledger.notCounted.map((p) => p.status).sort()).toEqual(["PENDING", "REJECTED"]);
    const collections = await collectionsReport(finance, "1900-01-01", today);
    const verifiedSum = sumCents((await db.payment.findMany({ where: { status: "VERIFIED" } })).map((p) => cents(p.amount)!));
    expect([collections.received - collections.reversed, collections.total]).toEqual([verifiedSum, verifiedSum]);

    // Period cards: what was billed for p1, and what was paid and credited on those invoices.
    const inP1 = sql.filter((r) => r.periodStart?.toISOString().slice(0, 10) === p1);
    const p1Summary = await billingSummary(finance, { from: p1, to: monthEnd(p1) });
    expect([p1Summary.billed, p1Summary.paid, p1Summary.credited, p1Summary.invoiceCount]).toEqual([
      sumCents(inP1.map((r) => c(r.total))), sumCents(inP1.map((r) => c(r.alloc))), sumCents(inP1.map((r) => c(r.credit))), inP1.length,
    ]);
    expect(p1Summary.billed).toBe(3_400_000 + 120_000 + 580_000 + 2_100_000 + 2_500_000); // A, C, D, H and B (by policy)
    const p2Summary = await billingSummary(finance, { from: p2, to: monthEnd(p2) });
    const inP2 = sql.filter((r) => r.periodStart?.toISOString().slice(0, 10) === p2);
    expect(p2Summary.billed).toBe(sumCents(inP2.map((r) => c(r.total))));
    expect(p2Summary.billed).toBe(3_400_000 + 120_000 + 580_000 + 2_500_000 + 1_000_000); // A, C, D, B (by policy) and G's manual part-month rent
    expect(dash.rentBilled).toBe(0); // the dashboard's default period is this month: nothing billed for it here
  });
});

// ------------------------------------------------------------------ manual Rent needs a billing month (2026-11-17)

describe("manual Rent is billed once per agreement and month, like monthly billing", () => {
  const due = addDays(today, 14);
  const rentFor = (who: "A" | "H" | "F" | "G", month: ISODate | null, by = admin, issue = true, amount = 3_000_000) =>
    db.agreement.findFirstOrThrow({ where: { partyId: f[who], type: "RENTAL" }, include: { unit: true } }).then((ag) =>
      createManualInvoice(by, { partyId: f[who], unitId: ag.unitId, agreementId: ag.id, notes: null, dueDate: due, rentMonth: month, lines: [{ category: "RENT", description: "Rent", amount }] }, { issue }),
    );
  const alreadyBilled = (month: ISODate) => new RegExp(`Rent for ${formatMonth(month)} has already been billed for this agreement \\(invoice INV-`);

  it("1. a month not yet billed is accepted, recorded as billed, and then skipped by monthly billing", async () => {
    const inv = await rentFor("A", p2);
    const stored = await db.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect([stored.kind, stored.status, stored.periodStart?.toISOString().slice(0, 10), stored.periodEnd?.toISOString().slice(0, 10)]).toEqual(["MANUAL", "ISSUED", p2, monthEnd(p2)]);
    expect(await db.billedCharge.findMany({ where: { invoiceId: inv.id } })).toEqual([expect.objectContaining({ agreementId: f.agA, category: "RENT", sourceType: "AGREEMENT_RENT", sourceId: f.agA })]);
    await issueBilling(finance, p2);
    // A's monthly invoice for p2 now has its other charges only: the rent was billed by the manual invoice.
    const forA = (await billedFor(p2)).filter((b) => b.who === "A").sort((x, y) => y.total - x.total);
    expect(forA).toEqual([
      { who: "A", total: 3_000_000, categories: ["RENT"] },
      { who: "A", total: 400_000, categories: ["OTHER", "SERVICE_CHARGE", "SHARED_CHARGE"] },
    ]);
    await expect(issueBilling(finance, p2, { categories: ["RENT"], partyIds: [f.A] })).rejects.toThrow(/nothing new.*1 already billed/);
  });

  it("2–4. refused after monthly billing of rent: rent-only run, combined run, or the account's first invoice", async () => {
    await issueBilling(finance, p1, { categories: ["RENT"] });
    await expect(rentFor("A", p1)).rejects.toThrow(alreadyBilled(p1));
    await issueBilling(finance, p2);
    await expect(rentFor("A", p2)).rejects.toThrow(alreadyBilled(p2));
    const r = await createAccount(admin, { party: party("First Invoice"), accountType: "TENANT", unitId: f.u["U-7"], tenancy: tenancy(900_000, 5, null, thisMonth), documents: noDocs, billNow: true });
    const ag = await db.agreement.findFirstOrThrow({ where: { partyId: r.party.id } });
    await expect(createManualInvoice(admin, { partyId: r.party.id, unitId: f.u["U-7"], agreementId: ag.id, notes: null, dueDate: due, rentMonth: thisMonth, lines: [{ category: "RENT", description: "Rent", amount: 900_000 }] }, { issue: true })).rejects.toThrow(alreadyBilled(thisMonth));
  });

  it("3. billing another category first does not block rent; billing rent does not block another category", async () => {
    await issueBilling(finance, p1, { categories: ["SERVICE_CHARGE"] });
    await rentFor("A", p1);
    const run = await issueBilling(finance, p1, { categories: ["RENT", "SHARED_CHARGE"] });
    expect(run.invoices.filter((i) => i.partyId === f.A).map((i) => i.total)).toEqual([150_000]); // shared only for A
  });

  it("5–6. a repeated or simultaneous submission bills the month's rent once", async () => {
    await rentFor("A", p2);
    await expect(rentFor("A", p2)).rejects.toThrow(alreadyBilled(p2));
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => rentFor("H", p2, admin, true, 2_000_000)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results.filter((x) => x.status === "rejected")) expect(String((r as PromiseRejectedResult).reason)).toMatch(alreadyBilled(p2));
    // A manual invoice and a billing run at the same moment: the rent is billed by exactly one of them.
    const agH = await db.agreement.findFirstOrThrow({ where: { partyId: f.H, type: "RENTAL" } });
    await Promise.allSettled([rentFor("H", p1, admin, true, 2_000_000), issueBilling(finance, p1, { categories: ["RENT"] })]);
    expect(await db.billedCharge.count({ where: { agreementId: agH.id, periodStart: new Date(`${p1}T00:00:00Z`), sourceType: "AGREEMENT_RENT" } })).toBe(1);
    expect(await db.invoiceLine.count({ where: { category: "RENT", invoice: { partyId: f.H, status: "ISSUED", periodStart: new Date(`${p1}T00:00:00Z`) } } })).toBe(1);
    expect(await db.invoice.count({ where: { partyId: f.H, status: "ISSUED" } })).toBe(2); // p2 and p1, once each
  });

  it("7–10. service, shared, management-fee and one-off charges need no month and are not blocked", async () => {
    for (const c of LINE_CATEGORIES) await issueBilling(finance, p1, { categories: [c] }); // every recurring charge of p1 billed
    const agC = await db.agreement.findFirstOrThrow({ where: { partyId: f.C } });
    const agD = await db.agreement.findFirstOrThrow({ where: { partyId: f.D, type: "MANAGEMENT" } });
    const made = await Promise.all([
      createManualInvoice(admin, { partyId: f.A, unitId: f.u["U-1"], agreementId: f.agA, notes: null, dueDate: due, lines: [{ category: "SERVICE_CHARGE", description: "Extra cleaning", amount: 30_000 }] }, { issue: true }),
      createManualInvoice(admin, { partyId: f.C, unitId: f.u["U-3"], agreementId: agC.id, notes: null, dueDate: due, lines: [{ category: "SHARED_CHARGE", description: "Lift repair share", amount: 40_000 }] }, { issue: true }),
      createManualInvoice(admin, { partyId: f.D, unitId: f.u["U-4"], agreementId: agD.id, notes: null, dueDate: due, lines: [{ category: "MANAGEMENT_FEE", description: "Letting fee", amount: 50_000 }] }, { issue: true }),
      createManualInvoice(admin, { partyId: f.A, unitId: f.u["U-1"], agreementId: null, notes: null, dueDate: due, lines: [{ category: "OTHER", description: "Key replacement", amount: 15_000 }] }, { issue: true }),
    ]);
    expect(made.every((i) => i.status === "ISSUED")).toBe(true);
    const stored = await db.invoice.findMany({ where: { id: { in: made.map((i) => i.id) } }, include: { billedCharges: true } });
    expect(stored.every((i) => i.periodStart === null && i.billedCharges.length === 0)).toBe(true); // no month, not "billed charges"
  });

  it("11. final settlements: an ended agreement's last month, or a part month the monthly run held, can be billed once", async () => {
    const lastMonthOfF = addMonths(thisMonth, -4);
    await rentFor("F", lastMonthOfF, admin, true, 1_000_000);
    await expect(rentFor("F", thisMonth, admin, true, 1_000_000)).rejects.toThrow(/does not cover/); // after it ended
    await createManualInvoice(admin, { partyId: f.F, unitId: f.u["U-6"], agreementId: null, notes: "Final settlement", dueDate: due, lines: [{ category: "OTHER", description: "Damage repair", amount: 70_000 }] }, { issue: true });
    // G started mid-month in p2: monthly billing holds it, a reviewed part-month rent is billed manually, once.
    expect((await previewBilling(finance, p2)).exceptions.find((e) => e.partyId === f.G)?.code).toBe("PARTIAL_PERIOD");
    await rentFor("G", p2, admin, true, 1_000_000);
    expect((await previewBilling(finance, p2)).exceptions.find((e) => e.partyId === f.G)?.code).toBe("ALREADY_INVOICED");
    await expect(rentFor("G", p2, admin, true, 1_000_000)).rejects.toThrow(alreadyBilled(p2));
  });

  it("12. refused attempts change nothing already issued", async () => {
    await issueBilling(finance, p1);
    const before = await snapshot();
    const billedRows = await db.billedCharge.count();
    await expect(rentFor("A", p1)).rejects.toThrow(alreadyBilled(p1));
    await expect(rentFor("A", null)).rejects.toThrow(/Choose the billing month/);
    expect(await snapshot()).toEqual(before);
    expect(await db.billedCharge.count()).toBe(billedRows);
    expect(await db.invoice.count({ where: { status: "DRAFT" } })).toBe(0);
  });

  it("13. a Rent line needs one valid, non-future month; two Rent lines on one invoice are refused", async () => {
    await expect(rentFor("A", null)).rejects.toThrow(/Choose the billing month for the Rent line/);
    await expect(rentFor("A", `${p2.slice(0, 8)}15`)).rejects.toThrow(/Choose the billing month/);
    await expect(rentFor("A", addMonths(thisMonth, 1))).rejects.toThrow(/Future months cannot be billed in advance/);
    await expect(createManualInvoice(admin, { partyId: f.A, unitId: f.u["U-1"], agreementId: f.agA, notes: null, dueDate: due, rentMonth: p2, lines: [{ category: "RENT", description: "Rent", amount: 100 }, { category: "RENT", description: "Rent again", amount: 100 }] }, { issue: true })).rejects.toThrow(/one Rent line per invoice/);
    expect(await db.invoice.count()).toBe(0);
  });

  it("14. each agreement and month is judged on its own", async () => {
    await issueBilling(finance, p1, { categories: ["RENT"], partyIds: [f.A] });
    await rentFor("A", p2); // A, another month
    await rentFor("H", p1, admin, true, 2_000_000); // another agreement, the same month
    await expect(rentFor("A", p1)).rejects.toThrow(alreadyBilled(p1));
    expect(await db.billedCharge.count({ where: { sourceType: "AGREEMENT_RENT" } })).toBe(3);
  });

  it("drafts: a draft bills nothing until issued, and is refused at issue if the month was billed meanwhile", async () => {
    const draft = await rentFor("A", p2, finance, false);
    expect(await db.billedCharge.count()).toBe(0);
    expect((await accountBalance(finance, f.A)).outstanding).toBe(0);
    await issueBilling(finance, p2, { categories: ["RENT"] });
    await expect(issueManualInvoice(admin, draft.id)).rejects.toThrow(alreadyBilled(p2));
    expect((await db.invoice.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("DRAFT");
    // Two drafts for an unbilled month: the first issued wins, the second is refused.
    const d1 = await rentFor("A", p1, finance, false);
    const d2 = await rentFor("A", p1, finance, false);
    await issueManualInvoice(admin, d1.id);
    await expect(issueManualInvoice(admin, d2.id)).rejects.toThrow(alreadyBilled(p1));
  });

  it("a draft saved before billing months were required cannot be issued with Rent", async () => {
    const old = await db.invoice.create({
      data: { buildingId: (await db.building.findFirstOrThrow()).id, partyId: f.A, unitId: f.u["U-1"], agreementId: f.agA, kind: "MANUAL", status: "DRAFT", dueDate: new Date(`${due}T00:00:00Z`), total: "300.00", createdById: finance.id, lines: { create: [{ category: "RENT", description: "Rent", amount: "300.00", sourceType: "MANUAL" }] } },
    });
    await expect(issueManualInvoice(admin, old.id)).rejects.toThrow(/no billing month .* Discard it and create the invoice again/);
  });

  it("the database refuses a second rent for the same agreement and month even if every check were bypassed", async () => {
    const inv = await rentFor("A", p2);
    const row = await db.billedCharge.findFirstOrThrow({ where: { invoiceId: inv.id } });
    await expect(db.billedCharge.create({ data: { agreementId: row.agreementId, periodStart: row.periodStart, category: "RENT", sourceType: "AGREEMENT_RENT", sourceId: row.sourceId, invoiceId: inv.id, amount: "1.00" } })).rejects.toThrow();
    await expect(db.billedCharge.delete({ where: { id: row.id } })).rejects.toThrow();
  });
});
