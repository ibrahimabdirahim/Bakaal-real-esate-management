// Revenue streams (2026-11-26): what each kind of charge was billed, what of it has been collected and what
// is still owed, from the same records and balance rule as every other report (loadReportData, invoiceAsOf).
// Nothing is stored, estimated or entered by hand.
//
// Where the system records each stream (no schema change):
// - Rent: invoice lines of category RENT.
// - Management fees: lines of category MANAGEMENT_FEE (billed to owners from their management agreement).
// - Water and garbage: there is no separate category. They are SERVICE_CHARGE / SHARED_CHARGE / OTHER lines
//   whose description names them ("Water", "Garbage"); a line naming both is counted as another charge.
// - Other charges: every other SERVICE_CHARGE / SHARED_CHARGE / OTHER line.
//
// Collected: payments are allocated to whole invoices, not to lines, and no rule splits a part-payment
// between an invoice's lines. So money is attributed to a stream only where that is certain:
// - an invoice with lines of one stream only: its payments, credits and balance belong to that stream;
// - an invoice with several streams that is untouched (nothing paid or credited): every line is owed;
// - an invoice with several streams that is fully paid without credits: every line is collected.
// Any other invoice (part-paid or credited, with several streams) is reported as "not attributable", with
// its paid, credited and owed amounts, so totals still reconcile; it is never split by an invented rule.
import type { ReportData } from "./data";
import { invoiceAsOf } from "./data";
import { sumCents, type Cents } from "@/lib/money";
import { invoiceSettlement, SETTLEMENT_LABELS } from "@/server/ledger";
import type { ISODate } from "@/lib/dates";

export const STREAMS = ["RENT", "MANAGEMENT_FEE", "WATER", "GARBAGE", "OTHER_CHARGE"] as const;
export type Stream = (typeof STREAMS)[number];
export const STREAM_LABELS: Record<Stream, string> = {
  RENT: "Rent",
  MANAGEMENT_FEE: "Management fees",
  WATER: "Water",
  GARBAGE: "Garbage",
  OTHER_CHARGE: "Other service and shared charges",
};

const WATER = /\bwater\b/i;
const GARBAGE = /\b(garbage|refuse|waste)\b/i;

/** The stream of one invoice line, from its category and (for service charges) its description. */
export function streamOf(line: { category: string; description: string }): Stream {
  if (line.category === "RENT") return "RENT";
  if (line.category === "MANAGEMENT_FEE") return "MANAGEMENT_FEE";
  const water = WATER.test(line.description);
  const garbage = GARBAGE.test(line.description);
  if (water && !garbage) return "WATER";
  if (garbage && !water) return "GARBAGE";
  return "OTHER_CHARGE";
}

export type Attribution = "SINGLE" | "UNTOUCHED" | "PAID_IN_FULL" | "NOT_ATTRIBUTABLE";

export interface StreamLine {
  invoice: ReportData["invoices"][number];
  stream: Stream;
  /** The descriptions of the lines (water and garbage are recognised by them). */
  descriptions: string[];
  billed: Cents;
  /** Null when the invoice is part-paid or credited across several streams (not attributable). */
  collected: Cents | null;
  credited: Cents | null;
  outstanding: Cents | null;
  attribution: Attribution;
  /** From invoiceSettlement (the shared rule): a credit note is never shown as a payment (BBR-001). */
  status: (typeof SETTLEMENT_LABELS)[keyof typeof SETTLEMENT_LABELS] | "Not attributable";
}

/** Each invoice split into its streams, as at a date (collected and owed then), with how certain each split is. */
export function streamLines(data: ReportData, asOf: ISODate): { lines: StreamLine[]; unattributed: { invoice: ReportData["invoices"][number]; paid: Cents; credited: Cents; balance: Cents; streams: Stream[] }[] } {
  const lines: StreamLine[] = [];
  const unattributed: { invoice: ReportData["invoices"][number]; paid: Cents; credited: Cents; balance: Cents; streams: Stream[] }[] = [];
  for (const inv of data.invoices) {
    if (inv.issueDate > asOf) continue;
    const a = invoiceAsOf(inv, asOf);
    const groups = new Map<Stream, { billed: Cents; descriptions: Set<string> }>();
    for (const l of inv.lines) {
      const s = streamOf(l);
      const g = groups.get(s) ?? { billed: 0, descriptions: new Set<string>() };
      g.billed += l.amount;
      g.descriptions.add(l.description);
      groups.set(s, g);
    }
    const single = groups.size === 1;
    const untouched = a.paid === 0 && a.credited === 0;
    const paidInFull = a.credited === 0 && a.balance === 0;
    const attribution: Attribution = single ? "SINGLE" : untouched ? "UNTOUCHED" : paidInFull ? "PAID_IN_FULL" : "NOT_ATTRIBUTABLE";
    if (attribution === "NOT_ATTRIBUTABLE") unattributed.push({ invoice: inv, paid: a.paid, credited: a.credited, balance: a.balance, streams: [...groups.keys()] });
    for (const [stream, g] of groups) {
      const collected = single ? a.paid : untouched ? 0 : paidInFull ? g.billed : null;
      const credited = single ? a.credited : attribution === "NOT_ATTRIBUTABLE" ? null : 0;
      const outstanding = single ? a.balance : untouched ? g.billed : paidInFull ? 0 : null;
      const status: StreamLine["status"] =
        collected == null || outstanding == null ? "Not attributable" : SETTLEMENT_LABELS[invoiceSettlement({ paid: collected, credited: credited ?? 0, balance: outstanding })];
      lines.push({ invoice: inv, stream, descriptions: [...g.descriptions], billed: g.billed, collected, credited, outstanding, attribution, status });
    }
  }
  return { lines, unattributed };
}

/** Billed, collected, credited and owed of a set of stream lines (not-attributable amounts excluded). */
export function streamTotals(lines: StreamLine[]) {
  const known = lines.filter((l) => l.collected != null);
  return {
    billed: sumCents(lines.map((l) => l.billed)),
    collected: sumCents(known.map((l) => l.collected!)),
    credited: sumCents(known.map((l) => l.credited ?? 0)),
    outstanding: sumCents(known.map((l) => l.outstanding!)),
    notAttributableBilled: sumCents(lines.filter((l) => l.collected == null).map((l) => l.billed)),
    invoices: new Set(lines.map((l) => l.invoice.id)).size,
    accounts: new Set(lines.map((l) => l.invoice.party.id)).size,
    units: new Set(lines.map((l) => l.invoice.unit.id)).size,
  };
}
