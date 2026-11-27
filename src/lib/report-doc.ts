// One report, as the screen, the PDF and the Excel file all show it (F55): computed once on the
// server, then only laid out. Money is in cents, dates are ISO calendar dates (no time zone shift).
import { formatDate, type ISODate } from "@/lib/dates";
import { formatMoney, type Cents } from "@/lib/money";

export type ColumnType = "text" | "date" | "money" | "number" | "percent";
export type Cell = string | number | null;
export type ReportRow = Record<string, Cell>; // "_href": a link for the first column (screen only)

export interface ReportColumn {
  key: string;
  label: string;
  type: ColumnType;
  /** Screen only (BBR-003): this column carries the row's link (e.g. the invoice number). Default: the record's first column. */
  link?: boolean;
  /** Screen only (BBR-002): an identifier kept on one line (invoice and receipt numbers), never broken at its dashes. */
  nowrap?: boolean;
}

export interface ReportSection {
  title: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals?: ReportRow;
  /** Shown instead of the table when there are no rows. */
  empty: string;
  note?: string;
}

/**
 * Whose report it is (multi-property, 2026-11-25): one property, read from the database, or the portfolio
 * of every property the reader may reach. Printed in the screen header, the PDF header and footer, the
 * Excel header and the file name, so a file never shows another property's name over its data.
 */
export interface ReportProperty {
  scope: "PROPERTY" | "PORTFOLIO";
  name: string;
  code: string | null;
  address: string | null;
  /** Portfolio only: how many properties are included. */
  count?: number;
  /** Property only (2026-11-26): for the document header. The image itself is loaded by the server from the id. */
  id?: string;
  city?: string | null;
  country?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  /** Set when the property has a profile image. */
  logoSha256?: string | null;
}

/** "Ngong Road, Nairobi, Kenya" (the parts that exist). */
export function propertyPlace(p: ReportProperty | undefined): string {
  return p ? [p.address, p.city, p.country].filter(Boolean).join(", ") : "";
}

/** "+254 700 000 000 · info@example.com" (the parts that exist). */
export function propertyContact(p: ReportProperty | undefined): string {
  return p ? [p.contactPhone, p.contactEmail].filter(Boolean).join(" · ") : "";
}

/** "BKL-01 · Bakaal Tower", or "All properties (3)". */
export function propertyTitle(p: ReportProperty | undefined): string {
  if (!p) return "";
  if (p.scope === "PORTFOLIO") return `All properties${p.count != null ? ` (${p.count})` : ""}`;
  return `${p.code ? `${p.code} · ` : ""}${p.name}`;
}

/** A safe file-name part: "Bakaal-Tower", "All-Properties". Letters, digits and dashes only. */
export function fileSlug(text: string): string {
  return (
    text
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "Property"
  );
}

/** "Bakaal-Tower_Rent-Roll_2026-11-25.pdf" (property, then report, then date). */
export function reportFileName(p: ReportProperty | undefined, title: string, date: string, ext: string): string {
  const who = !p ? "Bakaal" : p.scope === "PORTFOLIO" ? "All-Properties" : fileSlug(p.name);
  return `${who}_${fileSlug(title)}_${date}.${ext}`;
}

export interface ReportDoc {
  /** The property (or portfolio) the report covers; set by runReport for every report. */
  property?: ReportProperty;
  key: string;
  title: string;
  /** e.g. "01 Oct 2026 – 23 Oct 2026" or "As at 23 Oct 2026". */
  period: string;
  filters: [string, string][];
  summary: { label: string; value: Cell; type: ColumnType; note?: string }[];
  sections: ReportSection[];
  notes: string[];
  /** When it was produced, in the building's time zone. */
  generatedAt: string;
}

/** A cell as text: money without the currency (the column says KES), dates as "05 Oct 2026", percent with one decimal. */
export function formatCell(value: Cell, type: ColumnType): string {
  if (value == null || value === "") return "—";
  switch (type) {
    case "money":
      return formatMoney(value as Cents).replace(/^KES\s?/, "").replace(/^-KES\s?/, "-");
    case "date":
      return formatDate(value as ISODate);
    case "percent":
      return `${(Math.round((value as number) * 1000) / 10).toFixed(1)}%`;
    case "number":
      return String(value);
    default:
      return String(value);
  }
}

/** A summary figure: money with KES. */
export function formatSummary(value: Cell, type: ColumnType): string {
  if (value == null) return "N/A";
  return type === "money" ? formatMoney(value as Cents) : formatCell(value, type);
}

/**
 * The identity lines at the top of a CSV file (CSV cannot hold images or formatting): the property's name,
 * code and location, or the portfolio's; then the report, its period and when it was produced.
 */
export function csvIdentityLines(p: ReportProperty, report: string, period: string, generated: string): [string, string][] {
  const lines: [string, string][] =
    p.scope === "PORTFOLIO"
      ? [["Portfolio", "BAKAAL Property Portfolio"], ["Scope", `All properties (${p.count ?? 0})`]]
      : [["Property", p.name], ...(p.code ? ([["Property code", p.code]] as [string, string][]) : []), ...(propertyPlace(p) ? ([["Location", propertyPlace(p)]] as [string, string][]) : []), ...(propertyContact(p) ? ([["Contact", propertyContact(p)]] as [string, string][]) : [])];
  return [...lines, ["Report", report], ["Period", period], ["Generated", generated]];
}
