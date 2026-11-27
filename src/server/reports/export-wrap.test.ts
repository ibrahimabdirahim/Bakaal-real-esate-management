// BBR-003 (2026-11-27): long text in PDF and Excel exports is kept whole (wrapped), never cut with "…";
// text that already fits is written exactly as before.
import { describe, expect, it } from "vitest";
import { inflateRawSync, inflateSync } from "node:zlib";
import { reportPdf } from "./pdf";
import { reportXlsx } from "./xlsx";
import type { ReportDoc } from "@/lib/report-doc";

const entry = (zip: Buffer, want: string) => {
  let i = 0;
  while (zip.readUInt32LE(i) === 0x04034b50) {
    const size = zip.readUInt32LE(i + 18), nameLen = zip.readUInt16LE(i + 26), extra = zip.readUInt16LE(i + 28);
    const name = zip.subarray(i + 30, i + 30 + nameLen).toString();
    if (name === want) return inflateRawSync(zip.subarray(i + 30 + nameLen + extra, i + 30 + nameLen + extra + size)).toString();
    i += 30 + nameLen + extra + size;
  }
  return "";
};
/** Every text drawn in the PDF, decoded from its WinAnsi hex strings. */
const pdfTexts = (pdf: Buffer) => {
  const out: string[] = [];
  const s = pdf.toString("latin1");
  for (const m of s.matchAll(/stream\n([\s\S]*?)\nendstream/g)) {
    let ops: string;
    try {
      ops = inflateSync(Buffer.from(m[1], "latin1")).toString("latin1");
    } catch {
      continue;
    }
    for (const t of ops.matchAll(/<([0-9a-f]+)> Tj/g)) out.push(Buffer.from(t[1], "hex").toString("latin1"));
  }
  return out;
};

const LONG_NOTE = "Collected and still owed come from the invoice's verified payment allocations and credit notes (the same records as statements and balances). An invoice that also bills other charges and is part-paid or credited is shown as Not attributable: payments are applied to whole invoices, and no rule splits them between charges.";
const REFS = "RCT-2026-000001, RCT-2026-000004, RCT-2026-000009, RCT-2026-000012";
const doc = (note: string, refs: string): ReportDoc => ({
  key: "water", title: "Water Revenue", period: "01 Oct 2026 – 26 Nov 2026", filters: [], summary: [], notes: [note], generatedAt: "now",
  sections: [{
    title: "Water: invoice by invoice", empty: "", note,
    columns: [{ key: "_property", label: "Property", type: "text" }, { key: "period", label: "Billing period", type: "date" }, { key: "number", label: "Invoice", type: "text" }, { key: "party", label: "Account", type: "text" }, { key: "unit", label: "Unit", type: "text" }, { key: "billed", label: "Management fees (KES)", type: "money" }, { key: "collected", label: "Collected (KES)", type: "money" }, { key: "outstanding", label: "Still owed (KES)", type: "money" }, { key: "status", label: "Status", type: "text" }, { key: "paidOn", label: "Last payment", type: "date" }, { key: "refs", label: "Payment reference", type: "text" }],
    rows: [{ _property: "GVA-01", period: "2026-10-01", number: "INV-2026-000001", party: "Amina Tenant", unit: "A1", billed: 50000, collected: 50000, outstanding: 0, status: "Paid", paidOn: "2026-11-26", refs }],
    totals: { number: "Total", billed: 50000, collected: 50000, outstanding: 0 },
  }],
});

describe("PDF export: long text", () => {
  it("keeps a long note and long payment references whole, on several lines", () => {
    const texts = pdfTexts(reportPdf(doc(LONG_NOTE, REFS)));
    expect(texts.some((t) => t.includes("\x85"))).toBe(false); // no "…" anywhere, headings included
    expect(texts.join(" ")).toContain("Management fees (KES)"); // a long amount heading wraps (its lines join back) instead of being cut
    const joined = texts.join(" ").replace(/\s+/g, " ");
    expect(joined).toContain("no rule splits them between charges.");
    for (const ref of REFS.split(", ")) expect(texts.join("")).toContain(ref.slice(-6));
    expect(texts.filter((t) => LONG_NOTE.includes(t.trim()) && t.trim().length > 20).length).toBeGreaterThan(2); // the note on several lines (section and report)
  });

  it("writes text that fits exactly as before (one line, nothing wrapped)", () => {
    const texts = pdfTexts(reportPdf(doc("A short note.", "RCT-1")));
    expect(texts).toContain("A short note.");
    expect(texts).toContain("RCT-1");
    expect(texts).toContain("INV-2026-000001");
  });
});

describe("Excel export: long text", () => {
  it("merges and wraps a long note inside the table and widens the reference column", () => {
    const x = reportXlsx(doc(LONG_NOTE, REFS));
    const sheet = entry(x, "xl/worksheets/sheet1.xml");
    expect(sheet).toMatch(/<mergeCells count="2">/);
    expect(sheet).toContain('<mergeCell ref="A');
    expect(sheet).toContain(LONG_NOTE.replace(/'/g, "'"));
    expect(sheet).toMatch(/<col min="11" max="11" width="(\d+)"/);
    expect(Number(/<col min="11" max="11" width="(\d+)"/.exec(sheet)![1])).toBeGreaterThanOrEqual(Math.min(48, REFS.length + 2));
    expect(entry(x, "xl/styles.xml")).toContain('wrapText="1"');
  });

  it("starts the totals row in column A even when its first column has no total (so every viewer shows it)", () => {
    const sheet = entry(reportXlsx(doc("A short note.", "RCT-1")), "xl/worksheets/sheet1.xml");
    const totalsRow = /<row r="(\d+)">((?:(?!<\/row>).)*>Total<(?:(?!<\/row>).)*)<\/row>/.exec(sheet)!;
    expect(totalsRow[2].startsWith(`<c r="A${totalsRow[1]}"`)).toBe(true);
    expect(totalsRow[2]).toContain("<v>500.00</v>");
  });

  it("leaves a sheet whose text fits unchanged (no merge, no wrap style, default widths)", () => {
    const x = reportXlsx(doc("A short note.", "RCT-2026-000001"));
    const sheet = entry(x, "xl/worksheets/sheet1.xml");
    expect(sheet).not.toContain("mergeCells");
    expect(entry(x, "xl/styles.xml")).not.toContain("wrapText");
    expect(entry(x, "xl/styles.xml")).toContain('<cellXfs count="12">');
    expect(sheet).toContain('<col min="1" max="1" width="30" customWidth="1"/><col min="2" max="2" width="18" customWidth="1"/>');
  });
});
