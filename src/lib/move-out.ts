// Tenant move-out (2026-11-20): the shared vocabulary, the validation of each step's details, the
// progress of the seven steps and the date-aware agreement status. Pure: used by the server and pages.
import { z } from "zod";
import type { ISODate } from "@/lib/dates";

export const MOVE_OUT_REASONS = {
  RELOCATING: "Tenant relocating",
  LEASE_EXPIRED: "Lease expiration",
  TENANT_REQUEST: "Tenant requested termination",
  MUTUAL: "Mutual agreement",
  NON_RENEWAL: "Non-renewal",
  OWNER_REQUEST: "Property owner request",
  OTHER: "Other",
} as const;
export type MoveOutReason = keyof typeof MOVE_OUT_REASONS;

/** The reason as recorded on the agreement when it is ended: the label, or the description for Other. */
export const reasonText = (reason: string | null, other: string | null) =>
  reason === "OTHER" ? (other?.trim() || "Other") : (MOVE_OUT_REASONS[reason as MoveOutReason] ?? null);

/** Why an in-progress move-out was cancelled (2026-11-23). Other needs a description. */
export const CANCEL_REASONS = {
  IN_ERROR: "Move-out initiated in error",
  CHANGED_PLANS: "Tenant changed plans",
  NOTICE_WITHDRAWN: "Tenant withdrew the notice",
  WRONG_RECORD: "Wrong tenant or agreement selected",
  OTHER: "Other",
} as const;
export type CancelReason = keyof typeof CANCEL_REASONS;
export const cancelReasonText = (reason: string | null, other: string | null) =>
  reason === "OTHER" ? (other?.trim() || "Other") : (CANCEL_REASONS[reason as CancelReason] ?? null);

export const MOVE_OUT_STATUS_LABELS = { IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled" } as const;

/**
 * Inspection checklist areas. GENERAL is the compact checklist of the single move-out form (2026-11-23);
 * the room-by-room areas are kept so earlier inspections still read (and validate) as recorded.
 */
export const INSPECTION_AREAS = {
  GENERAL: { label: "Property", items: ["Walls", "Floors", "Doors and locks", "Windows", "Plumbing", "Electrical", "Kitchen", "Bathroom", "Other areas"] },
  LIVING: { label: "Living room", items: ["Walls", "Floor", "Doors", "Windows", "Electrical fixtures", "Lighting", "General cleanliness"] },
  BEDROOM: { label: "Bedroom", items: ["Walls", "Floor", "Doors", "Windows", "Fixtures", "Wardrobes", "General cleanliness"] },
  KITCHEN: { label: "Kitchen", items: ["Cabinets", "Sink", "Plumbing", "Appliances", "Walls", "Floor", "General cleanliness"] },
  BATHROOM: { label: "Bathroom", items: ["Toilet", "Sink", "Shower", "Plumbing", "Tiles", "Doors", "General cleanliness"] },
  OTHER: { label: "Other areas", items: ["Balcony", "Hallways", "Other areas"] },
} as const;
export type InspectionArea = keyof typeof INSPECTION_AREAS;

export const CONDITIONS = { GOOD: "Good", MINOR: "Minor damage", MAJOR: "Major damage", NA: "Not applicable" } as const;
export const SEVERITIES = { MINOR: "Minor", MAJOR: "Major" } as const;
export const METER_TYPES = { ELECTRICITY: "Electricity", WATER: "Water", OTHER: "Other" } as const;
export type MeterType = keyof typeof METER_TYPES;

export const HANDOVER_CHECKS = {
  handedOver: "Property physically handed over",
  keys: "Keys received",
  cards: "Access cards received",
  remotes: "Remote controls received",
  belongings: "Tenant belongings removed",
  inspection: "Inspection completed",
} as const;
export type HandoverCheck = keyof typeof HANDOVER_CHECKS;

export const READINESS = {
  READY: "Ready",
  INSPECTION_PENDING: "Inspection pending",
  MAINTENANCE_REQUIRED: "Maintenance required",
  CLEANING_REQUIRED: "Cleaning required",
} as const;
export type Readiness = keyof typeof READINESS;

// ---------------------------------------------------------------- the details each step records (validated on the server)

const text = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => v || null);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date.");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a valid time.").nullable().optional().transform((v) => v || null);
const conditionKeys = Object.keys(CONDITIONS) as [keyof typeof CONDITIONS, ...(keyof typeof CONDITIONS)[]];

/** Outstanding items after the tenant leaves (unit readiness); recorded only, no work order is opened by it. */
export const outstandingSchema = z.object({
  maintenance: z.boolean(),
  maintenanceNote: text(500),
  cleaning: z.boolean(),
  other: z.boolean(),
  otherNote: text(500),
});
export type Outstanding = z.output<typeof outstandingSchema>;

export const inspectionSchema = z.object({
  date: isoDay.nullable().optional().transform((v) => v || null),
  time,
  inspector: text(120),
  tenantPresent: z.boolean().nullable().optional().transform((v) => v ?? null),
  notes: text(2000),
  items: z
    .array(
      z.object({
        area: z.enum(Object.keys(INSPECTION_AREAS) as [InspectionArea, ...InspectionArea[]]),
        item: z.string().trim().min(1).max(60),
        condition: z.enum(conditionKeys).nullable(),
        notes: text(500),
      }),
    )
    .max(80),
  /** Damage found? (single form): false hides and clears the damage records; null = not answered (earlier records). */
  damageFound: z.boolean().nullable().optional().transform((v) => v ?? null),
  damages: z
    .array(
      z.object({
        /** Where the damage is (the single form's "Location"; earlier records named the damaged item). */
        item: z.string().trim().min(1, "Give the location of each damage.").max(120),
        description: z.string().trim().min(3, "Describe the damage.").max(1000),
        severity: z.enum(["MINOR", "MAJOR"]).default("MINOR"),
        action: text(500),
        notes: text(1000),
        maintenance: z.boolean().default(false),
        /** Uploaded photos of this damage (documents of this move-out). */
        evidenceIds: z.array(z.string().max(40)).max(10).default([]),
      }),
    )
    .max(40),
  outstanding: outstandingSchema.nullable().optional().transform((v) => v ?? null),
  completed: z.boolean(),
}).superRefine((i, ctx) => {
  if (i.damageFound === true && i.damages.length === 0) ctx.addIssue({ code: "custom", path: ["damages"], message: "Damage found: describe at least one damage, or choose No." });
  if (i.damageFound === false && i.damages.length > 0) ctx.addIssue({ code: "custom", path: ["damages"], message: "No damage found, but damage records were sent." });
});
export type Inspection = z.output<typeof inspectionSchema>;

export const handoverSchema = z
  .object({
    date: isoDay.nullable().optional().transform((v) => v || null),
    time,
    receivedBy: text(120),
    tenantRepresentative: text(120),
    notes: text(2000),
    keys: z
      .array(
        z.object({
          name: z.string().trim().min(1, "Name each key or access item.").max(80),
          issued: z.number().int().min(0).max(999).nullable(),
          returned: z.number().int().min(0).max(999),
          notes: text(300),
        }),
      )
      .max(30),
    checks: z.object(Object.fromEntries(Object.keys(HANDOVER_CHECKS).map((k) => [k, z.boolean().default(false)])) as Record<HandoverCheck, z.ZodDefault<z.ZodBoolean>>).default(Object.fromEntries(Object.keys(HANDOVER_CHECKS).map((k) => [k, false])) as Record<HandoverCheck, boolean>),
    completed: z.boolean(),
  })
  .superRefine((h, ctx) => {
    h.keys.forEach((k, i) => {
      if (k.issued != null && k.returned > k.issued) ctx.addIssue({ code: "custom", path: ["keys", i, "returned"], message: `${k.name}: more returned (${k.returned}) than issued (${k.issued}).` });
    });
  });
export type Handover = z.output<typeof handoverSchema>;

/** Keys and access items still with the tenant (issued and not returned), where the number issued is known. */
export const outstandingKeys = (h: Pick<Handover, "keys"> | null) => (h?.keys ?? []).reduce((n, k) => n + (k.issued != null ? Math.max(0, k.issued - k.returned) : 0), 0);

/**
 * The financial review of earlier move-outs (a separate step until 2026-11-23): shown read-only on records
 * that have one. The single form records no financial input; figures come from the account.
 */
export const financialReviewSchema = z.object({
  notes: text(2000),
  depositReceived: text(40),
  depositNotes: text(1000),
  proposedRefund: text(40),
  proposedDeductions: text(40),
  deductionReason: text(1000),
  reviewed: z.boolean(),
});
export type FinancialReview = z.output<typeof financialReviewSchema>;

// ---------------------------------------------------------------- the single form's sections and checklist

export const SECTIONS = {
  details: "Move-out details",
  inspection: "Property condition",
  damage: "Damage",
  meters: "Meter readings",
  keys: "Keys and handover",
  outstanding: "Unit readiness",
  documents: "Documents",
} as const;
export type SectionKey = keyof typeof SECTIONS;
export type SectionStatus = "OPEN" | "DONE" | "ATTENTION";
export const SECTION_STATUS_LABELS: Record<SectionStatus, string> = { OPEN: "Not recorded", DONE: "Recorded", ATTENTION: "Needs attention" };

export interface ProgressInput {
  status: "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  noticeDate: ISODate | null;
  expectedDate: ISODate | null;
  reason: string | null;
  reasonOther: string | null;
  inspection: Inspection | null;
  handover: Handover | null;
  meterReadings: number;
  documents: number;
  /** Work orders linked to the move-out that are not completed or cancelled. */
  openWorkOrders: number;
  linkedWorkOrders: number;
  /** Outstanding on the account, when the viewer may see it (null otherwise). */
  outstanding: number | null;
}

const reasonOk = (m: Pick<ProgressInput, "reason" | "reasonOther">) => !!m.reason && (m.reason !== "OTHER" || !!m.reasonOther?.trim());
/** Maintenance recorded as needed (the unit-readiness flag, or an earlier damage record marked for maintenance). */
export const maintenanceNeeded = (i: Inspection | null) => !!i?.outstanding?.maintenance || (i?.damages ?? []).some((d) => d.maintenance);

/** Each section's state, for the small status chips of the form. */
export function sectionStatuses(m: ProgressInput): Record<SectionKey, SectionStatus> {
  const keysOut = outstandingKeys(m.handover);
  const needsWork = maintenanceNeeded(m.inspection) && m.linkedWorkOrders === 0;
  return {
    details: reasonOk(m) ? "DONE" : "OPEN",
    inspection: m.inspection?.completed ? "DONE" : "OPEN",
    damage: m.inspection?.damageFound === false || (m.inspection?.damages.length ?? 0) > 0 ? "DONE" : "OPEN",
    meters: m.meterReadings > 0 ? "DONE" : "OPEN",
    keys: keysOut > 0 ? "ATTENTION" : m.handover?.completed ? "DONE" : "OPEN",
    outstanding: needsWork ? "ATTENTION" : m.inspection?.outstanding ? "DONE" : "OPEN",
    documents: m.documents > 0 ? "DONE" : "OPEN",
  };
}

/**
 * What finalising still lacks: REQUIRED (refused without it: the reason, as ending an agreement needs;
 * the actual move-out date is entered when finalising) and RECOMMENDED (warnings, never blocking).
 */
export function finalChecklist(m: ProgressInput) {
  const required: string[] = [];
  if (!reasonOk(m)) required.push("Record the move-out reason (Move-out details).");
  const recommended: string[] = [];
  if (!m.noticeDate) recommended.push("Notice received date not recorded.");
  if (!m.inspection?.completed) recommended.push("Inspection not marked completed.");
  if (m.inspection?.damageFound == null && !(m.inspection?.damages.length ?? 0)) recommended.push("Damage found? not answered.");
  if (m.meterReadings === 0) recommended.push("No final meter readings recorded (skip if the unit has no meters).");
  const keysOut = outstandingKeys(m.handover);
  if (keysOut > 0) recommended.push(`${keysOut} key or access item(s) not returned.`);
  else if (!m.handover?.completed) recommended.push("Keys and handover not marked completed.");
  if (maintenanceNeeded(m.inspection) && m.linkedWorkOrders === 0) recommended.push("Maintenance is required but no work order is linked.");
  if (m.documents === 0) recommended.push("No move-out documents or photos attached.");
  return { required, recommended, sections: sectionStatuses(m) };
}

// ---------------------------------------------------------------- date-aware agreement status

export type AgreementDisplayStatus = "ACTIVE" | "SCHEDULED_TO_END" | "ENDED" | "CANCELLED";
export const AGREEMENT_DISPLAY_LABELS: Record<AgreementDisplayStatus, string> = { ACTIVE: "Active", SCHEDULED_TO_END: "Scheduled to end", ENDED: "Ended", CANCELLED: "Cancelled" };

/**
 * The agreement's status as of today, from its stored status and dates (the same dates occupancy and
 * billing use): an end date already past is Ended even if never formally ended; an agreement formally
 * ended with a later end date is still in force until then (Scheduled to end). Nothing is stored.
 */
export function agreementDisplayStatus(a: { status: "ACTIVE" | "ENDED" | "CANCELLED"; endDate: ISODate | null }, today: ISODate): AgreementDisplayStatus {
  if (a.status === "CANCELLED") return "CANCELLED";
  if (a.endDate && a.endDate < today) return "ENDED";
  if (a.status === "ENDED") return "SCHEDULED_TO_END";
  return "ACTIVE";
}
