import { describe, expect, it } from "vitest";
import { agreementDisplayStatus, finalChecklist, financialReviewSchema, handoverSchema, inspectionSchema, outstandingKeys, reasonText, sectionStatuses, type ProgressInput } from "./move-out";

const today = "2026-11-20";
const blank: ProgressInput = { status: "IN_PROGRESS", noticeDate: null, expectedDate: null, reason: null, reasonOther: null, inspection: null, handover: null, meterReadings: 0, documents: 0, openWorkOrders: 0, linkedWorkOrders: 0, outstanding: null };
const checks = { handedOver: false, keys: false, cards: false, remotes: false, belongings: false, inspection: false };

describe("date-aware agreement status", () => {
  it("follows the dates occupancy and billing use", () => {
    expect(agreementDisplayStatus({ status: "ACTIVE", endDate: null }, today)).toBe("ACTIVE");
    expect(agreementDisplayStatus({ status: "ACTIVE", endDate: "2026-12-31" }, today)).toBe("ACTIVE"); // fixed term, still running
    expect(agreementDisplayStatus({ status: "ACTIVE", endDate: "2026-11-19" }, today)).toBe("ENDED"); // expired, never formally ended
    expect(agreementDisplayStatus({ status: "ENDED", endDate: "2026-11-30" }, today)).toBe("SCHEDULED_TO_END"); // ended with a later date: still in force
    expect(agreementDisplayStatus({ status: "ENDED", endDate: today }, today)).toBe("SCHEDULED_TO_END"); // the end date itself is still in force
    expect(agreementDisplayStatus({ status: "ENDED", endDate: "2026-11-01" }, today)).toBe("ENDED");
    expect(agreementDisplayStatus({ status: "CANCELLED", endDate: "2027-01-01" }, today)).toBe("CANCELLED");
  });
});

describe("move-out reasons", () => {
  it("records the label, or the description for Other", () => {
    expect(reasonText("RELOCATING", null)).toBe("Tenant relocating");
    expect(reasonText("OTHER", "  Job transfer abroad ")).toBe("Job transfer abroad");
    expect(reasonText(null, null)).toBeNull();
    expect(reasonText("NONSENSE", null)).toBeNull();
  });
});

describe("step validation", () => {
  it("inspection: valid areas and conditions only; a damage record needs an item and a description", () => {
    const ok = { items: [{ area: "KITCHEN", item: "Sink", condition: "MINOR", notes: "chipped" }], damages: [{ item: "Sink", description: "Chipped enamel", severity: "MINOR", action: null, maintenance: true, evidenceIds: [] }], completed: true };
    expect(inspectionSchema.safeParse(ok).success).toBe(true);
    expect(inspectionSchema.safeParse({ ...ok, items: [{ ...ok.items[0], condition: "BROKEN" }] }).success).toBe(false);
    expect(inspectionSchema.safeParse({ ...ok, items: [{ ...ok.items[0], area: "GARAGE" }] }).success).toBe(false);
    expect(inspectionSchema.safeParse({ ...ok, damages: [{ ...ok.damages[0], description: "" }] }).success).toBe(false);
    expect(inspectionSchema.safeParse({ ...ok, time: "25:00" }).success).toBe(false);
  });

  it("handover: never more returned than issued; outstanding keys counted where the number issued is known", () => {
    const keys = [{ name: "Main door keys", issued: 3, returned: 2, notes: null }, { name: "Gate keys", issued: null, returned: 1, notes: null }];
    const h = handoverSchema.parse({ keys, checks, completed: false });
    expect(outstandingKeys(h)).toBe(1);
    const bad = handoverSchema.safeParse({ keys: [{ name: "Access cards", issued: 1, returned: 2, notes: null }], checks, completed: false });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].message).toMatch(/more returned \(2\) than issued \(1\)/);
  });

  it("financial review: text fields only, nothing that moves money", () => {
    expect(financialReviewSchema.parse({ notes: " Owes rent ", depositReceived: "", proposedRefund: null, proposedDeductions: undefined, deductionReason: null, depositNotes: null, reviewed: true })).toMatchObject({ notes: "Owes rent", depositReceived: null, reviewed: true });
  });
});

describe("the single form: sections and the final checklist", () => {
  it("starts with nothing recorded; only the reason is required to finalise", () => {
    expect(Object.values(sectionStatuses(blank)).every((v) => v === "OPEN")).toBe(true);
    const c = finalChecklist(blank);
    expect(c.required).toEqual(["Record the move-out reason (Move-out details)."]);
    expect(c.recommended.length).toBeGreaterThan(4);
    expect(c.recommended.join(" ")).not.toMatch(/financial review/i); // no separate financial step any more
    expect(finalChecklist({ ...blank, reason: "OTHER", reasonOther: "  " }).required).toHaveLength(1);
    expect(finalChecklist({ ...blank, reason: "MUTUAL" }).required).toEqual([]);
  });

  it("marks what needs attention: keys still out, maintenance with no work order; damage answered No counts as recorded", () => {
    const inspection = { date: null, time: null, inspector: null, tenantPresent: null, notes: null, items: [], damageFound: false, damages: [], outstanding: { maintenance: true, maintenanceNote: null, cleaning: false, other: false, otherNote: null }, completed: true };
    const s = sectionStatuses({
      ...blank,
      reason: "RELOCATING",
      inspection,
      handover: { date: null, time: null, receivedBy: null, tenantRepresentative: null, notes: null, keys: [{ name: "Main door key", issued: 2, returned: 1, notes: null }], checks, completed: true },
      meterReadings: 2,
    });
    expect(s).toMatchObject({ details: "DONE", inspection: "DONE", damage: "DONE", meters: "DONE", keys: "ATTENTION", outstanding: "ATTENTION", documents: "OPEN" });
    expect(finalChecklist({ ...blank, reason: "MUTUAL", inspection }).recommended).toContain("Maintenance is required but no work order is linked.");
    expect(sectionStatuses({ ...blank, inspection, linkedWorkOrders: 1 }).outstanding).toBe("DONE");
  });

  it("inspection: Damage found Yes needs a damage; No refuses damage records; earlier records still validate", () => {
    const base = { items: [], completed: false };
    expect(inspectionSchema.safeParse({ ...base, damageFound: true, damages: [] }).success).toBe(false);
    expect(inspectionSchema.safeParse({ ...base, damageFound: false, damages: [{ item: "Kitchen", description: "Cracked sink" }] }).success).toBe(false);
    const ok = inspectionSchema.parse({ ...base, damageFound: true, damages: [{ item: "Kitchen", description: "Cracked sink", notes: "Leaks" }] });
    expect(ok.damages[0]).toMatchObject({ severity: "MINOR", maintenance: false, evidenceIds: [], notes: "Leaks" });
    // An inspection recorded before the single form (room by room, no damageFound): still valid.
    expect(inspectionSchema.safeParse({ items: [{ area: "KITCHEN", item: "Sink", condition: "MAJOR", notes: null }], damages: [{ item: "Sink", description: "Chipped", severity: "MAJOR", action: null, maintenance: true, evidenceIds: [] }], completed: true }).success).toBe(true);
    expect(inspectionSchema.safeParse({ ...base, damageFound: null, damages: [], items: [{ area: "GENERAL", item: "Plumbing", condition: "GOOD", notes: null }] }).success).toBe(true);
  });
});
