// PDF of a ReportDoc (F55), written directly (no dependency): A4 landscape, the standard Helvetica
// fonts, the same rows and totals as the screen, table headings repeated on each page, page numbers.
import { deflateSync } from "node:zlib";
import { formatCell, formatSummary, propertyContact, propertyPlace, propertyTitle, type ReportColumn, type ReportDoc, type ReportRow } from "@/lib/report-doc";

const W = 842;
const H = 595;
const M = 36;

// Helvetica character widths (1/1000 em), ASCII 32–126, from the standard font metrics.
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const SPECIAL: Record<string, number> = { "–": 0x96, "—": 0x97, "·": 0xb7, "÷": 0xf7, "’": 0x92, "‘": 0x91, "“": 0x93, "”": 0x94, "…": 0x85, "€": 0x80 };

/** Text as WinAnsi bytes (what the standard fonts use); anything else becomes "?". */
function bytes(s: string): number[] {
  return [...s].map((ch) => {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c < 127) return c;
    if (SPECIAL[ch]) return SPECIAL[ch];
    if (c >= 0xa0 && c <= 0xff) return c;
    return 63;
  });
}
const width = (s: string, size: number, bold = false) => (bytes(s).reduce((t, b) => t + (b >= 32 && b < 127 ? HELV[b - 32] : 556), 0) * size * (bold ? 1.07 : 1)) / 1000;
const hex = (s: string) => `<${bytes(s).map((b) => b.toString(16).padStart(2, "0")).join("")}>`;
/** Cut text to fit a width, ending with "…". */
function fit(s: string, max: number, size: number, bold = false) {
  if (width(s, size, bold) <= max) return s;
  let t = s;
  while (t.length > 1 && width(`${t}…`, size, bold) > max) t = t.slice(0, -1);
  return `${t}…`;
}

/**
 * Text broken into lines that fit a width (BBR-003, 2026-11-27): at spaces, and a word too long for the
 * width (a run of payment references, a long code) after a dash or comma where possible, else anywhere.
 * Text that fits is returned as one line, unchanged, so such cells are drawn exactly as before.
 */
function wrap(s: string, max: number, size: number, bold = false): string[] {
  if (width(s, size, bold) <= max) return [s];
  const lines: string[] = [];
  let line = "";
  for (const word of s.split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (width(candidate, size, bold) <= max) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    let rest = word;
    while (width(rest, size, bold) > max && rest.length > 1) {
      let n = 1;
      while (n < rest.length && width(rest.slice(0, n + 1), size, bold) <= max) n++;
      const soft = Math.max(rest.lastIndexOf("-", n - 1), rest.lastIndexOf(",", n - 1));
      const cut = soft > 0 ? soft + 1 : n;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [s];
}

class Pages {
  pages: string[][] = [[]];
  y = H - M;
  get ops() {
    return this.pages.at(-1)!;
  }
  newPage() {
    this.pages.push([]);
    this.y = H - M - 14; // below the running header
  }
  text(x: number, y: number, s: string, size: number, bold = false, gray = 0) {
    this.ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${gray} g ${x.toFixed(2)} ${y.toFixed(2)} Td ${hex(s)} Tj ET`);
  }
  /** Text in a colour (r, g, b from 0 to 1). */
  color(x: number, y: number, s: string, size: number, bold: boolean, rgb: RGB) {
    this.ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${rgb.join(" ")} rg ${x.toFixed(2)} ${y.toFixed(2)} Td ${hex(s)} Tj ET`);
  }
  fill(x: number, y: number, w: number, h: number, rgb: RGB) {
    this.ops.push(`${rgb.join(" ")} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }
  /** The embedded image /Im1, drawn in the box (x, y = bottom-left). */
  image(x: number, y: number, w: number, h: number) {
    this.ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im1 Do Q`);
  }
  rect(x: number, y: number, w: number, h: number, gray: number) {
    this.ops.push(`${gray} g ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }
  line(x1: number, y1: number, x2: number, y2: number, gray = 0.85) {
    this.ops.push(`${gray} G 0.5 w ${x1} ${y1.toFixed(2)} m ${x2} ${y2.toFixed(2)} l S`);
  }
}

type RGB = [number, number, number];
// The application's palette (src/app/globals.css): navy top bar, primary blue, slate text.
const NAVY: RGB = [0.039, 0.173, 0.298];
const BLUE: RGB = [0.047, 0.376, 0.906];
const PALE: RGB = [0.918, 0.949, 0.996];
const WHITE: RGB = [1, 1, 1];

/** Up to two initials for the default mark ("Bakaal Tower" → "BT"). */
function initialsOf(name: string) {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] ?? "?").slice(0, 2)).toUpperCase();
}

/** The property's logo for the PDF: a JPEG (shown as /Im1) with its pixel size. */
export interface PdfLogo {
  jpeg: Buffer;
  width: number;
  height: number;
}

const NUMERIC = new Set(["money", "number", "percent"]);

/** Column widths: fixed for numbers and dates, the rest shared by text columns; a smaller font if it does not fit. */
function layout(columns: ReportColumn[]) {
  const avail = W - 2 * M;
  for (const size of [8, 7.5, 7, 6.5, 6]) {
    const fixed = (c: ReportColumn) => (c.type === "money" ? 74 : c.type === "date" ? 58 : c.type === "percent" ? 52 : c.type === "number" ? 46 : 0) * (size / 8);
    const fixedTotal = columns.reduce((t, c) => t + fixed(c), 0);
    const texts = columns.filter((c) => !fixed(c));
    const each = texts.length ? (avail - fixedTotal) / texts.length : 0;
    if (!texts.length || each >= 60 * (size / 8) || size === 6) {
      const widths = columns.map((c) => fixed(c) || each);
      const scale = avail / widths.reduce((a, b) => a + b, 0);
      return { size, widths: widths.map((w) => w * scale) };
    }
  }
  throw new Error("unreachable");
}

/** The PDF of a report; `logo` is the property's image (omitted: the property's initials are drawn). */
export function reportPdf(doc: ReportDoc, { logo = null }: { logo?: PdfLogo | null } = {}): Buffer {
  const p = new Pages();
  const need = (h: number, onBreak?: () => void) => {
    if (p.y - h < M + 6) {
      p.newPage();
      onBreak?.();
    }
  };
  // Heading (2026-11-26): the property's identity (its image, or a mark with its initials), name, code,
  // address and contact; the portfolio has its own identity and never borrows one property's.
  const prop = doc.property;
  const portfolio = prop?.scope === "PORTFOLIO";
  const top = H - M;
  const LOGO = 58;
  p.fill(0, H - 6, W, 6, NAVY); // a thin brand band across the top
  const lx = M;
  const ly = top - LOGO + 4;
  if (!portfolio && logo) {
    // Fit the image inside the square, centred, on white with a light frame.
    const scale = Math.min(LOGO / logo.width, LOGO / logo.height);
    const iw = logo.width * scale;
    const ih = logo.height * scale;
    p.fill(lx, ly, LOGO, LOGO, WHITE);
    p.image(lx + (LOGO - iw) / 2, ly + (LOGO - ih) / 2, iw, ih);
    p.line(lx, ly, lx + LOGO, ly, 0.85);
    p.line(lx, ly + LOGO, lx + LOGO, ly + LOGO, 0.85);
    p.line(lx, ly, lx, ly + LOGO, 0.85);
    p.line(lx + LOGO, ly, lx + LOGO, ly + LOGO, 0.85);
  } else {
    p.fill(lx, ly, LOGO, LOGO, portfolio ? NAVY : BLUE);
    const mark = portfolio ? "ALL" : initialsOf(prop?.name ?? "BAKAAL");
    p.color(lx + (LOGO - width(mark, 18, true)) / 2, ly + LOGO / 2 - 6, mark, 18, true, WHITE);
  }
  const tx = lx + LOGO + 14;
  const right = W - M;
  const nameText = portfolio ? "BAKAAL PROPERTY PORTFOLIO" : (prop?.name ?? "BAKAAL Real Estate Management").toUpperCase();
  p.color(tx, top - 14, fit(nameText, right - tx - 190, 17, true), 17, true, NAVY);
  const lines = portfolio
    ? [`All properties (${prop?.count ?? 0}) · Portfolio management report`]
    : [
        prop?.code ? `Property code: ${prop.code}` : "",
        propertyPlace(prop),
        propertyContact(prop),
      ].filter(Boolean);
  lines.forEach((l, i) => p.text(tx, top - 30 - i * 11, fit(l, right - tx - 190, 8.5), 8.5, false, 0.35));
  // Right: who produced it, and when.
  const by = "BAKAAL Real Estate Management";
  p.text(right - width(by, 7.5, true), top - 12, by, 7.5, true, 0.45);
  const gen = `Generated ${doc.generatedAt} (EAT)`;
  p.text(right - width(gen, 7.5), top - 23, gen, 7.5, false, 0.45);
  p.y = top - LOGO - 8;
  p.line(M, p.y, right, p.y, 0.8);
  // Title block: the report's name stands apart from the property's.
  p.y -= 24;
  p.color(M, p.y, fit(doc.title.toUpperCase(), right - M, 15, true), 15, true, BLUE);
  p.y -= 15;
  p.text(M, p.y, fit(`Reporting period: ${doc.period}`, right - M, 9.5), 9.5, true, 0.2);
  p.y -= 13;
  if (doc.filters.length) {
    const f = doc.filters.map(([k, v]) => `${k}: ${v}`).join("   ·   ");
    p.fill(M, p.y - 4, right - M, 14, PALE);
    p.text(M + 6, p.y, fit(`Filters   ${f}`, right - M - 12, 7.5), 7.5, false, 0.3);
    p.y -= 16;
  }
  p.y -= 8;
  // Summary: label and value pairs, three per line
  if (doc.summary.length) {
    const colW = (W - 2 * M) / 3;
    doc.summary.forEach((s, i) => {
      const x = M + (i % 3) * colW;
      if (i % 3 === 0) need(24);
      p.text(x, p.y, fit(s.label, colW - 8, 7.5), 7.5, false, 0.4);
      p.text(x, p.y - 11, fit(formatSummary(s.value, s.type) + (s.note ? `  (${s.note})` : ""), colW - 8, 9), 9, true);
      if (i % 3 === 2 || i === doc.summary.length - 1) p.y -= 26;
    });
    p.y -= 6;
  }
  // Sections
  for (const s of doc.sections) {
    need(40);
    p.text(M, p.y, s.title, 11, true);
    p.y -= 8;
    if (!s.rows.length) {
      p.y -= 10;
      p.text(M, p.y, s.empty, 8, false, 0.4);
      p.y -= 18;
      continue;
    }
    const { size, widths } = layout(s.columns);
    const rowH = size + 6;
    const lead = size + 2; // each extra line of a wrapped cell
    const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((a, b) => a + b, 0));
    // BBR-003: text cells (and headings) wrap onto more lines and the row grows, instead of being cut with
    // "…". Amounts and dates never wrap (their columns are sized for them). A row that fits on one line is
    // drawn exactly as before.
    const linesOf = (c: ReportColumn, i: number, text: string, bold: boolean) => (NUMERIC.has(c.type) || c.type === "date" ? [fit(text, widths[i] - 6, size, bold)] : wrap(text, widths[i] - 6, size, bold));
    const header = () => {
      // Headings are words, so every heading may wrap (an amount column's "Management fees (KES)" too).
      const labels = s.columns.map((_, i) => wrap(s.columns[i].label, widths[i] - 6, size, true));
      const h = rowH + (Math.max(...labels.map((l) => l.length)) - 1) * lead;
      p.rect(M, p.y - h, W - 2 * M, h, 0.93);
      s.columns.forEach((c, i) => {
        labels[i].forEach((label, k) => {
          const x = NUMERIC.has(c.type) ? xs[i] + widths[i] - 3 - width(label, size, true) : xs[i] + 3;
          p.text(x, p.y - rowH + 4 - k * lead, label, size, true, 0.25);
        });
      });
      p.y -= h;
    };
    const row = (r: ReportRow, bold: boolean) => {
      const cells = s.columns.map((c, i) => {
        const v = r[c.key];
        return v == null && bold ? null : linesOf(c, i, formatCell(v ?? null, c.type), bold);
      });
      const h = rowH + (Math.max(1, ...cells.map((l) => l?.length ?? 1)) - 1) * lead;
      need(h, header);
      s.columns.forEach((c, i) => {
        cells[i]?.forEach((t, k) => {
          const x = NUMERIC.has(c.type) ? xs[i] + widths[i] - 3 - width(t, size, bold) : xs[i] + 3;
          p.text(x, p.y - rowH + 4 - k * lead, t, size, bold);
        });
      });
      p.line(M, p.y - h, W - M, p.y - h);
      p.y -= h;
    };
    header();
    s.rows.forEach((r) => row(r, false));
    if (s.totals) row(s.totals, true);
    if (s.note) {
      // BBR-003: a long note continues on further lines instead of being cut.
      const lines = wrap(s.note, W - 2 * M, 7);
      need(14 + (lines.length - 1) * 9);
      p.y -= 10;
      lines.forEach((t, k) => {
        if (k) p.y -= 9;
        p.text(M, p.y, t, 7, false, 0.45);
      });
    }
    p.y -= 20;
  }
  for (const n of doc.notes) {
    const lines = wrap(n, W - 2 * M, 7);
    need(12 + (lines.length - 1) * 9);
    lines.forEach((t, k) => {
      if (k) p.y -= 9;
      p.text(M, p.y, t, 7, false, 0.45);
    });
    p.y -= 10;
  }
  // Running header (pages 2+) and footer on every page: property name | code | generated | page.
  const total = p.pages.length;
  const who = portfolio ? `BAKAAL Property Portfolio | All properties (${prop?.count ?? 0})` : `${prop?.name ?? "BAKAAL"}${prop?.code ? ` | ${prop.code}` : ""}`;
  p.pages.forEach((ops, i) => {
    if (i > 0) {
      ops.unshift(`${NAVY.join(" ")} rg 0 ${H - 6} ${W} 6 re f`, `BT /F2 8 Tf ${NAVY.join(" ")} rg ${M} ${H - M + 6} Td ${hex(fit(`${who} — ${doc.title}`, W - 2 * M - 160, 8))} Tj ET`, `BT /F1 7.5 Tf 0.45 g ${W - M - width(doc.period, 7.5)} ${H - M + 6} Td ${hex(doc.period)} Tj ET`);
    }
    const pageText = `Page ${i + 1} of ${total}`;
    ops.push(
      `0.8 G 0.5 w ${M} 30 m ${W - M} 30 l S`,
      `BT /F1 7 Tf 0.4 g ${M} 18 Td ${hex(fit(`${who} | ${doc.title} | Generated ${doc.generatedAt}`, W - 2 * M - 80, 7))} Tj ET`,
      `BT /F2 7 Tf 0.4 g ${W - M - width(pageText, 7, true)} 18 Td ${hex(pageText)} Tj ET`,
    );
  });

  // Assemble the file
  const objects: Buffer[] = [];
  const add = (body: Buffer | string) => objects.push(typeof body === "string" ? Buffer.from(body, "latin1") : body) && objects.length;
  const catalog = add("<< /Type /Catalog /Pages 2 0 R >>");
  add(""); // pages, filled below
  const font = (base: string) => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`);
  const f1 = font("Helvetica");
  const f2 = font("Helvetica-Bold");
  const image = !portfolio && logo ? add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.jpeg.length} >>\nstream\n`, "latin1"), logo.jpeg, Buffer.from("\nendstream", "latin1")])) : null;
  const kids: number[] = [];
  for (const ops of p.pages) {
    const stream = deflateSync(Buffer.from(ops.join("\n"), "latin1"));
    const content = add(Buffer.concat([Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, "latin1"), stream, Buffer.from("\nendstream", "latin1")]));
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${image ? ` /XObject << /Im1 ${image} 0 R >>` : ""} >> /Contents ${content} 0 R >>`));
  }
  objects[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`, "latin1");
  const info = add(`<< /Title ${hex(`${doc.property ? `${propertyTitle(doc.property)} — ` : ""}${doc.title} — ${doc.period}`)} /Producer (BAKAAL) >>`);
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let length = parts[0].length;
  objects.forEach((body, i) => {
    offsets.push(length);
    const obj = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]);
    parts.push(obj);
    length += obj.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${length}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}
