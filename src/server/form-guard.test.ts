// Form integrity (multi-property, 2026-11-25): a form opened for one property cannot be saved after the
// property was switched, and one submission token is saved only once.
import { describe, expect, it } from "vitest";
import { claimSubmission, DUPLICATE, settleSubmission, staleContext } from "./form-guard";
import { CONTEXT_FIELD, SUBMISSION_FIELD } from "@/lib/form-guard";
import { fileSlug, propertyTitle, reportFileName } from "@/lib/report-doc";
import { toCsvWithContext } from "@/lib/csv";
import type { Actor } from "@/server/auth/actor";

const actor = (propertyId: string | null | undefined): Actor => ({ id: "u1", email: "u@test.local", name: "U", role: "MANAGER", propertyIds: "ALL", propertyId });
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe("stale property context", () => {
  it("accepts a form saved in the context it was opened in", () => {
    expect(staleContext(actor("A"), form({ [CONTEXT_FIELD]: "A" }))).toBeNull();
    expect(staleContext(actor(null), form({ [CONTEXT_FIELD]: "ALL" }))).toBeNull();
  });
  it("refuses a form opened for property A after switching to B or to All properties", () => {
    expect(staleContext(actor("B"), form({ [CONTEXT_FIELD]: "A" }))).toMatch(/property was changed/);
    expect(staleContext(actor(null), form({ [CONTEXT_FIELD]: "A" }))).toMatch(/property was changed/);
    expect(staleContext(actor("A"), form({ [CONTEXT_FIELD]: "ALL" }))).toMatch(/property was changed/);
  });
  it("does not judge forms without the field or actors without a session context", () => {
    expect(staleContext(actor("A"), form({}))).toBeNull();
    expect(staleContext(actor(undefined), form({ [CONTEXT_FIELD]: "A" }))).toBeNull();
  });
});

describe("duplicate submission", () => {
  it("saves a token once; a repeat while saving or after saving is refused; a failed save frees it", () => {
    const f = form({ [SUBMISSION_FIELD]: "token-aaaaaaaa-1" });
    const key = claimSubmission(actor("A"), f);
    expect(typeof key).toBe("string");
    expect(claimSubmission(actor("A"), f)).toBe(DUPLICATE); // still being saved
    settleSubmission(key as string, true);
    expect(claimSubmission(actor("A"), f)).toBe(DUPLICATE); // saved already

    const g = form({ [SUBMISSION_FIELD]: "token-bbbbbbbb-2" });
    const k2 = claimSubmission(actor("A"), g);
    settleSubmission(k2 as string, false); // refused save (e.g. a validation error)
    expect(claimSubmission(actor("A"), g)).not.toBe(DUPLICATE); // may be retried
  });
  it("ignores missing or malformed tokens (no guard, nothing refused)", () => {
    expect(claimSubmission(actor("A"), form({}))).toBeNull();
    expect(claimSubmission(actor("A"), form({ [SUBMISSION_FIELD]: "" }))).toBeNull();
  });
  it("keeps tokens per user", () => {
    const f = form({ [SUBMISSION_FIELD]: "token-cccccccc-3" });
    const k = claimSubmission(actor("A"), f);
    settleSubmission(k as string, true);
    expect(claimSubmission({ ...actor("A"), id: "u2" }, f)).not.toBe(DUPLICATE);
  });
});

describe("property identity in files", () => {
  const green = { scope: "PROPERTY" as const, name: "Green Valley Apartments", code: "GVA-01", address: "Ngong Rd" };
  it("names the property, the report and the date", () => {
    expect(reportFileName(green, "Rent roll", "2026-11-25", "xlsx")).toBe("Green-Valley-Apartments_Rent-roll_2026-11-25.xlsx");
    expect(reportFileName({ scope: "PORTFOLIO", name: "All properties", code: null, address: null, count: 3 }, "Collections Report", "2026-11-25", "pdf")).toBe("All-Properties_Collections-Report_2026-11-25.pdf");
    expect(fileSlug('tayo  "plaza"/../x')).toBe("tayo-plaza-x");
    expect(fileSlug("Résidence Été")).toBe("Residence-Ete");
  });
  it("titles a property and the portfolio", () => {
    expect(propertyTitle(green)).toBe("GVA-01 · Green Valley Apartments");
    expect(propertyTitle({ scope: "PORTFOLIO", name: "All properties", code: null, address: null, count: 2 })).toBe("All properties (2)");
  });
  it("writes the property context above the CSV table", () => {
    const csv = toCsvWithContext([["Property", "GVA-01 · Green Valley Apartments"]], ["Unit"], [["101"]]);
    expect(csv.replace("﻿", "").split("\r\n").slice(0, 4)).toEqual(["Property,GVA-01 · Green Valley Apartments", "", "Unit", "101"]);
  });
});
