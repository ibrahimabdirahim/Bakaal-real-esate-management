// Agreement expiry and billing eligibility (2026-11-24): an agreement is billed only for whole months it
// covers (no proration: a part month is held for review), never after its end date nor before its start;
// the preview names agreements ending in the month and those that ended the month before; issuing
// recalculates on the server. Also the Agreements "Ending" filter and the dashboard count.
// Runs only against the test database (assertTestDatabase).
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, endRentalByMoveOut, resetTestData } from "@/server/testing";
import { createAccount, createUnit, listAgreements, type NewAccountInput } from "@/server/services/property";
import { issueBilling, previewBilling } from "@/server/services/billing";
import { accountBalance, createManualInvoice } from "@/server/services/finance";
import { dashboard } from "@/server/services/reports";
import { addDays, addMonths, monthEnd, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const admin = actor("ADMIN");
const manager = actor("MANAGER");
const finance = actor("FINANCE");
const today = todayISO();
const thisMonth = monthStart(today);
const A = addMonths(thisMonth, -2); // a whole past month
const B = addMonths(thisMonth, -1); // the month after it
const docs = { account: [], agreement: [], management: [] };

let n = 0;
async function tenancy(startDate: string, endDate: string | null) {
  const unit = await createUnit(manager, { unitNumber: `E-${++n}`, floor: null, unitType: null, notes: null });
  const input: NewAccountInput = {
    party: { displayName: `Tenant ${n}`, phone: null, email: null, idNumber: null, notes: null },
    accountType: "TENANT", unitId: unit.id, documents: docs,
    tenancy: { startDate, endDate, rentAmount: 2_000_000, depositAmount: null, dueDay: 5, graceDays: null, reference: null, lateFeeTerms: null, allocationTerms: null, notes: null },
  };
  const a = await createAccount(manager, input);
  return { unit, party: a.party, agreement: a.agreement };
}
const ids = (xs: { agreementId: string }[]) => xs.map((x) => x.agreementId);

beforeEach(async () => {
  await resetTestData();
  await db.building.create({ data: { name: "Expiry Building" } });
  for (const a of [admin, manager, finance]) await db.user.create({ data: { id: a.id, email: a.email, name: a.name, role: a.role, passwordHash: "x" } });
});

describe("billing eligibility follows the agreement's dates", () => {
  it("month-end, mid-month and start dates: billed only for whole months covered; ended ones listed, never billed after their end", async () => {
    const endsA = await tenancy(addMonths(A, -2), monthEnd(A)); // ends on A's last day
    const endsB = await tenancy(addMonths(A, -2), monthEnd(B)); // ends on B's last day
    const midA = await tenancy(addMonths(A, -2), addDays(A, 14)); // ends mid-A
    const startsB = await tenancy(B, null); // starts on B's first day
    const midB = await tenancy(addDays(B, 9), null); // starts mid-B

    const pa = await previewBilling(finance, A);
    expect(ids(pa.invoices).sort()).toEqual([endsA.agreement.id, endsB.agreement.id].sort());
    expect(pa.invoices.find((i) => i.agreementId === endsA.agreement.id)!.endDate).toBe(monthEnd(A)); // ends this month: last month billed
    expect(pa.exceptions.filter((e) => e.code === "PARTIAL_PERIOD").map((e) => [e.agreementId, e.endDate])).toEqual([[midA.agreement.id, addDays(A, 14)]]);
    expect([...ids(pa.invoices), ...ids(pa.exceptions)]).not.toContain(startsB.agreement.id); // not before its start

    const pb = await previewBilling(finance, B);
    expect(ids(pb.invoices).sort()).toEqual([endsB.agreement.id, startsB.agreement.id].sort());
    expect(pb.exceptions.filter((e) => e.code === "PARTIAL_PERIOD").map((e) => e.agreementId)).toEqual([midB.agreement.id]);
    expect(ids(pb.ended).sort()).toEqual([endsA.agreement.id, midA.agreement.id].sort()); // ended in A: listed, not billed
    expect(pb.ended.find((e) => e.agreementId === midA.agreement.id)!.endDate).toBe(addDays(A, 14));

    // Issuing bills exactly the eligible ones (the server recalculates), and never twice.
    await issueBilling(finance, A);
    const runB = await issueBilling(finance, B);
    expect(runB.invoices.map((i) => i.partyId).sort()).toEqual([endsB.party.id, startsB.party.id].sort());
    expect(await db.invoice.count({ where: { agreementId: { in: [endsA.agreement.id, midA.agreement.id] }, periodStart: new Date(`${B}T00:00:00Z`) } })).toBe(0);
    expect(await db.invoice.count({ where: { agreementId: midA.agreement.id } })).toBe(0); // part month: review, no invoice
    await expect(issueBilling(finance, B)).rejects.toThrow(/nothing new to invoice/);
  });

  it("a fixed term whose end date has passed is not billed after it (no automatic renewal; billing reads the dates, not the stored status)", async () => {
    const t = await tenancy(addMonths(A, -3), monthEnd(A)); // entered with its past end date
    const pb = await previewBilling(finance, B);
    expect(ids(pb.invoices)).not.toContain(t.agreement.id);
    expect(ids(pb.ended)).toEqual([t.agreement.id]);
    expect(ids((await previewBilling(finance, thisMonth)).invoices)).not.toContain(t.agreement.id);
  });

  it("selected accounts: the scope applies to the ended list too; manual rent after the end date is refused", async () => {
    const [x, y] = [await tenancy(addMonths(A, -2), monthEnd(A)), await tenancy(addMonths(A, -2), monthEnd(A))];
    const only = await previewBilling(finance, B, { partyIds: [x.party.id] });
    expect(ids(only.ended)).toEqual([x.agreement.id]);
    expect(ids(only.ended)).not.toContain(y.agreement.id);
    await expect(createManualInvoice(admin, { partyId: x.party.id, unitId: x.unit.id, agreementId: x.agreement.id, notes: null, dueDate: today, lines: [{ category: "RENT", description: "Rent", amount: 2_000_000 }], rentMonth: B }, { issue: true })).rejects.toThrow(/does not cover/);
  });

  it("the confirmation revalidates: a move-out finalised after the preview leaves the next month unbilled; money kept", async () => {
    const t = await tenancy(addMonths(A, -2), null);
    await issueBilling(finance, A);
    const before = await accountBalance(finance, t.party.id);
    const preview = await previewBilling(finance, B);
    expect(ids(preview.invoices)).toContain(t.agreement.id); // eligible when previewed
    await endRentalByMoveOut(manager, t.agreement.id, monthEnd(A), "Left at the end of A"); // ended before confirming
    await expect(issueBilling(finance, B)).rejects.toThrow(/nothing new to invoice/); // the server's own check
    expect(await db.invoice.count({ where: { agreementId: t.agreement.id } })).toBe(1); // A's invoice kept
    expect(await accountBalance(finance, t.party.id)).toEqual(before);
    expect(ids((await previewBilling(finance, B)).ended)).toEqual([t.agreement.id]);
  });
});

describe("agreement expiry visibility", () => {
  it("Ending filters (today, 7 and 30 days, ended in the last 30) by end date whatever the stored status; the dashboard counts the same", async () => {
    const todayEnd = await tenancy(addMonths(A, -1), today);
    const in5 = await tenancy(addMonths(A, -1), addDays(today, 5));
    const in20 = await tenancy(addMonths(A, -1), addDays(today, 20));
    const in40 = await tenancy(addMonths(A, -1), addDays(today, 40));
    const ended3 = await tenancy(addMonths(A, -1), addDays(today, -3));
    // A move-out finalised with a later date: stored ENDED, still ending (in force until then).
    const scheduled = await tenancy(addMonths(A, -1), null);
    await endRentalByMoveOut(manager, scheduled.agreement.id, addDays(today, 10), "Leaving next week");
    const list = async (ending: "today" | "7" | "30" | "ended") => (await listAgreements(manager, { ending })).map((a) => a.id);
    expect(await list("today")).toEqual([todayEnd.agreement.id]);
    expect(await list("7")).toEqual([todayEnd.agreement.id, in5.agreement.id]);
    expect(await list("30")).toEqual([todayEnd.agreement.id, in5.agreement.id, scheduled.agreement.id, in20.agreement.id]);
    expect(await list("ended")).toEqual([ended3.agreement.id]);
    expect(await list("30")).not.toContain(in40.agreement.id);
    const d = await dashboard(manager, "month");
    expect([d.expiringAgreements, d.expiringSoon]).toEqual([4, { week: 2, today: 1 }]);
    // The dashboard's details: the next three to end, soonest first; a move-out with a later date is "moving out".
    expect(d.expiringNext!.map((x) => [x.id, x.endDate, x.movingOut])).toEqual([
      [todayEnd.agreement.id, today, false],
      [in5.agreement.id, addDays(today, 5), false],
      [scheduled.agreement.id, addDays(today, 10), true],
    ]);
  });
});
