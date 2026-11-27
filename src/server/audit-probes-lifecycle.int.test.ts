// Full-system audit probes (2026-11-26): financial and lifecycle rules attacked directly, including repeated
// and simultaneous requests. Each probe states the approved rule it checks. Test database only.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import { createAgreement, createParty, createUnit } from "@/server/services/property";
import { issueBilling } from "@/server/services/billing";
import { accountBalance, allocatePayment, recordPayment, reversePayment, verifyPayment } from "@/server/services/finance";
import { startMoveOut } from "@/server/services/move-out";
import { accountStatement } from "@/server/services/reports";
import { addMonths, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const today = todayISO();
const m1 = addMonths(monthStart(today), -2);
const m2 = addMonths(monthStart(today), -1);
const fin = (id: string) => actor("FINANCE", id);
let partyId = "";
let agreementId = "";

beforeEach(async () => {
  await resetTestData();
  await db.building.create({ data: { name: "Probe Building", code: "PRB-01" } });
  const unit = await createUnit(actor("MANAGER"), { unitNumber: "P-1", floor: null, unitType: null, notes: null });
  partyId = (await createParty(actor("ADMIN"), { displayName: "Probe Tenant", phone: null, email: null, idNumber: null, notes: null })).id;
  agreementId = (await createAgreement(actor("MANAGER"), { type: "RENTAL", unitId: unit.id, partyId, reference: null, startDate: m1, endDate: null, rentAmount: 1000000, managementFeeAmount: null, dueDay: 5, graceDays: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, notes: null })).id;
});

const pay = async (ref: string, amount: number) => {
  const p = await recordPayment(fin("rec"), { partyId, method: "MPESA", reference: ref, amount, receivedDate: today, evidenceNote: null });
  await verifyPayment(fin("ver"), p.id);
  return p.id;
};

describe("billing", () => {
  it("never bills a month twice, even when two billing runs start at the same moment", async () => {
    await Promise.allSettled([issueBilling(fin("b1"), m1), issueBilling(fin("b2"), m1)]);
    await issueBilling(fin("b3"), m1).catch(() => undefined); // a repeat afterwards
    expect(await db.billedCharge.count({ where: { agreementId, periodStart: new Date(`${m1}T00:00:00Z`) } })).toBe(1);
    expect(await db.invoice.count({ where: { agreementId, status: "ISSUED" } })).toBe(1);
  });

  it("carries unpaid rent forward in the balance while each month's invoice stays as issued", async () => {
    await issueBilling(fin("b1"), m1);
    await issueBilling(fin("b2"), m2);
    const invoices = await db.invoice.findMany({ where: { agreementId }, orderBy: { periodStart: "asc" } });
    expect(invoices.map((i) => Number(i.total))).toEqual([10000, 10000]); // history unchanged
    expect((await accountBalance(actor("ADMIN"), partyId)).outstanding).toBe(2000000); // carried forward
  });
});

describe("payments and allocation", () => {
  beforeEach(async () => {
    await issueBilling(fin("b1"), m1);
    await issueBilling(fin("b2"), m2);
  });

  it("refuses allocating more than the payment, or more than an invoice still owes", async () => {
    const p = await pay("PR-1", 500000);
    const [i1] = await db.invoice.findMany({ where: { agreementId }, orderBy: { periodStart: "asc" } });
    await expect(allocatePayment(fin("ver"), p, [{ invoiceId: i1.id, amount: 600000 }])).rejects.toThrow();
    const big = await pay("PR-2", 3000000);
    await expect(allocatePayment(fin("ver"), big, [{ invoiceId: i1.id, amount: 1500000 }])).rejects.toThrow();
    expect(await db.paymentAllocation.count()).toBe(0);
  });

  it("partial payments leave the right balance; an overpayment stays unallocated (never a negative invoice)", async () => {
    const [i1, i2] = await db.invoice.findMany({ where: { agreementId }, orderBy: { periodStart: "asc" } });
    await allocatePayment(fin("ver"), await pay("PR-3", 400000), [{ invoiceId: i1.id, amount: 400000 }]);
    await allocatePayment(fin("ver"), await pay("PR-4", 600000), [{ invoiceId: i1.id, amount: 600000 }]);
    const over = await pay("PR-5", 1500000);
    await allocatePayment(fin("ver"), over, [{ invoiceId: i2.id, amount: 1000000 }]);
    const b = await accountBalance(actor("ADMIN"), partyId);
    expect(b.outstanding).toBe(0);
    expect(b.unallocated).toBe(500000);
    const st = await accountStatement(actor("ADMIN"), partyId, m1, today);
    expect(st.closing).toBe(-500000); // credit on the account, invoices not negative
  });

  it("refuses the same allocation sent twice at the same moment (one succeeds)", async () => {
    const [i1] = await db.invoice.findMany({ where: { agreementId }, orderBy: { periodStart: "asc" } });
    const p = await pay("PR-6", 1000000);
    await Promise.allSettled([allocatePayment(fin("ver"), p, [{ invoiceId: i1.id, amount: 1000000 }]), allocatePayment(fin("ver"), p, [{ invoiceId: i1.id, amount: 1000000 }])]);
    const sum = (await db.paymentAllocation.findMany({ where: { paymentId: p, reversedAt: null } })).reduce((t, a) => t + Number(a.amount), 0);
    expect(sum).toBe(10000);
  });

  it("records a payment reference once, even when sent twice at the same moment", async () => {
    const r = await Promise.allSettled([1, 2].map(() => recordPayment(fin("rec"), { partyId, method: "MPESA", reference: "SAMEREF", amount: 1000, receivedDate: today, evidenceNote: null })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.payment.count({ where: { reference: "SAMEREF" } })).toBe(1);
  });

  it("a reversed payment frees its allocations and the balance returns", async () => {
    const [i1] = await db.invoice.findMany({ where: { agreementId }, orderBy: { periodStart: "asc" } });
    const p = await pay("PR-7", 1000000);
    await allocatePayment(fin("ver"), p, [{ invoiceId: i1.id, amount: 1000000 }]);
    expect((await accountBalance(actor("ADMIN"), partyId)).outstanding).toBe(1000000);
    await reversePayment(fin("ver"), p, "Bounced");
    expect((await accountBalance(actor("ADMIN"), partyId)).outstanding).toBe(2000000);
    expect(await db.paymentAllocation.count({ where: { paymentId: p, reversedAt: null } })).toBe(0);
  });
});

describe("move-out", () => {
  it("one open move-out per agreement: starting again (also at the same moment) returns the same move-out, never a second", async () => {
    const r = await Promise.all([startMoveOut(actor("MANAGER"), agreementId), startMoveOut(actor("MANAGER"), agreementId)]);
    const again = await startMoveOut(actor("MANAGER"), agreementId);
    expect(new Set([...r.map((m) => m.id), again.id]).size).toBe(1);
    expect(await db.moveOut.count({ where: { agreementId, status: { not: "CANCELLED" } } })).toBe(1);
  });
});
