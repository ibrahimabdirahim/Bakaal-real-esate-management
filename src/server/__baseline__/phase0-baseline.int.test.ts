// TEST ONLY — Phase 0b fixed-date regression baseline (multi-property programme).
// Seeds the fixture (phase0-seed.ts) on a fixed clock, collects the outputs a multi-property change must
// not alter (dashboard, balances, statements, every catalogue report with PDF and Excel fingerprints,
// billing previews) and compares them with the recorded expected file. Runs only on the test database.
//   Compare:  npm run test:integration            (part of the normal integration suite)
//   Record:   BASELINE_RECORD=1 npm run test:integration   (only deliberately; review the diff)
// Docs: Docs/MULTI_PROPERTY_PHASE_0B_BASELINE_FIXTURES.md
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertTestDatabase, resetTestData } from "@/server/testing";
import { dashboard, accountStatement } from "@/server/services/reports";
import { accountBalance } from "@/server/services/finance";
import { previewBilling } from "@/server/services/billing";
import { REPORT_DEFS, runReport, type ReportKey } from "@/server/reports/catalog";
import { reportPdf } from "@/server/reports/pdf";
import { reportXlsx } from "@/server/reports/xlsx";
import { todayISO } from "@/lib/dates";
import { A, FIXED_TODAY, seedPhase0Baseline, startFixedClock, tick } from "./phase0-seed";

assertTestDatabase();

const EXPECTED = path.join(process.cwd(), "src/server/__baseline__/phase0-baseline.expected.json");
const RECORD = process.env.BASELINE_RECORD === "1";

/** Removes what differs between runs by design (random record ids) and nothing else. */
const CUID = /\bc[a-z0-9]{24}\b/g;
function normalize(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "string") return v.replace(CUID, "<id>");
  if (Array.isArray(v)) return v.map(normalize);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === "id" || /Ids?$/.test(k)) continue;
      out[k] = normalize(x);
    }
    return out;
  }
  return v;
}
const sha = (b: Uint8Array | Buffer) => createHash("sha256").update(b).digest("hex");

let actual: Record<string, unknown> = {};

beforeAll(async () => {
  startFixedClock();
  await resetTestData();
  const ids = await seedPhase0Baseline();
  tick();
  const parties = Object.entries(ids.parties);
  const out: Record<string, unknown> = { today: todayISO() };
  out.dashboard = normalize(await dashboard(A.admin, "month"));
  out.balances = Object.fromEntries(await Promise.all(parties.map(async ([k, id]) => [k, normalize(await accountBalance(A.admin, id))])));
  out.statements = Object.fromEntries(await Promise.all(parties.map(async ([k, id]) => [k, normalize(await accountStatement(A.admin, id, "2026-01-01", FIXED_TODAY))])));
  // Whole-building scope for every report; only the Tenant and Property statements need their account / unit.
  const common = { from: "2026-01-01", to: FIXED_TODAY, asOf: FIXED_TODAY, year: "2026" };
  const reports: Record<string, unknown> = {};
  for (const def of REPORT_DEFS) {
    const params = def.key === "tenant" ? { ...common, partyId: ids.parties.alpha } : def.key === "property" ? { ...common, unitId: ids.units.a101 } : common;
    const r = await runReport(A.admin, def.key as ReportKey, params);
    reports[def.key] = "doc" in r ? { doc: normalize(r.doc), pdfSha256: sha(reportPdf(r.doc)), xlsxSha256: sha(reportXlsx(r.doc)) } : normalize(r);
  }
  out.reports = reports;
  // May and June are already billed (shows what is skipped); July is refused as a future month (existing rule).
  const julyRefusal = await previewBilling(A.finance, "2026-07-01").then(() => "allowed", (e: Error) => e.message);
  out.billingPreview = { may: normalize(await previewBilling(A.finance, "2026-05-01")), june: normalize(await previewBilling(A.finance, "2026-06-01")), july: julyRefusal };
  actual = out;
}, 120_000);

afterAll(() => {
  vi.useRealTimers();
});

describe("Phase 0b fixed-date baseline (single building, 15 June 2026)", () => {
  it("runs on the fixed clock", () => {
    expect(actual.today).toBe(FIXED_TODAY);
  });

  it("reproduces the recorded outputs exactly", () => {
    if (RECORD || !existsSync(EXPECTED)) {
      if (!RECORD) throw new Error(`No expected file at ${EXPECTED}. Record it deliberately with BASELINE_RECORD=1.`);
      writeFileSync(EXPECTED, JSON.stringify(actual, null, 1) + "\n");
      return;
    }
    const expected = JSON.parse(readFileSync(EXPECTED, "utf8"));
    expect(JSON.parse(JSON.stringify(actual))).toEqual(expected);
  });

  it("keeps the data-independent invariants", () => {
    const d = actual.dashboard as { money: { outstanding: number } };
    const balances = Object.values(actual.balances as Record<string, { outstanding: number }>);
    const arrears = (actual.reports as Record<string, { doc: { summary: { label: string; value: number }[] } }>).arrears.doc.summary;
    const recon = (actual.reports as Record<string, { doc: { summary: { label: string; value: number }[] } }>).reconciliation.doc.summary;
    const sumOutstanding = balances.reduce((s, b) => s + b.outstanding, 0);
    expect(d.money.outstanding).toBe(sumOutstanding);
    expect(arrears.find((s) => s.label === "Outstanding")!.value).toBe(sumOutstanding);
    expect(recon.find((s) => s.label === "Not agreeing")!.value).toBe(0);
  });
});
