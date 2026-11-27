// All Properties dashboard (2026-11-26 simplification). The dashboard now shows each portfolio figure once:
// this test proves that the figures it no longer repeats are the same numbers, read from the same records:
// the comparison table's totals = the portfolio dashboard (units, occupied, vacant, outstanding, and billed /
// collected for this month); verified collections exclude pending payments and net reversals; retired units
// are not counted. Test database only; fictional data. No calculation was changed by the simplification.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import type { Actor } from "@/server/auth/actor";
import { createAgreement, createParty, createUnit, retireUnit } from "@/server/services/property";
import { issueBilling } from "@/server/services/billing";
import { recordPayment, reversePayment, verifyPayment } from "@/server/services/finance";
import { dashboard } from "@/server/services/reports";
import { portfolioComparison } from "@/server/services/properties";
import { addMonths, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const today = todayISO();
let A = "";
let B = "";
const inP = (p: string, role: Actor["role"] = "ADMIN", id = `${role.toLowerCase()}-${p.slice(-4)}`): Actor => ({ ...actor(role, id), propertyIds: "ALL", propertyId: p });
const all = (): Actor => ({ ...actor("ADMIN", "portfolio"), propertyIds: "ALL", propertyId: null });
const rental = (unitId: string, partyId: string, rent: number) => ({ type: "RENTAL" as const, unitId, partyId, reference: null, startDate: addMonths(monthStart(today), -1), endDate: null, rentAmount: rent, managementFeeAmount: null, dueDay: 5, graceDays: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, notes: null });

beforeEach(async () => {
  await resetTestData();
  A = (await db.building.create({ data: { name: "Bakaal Tower", code: "BKL-01" } })).id;
  B = (await db.building.create({ data: { name: "tayo plaza", code: "22426272" } })).id;
  // A: two let units, one vacant, one retired. B: one let unit, one vacant.
  const a1 = (await createUnit(inP(A, "MANAGER"), { unitNumber: "A1", floor: null, unitType: null, notes: null })).id;
  const a2 = (await createUnit(inP(A, "MANAGER"), { unitNumber: "A2", floor: null, unitType: null, notes: null })).id;
  await createUnit(inP(A, "MANAGER"), { unitNumber: "A3", floor: null, unitType: null, notes: null });
  const a4 = (await createUnit(inP(A, "MANAGER"), { unitNumber: "A4", floor: null, unitType: null, notes: null })).id;
  await retireUnit(inP(A, "MANAGER"), a4, { reason: "REMOVED", otherReason: null, notes: null });
  const b1 = (await createUnit(inP(B, "MANAGER"), { unitNumber: "B1", floor: null, unitType: null, notes: null })).id;
  await createUnit(inP(B, "MANAGER"), { unitNumber: "B2", floor: null, unitType: null, notes: null });
  const party = async (p: string, name: string, phone: string) => (await createParty(inP(p), { displayName: name, phone, email: null, idNumber: null, notes: null })).id;
  const ta1 = await party(A, "Tenant A1", "0711 000 101");
  const ta2 = await party(A, "Tenant A2", "0711 000 102");
  const tb1 = await party(B, "Tenant B1", "0711 000 201");
  await createAgreement(inP(A, "MANAGER"), rental(a1, ta1, 2000000));
  await createAgreement(inP(A, "MANAGER"), rental(a2, ta2, 3000000));
  await createAgreement(inP(B, "MANAGER"), rental(b1, tb1, 5000000));
  // This month's and last month's rent in both properties.
  for (const m of [addMonths(monthStart(today), -1), monthStart(today)]) {
    await issueBilling(inP(A, "FINANCE"), m);
    await issueBilling(inP(B, "FINANCE"), m);
  }
  // Payments this month: A verified, A verified then reversed, B verified, B pending (not counted).
  const pay = async (p: string, partyId: string, ref: string, amount: number, verify = true) => {
    const x = await recordPayment(inP(p, "FINANCE", "rec"), { partyId, method: "MPESA", reference: ref, amount, receivedDate: today, evidenceNote: null });
    if (verify) await verifyPayment(inP(p, "FINANCE", "ver"), x.id);
    return x.id;
  };
  await pay(A, ta1, "PD-A1", 1500000);
  const rev = await pay(A, ta2, "PD-A2", 700000);
  await reversePayment(inP(A, "FINANCE", "ver"), rev, "Bounced");
  await pay(B, tb1, "PD-B1", 2500000);
  await pay(B, tb1, "PD-B2", 400000, false);
});

describe("All Properties dashboard: the figures shown once are the same numbers", () => {
  it("summary and occupancy = comparison totals; retired units are not counted", async () => {
    const d = await dashboard(all(), "month");
    const c = await portfolioComparison(all());
    const t = c.totals.find((x) => x.currency === "KES")!;
    expect([d.totalUnits, d.occupied, d.vacant, d.unavailableUnits]).toEqual([5, 3, 2, 1]);
    expect([t.units, t.occupied, t.properties]).toEqual([d.totalUnits, d.occupied, 2]);
    expect(c.rows.reduce((s, r) => s + r.vacant, 0)).toBe(d.vacant);
  });

  it("total outstanding = the sum of each property's outstanding = the comparison total", async () => {
    const d = await dashboard(all(), "month");
    const c = await portfolioComparison(all());
    const t = c.totals.find((x) => x.currency === "KES")!;
    expect(t.outstanding).toBe(d.money!.outstanding);
    expect(c.rows.reduce((s, r) => s + (r.outstanding ?? 0), 0)).toBe(d.money!.outstanding);
    // Its parts still add up (past months still owed + this month still owed).
    expect(d.money!.outstandingBroughtForward + d.money!.outstandingThisMonth).toBe(d.money!.outstanding);
  });

  it("this month: collections are verified payments less reversals, pending excluded; billed and collected match the comparison", async () => {
    const d = await dashboard(all(), "month");
    const c = await portfolioComparison(all());
    const t = c.totals.find((x) => x.currency === "KES")!;
    expect(d.money!.collected).toBe(1500000 + 2500000); // the reversed payment is netted out; the pending one is not counted
    expect(d.pendingPaymentsAmount).toBe(400000);
    expect([t.collected, t.billed]).toEqual([d.money!.collected, d.money!.billed]);
  });

  it("each property's comparison row equals that property's own dashboard", async () => {
    const c = await portfolioComparison(all());
    for (const [id, code] of [[A, "BKL-01"], [B, "22426272"]] as const) {
      const own = await dashboard(inP(id), "month");
      const row = c.rows.find((r) => r.code === code)!;
      expect([row.units, row.occupied, row.outstanding, row.collected, row.billed]).toEqual([own.totalUnits, own.occupied, own.money!.outstanding, own.money!.collected, own.money!.billed]);
    }
  });
});
