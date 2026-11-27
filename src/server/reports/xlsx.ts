// Excel (.xlsx) of a ReportDoc (F55), written directly (no dependency): one sheet with the heading,
// filters, summary and each section. Amounts are numbers with two decimals, dates are date cells,
// percentages are percent cells; text is stored as text, so nothing typed in a record runs as a formula.
import { crc32, deflateRawSync } from "node:zlib";
import { centsToDecimalString } from "@/lib/money";
import { propertyContact, propertyPlace, propertyTitle, type Cell, type ColumnType, type ReportDoc } from "@/lib/report-doc";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const colName = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));
/** Excel's day number for a calendar date (1900 date system, as Excel counts it). */
const serial = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000 + 25569;

// Styles: 0 text, 1 bold, 2 money, 3 date, 4 percent, 5 bold money, 6 title, 7 number, 8 header (bold, grey),
// 9 property name (navy, 16), 10 report title (blue, 13), 11 muted detail line,
// 12 wrapped text, top-aligned (only present when a long note or value uses it)
const STYLE: Record<ColumnType, number> = { text: 0, money: 2, date: 3, percent: 4, number: 7 };

function cell(ref: string, value: Cell, type: ColumnType, bold = false): string {
  if (value == null || value === "") return "";
  if (type === "money" && typeof value === "number") return `<c r="${ref}" s="${bold ? 5 : 2}"><v>${centsToDecimalString(value)}</v></c>`;
  if (type === "date" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return `<c r="${ref}" s="3"><v>${serial(value)}</v></c>`;
  if ((type === "percent" || type === "number") && typeof value === "number") return `<c r="${ref}" s="${STYLE[type]}"><v>${value}</v></c>`;
  return `<c r="${ref}" t="inlineStr" s="${bold ? 1 : 0}"><is><t xml:space="preserve">${esc(String(value))}</t></is></c>`;
}

/** The property's image for the sheet (PNG) with its pixel size. */
export interface XlsxLogo {
  png: Buffer;
  width: number;
  height: number;
}

/** The Excel file of a report; `logo` is the property's image (placed top-left; omitted: no picture). */
export function reportXlsx(doc: ReportDoc, { logo = null }: { logo?: XlsxLogo | null } = {}): Buffer {
  const rows: string[] = [];
  let r = 0;
  const put = (cells: string[]) => {
    r += 1;
    rows.push(`<row r="${r}">${cells.join("")}</row>`);
  };
  const text = (i: number, s: string, style = 0) => `<c r="${colName(i)}${r + 1}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${esc(s)}</t></is></c>`;
  // Heading (2026-11-26): the property's identity first (beside its image when it has one), then the
  // report's title and period. The portfolio has its own heading and never one property's identity.
  const prop = doc.property;
  const portfolio = prop?.scope === "PORTFOLIO";
  const withLogo = !!logo && !portfolio;
  const at = withLogo ? 1 : 0; // the heading text starts beside the picture
  put([text(at, portfolio ? "BAKAAL PROPERTY PORTFOLIO" : (prop?.name ?? "BAKAAL Real Estate Management").toUpperCase(), 9)]);
  put([text(at, portfolio ? `All properties (${prop?.count ?? 0}) · Portfolio management report` : prop?.code ? `Property code: ${prop.code}` : "Property", 11)]);
  put([text(at, portfolio ? "" : propertyPlace(prop), 11)]);
  put([text(at, portfolio ? "" : propertyContact(prop), 11)]);
  put([]);
  put([text(0, doc.title.toUpperCase(), 10)]);
  put([text(0, "Reporting period", 1), text(1, doc.period)]);
  if (prop) put([text(0, portfolio ? "Portfolio" : "Property", 1), text(1, propertyTitle(prop))]);
  for (const [k, v] of doc.filters) put([text(0, k, 1), text(1, v)]);
  put([text(0, "Generated", 1), text(1, `${doc.generatedAt} (East Africa Time)`)]);
  put([]);
  for (const s of doc.summary) put([text(0, s.label, 1), cell(`B${r + 1}`, s.value, s.type), ...(s.note ? [text(2, s.note)] : [])]);
  const tables = doc.sections.filter((sec) => sec.rows.length);
  const widest = Math.max(2, ...tables.map((sec) => sec.columns.length));
  // Column widths (BBR-003, 2026-11-27): 30 for the first column and 18 for the others, as before; a text
  // column whose values are longer (payment references, descriptions) is widened to fit, up to MAX_WIDTH;
  // a longer value wraps inside its cell. Nothing changes for a sheet whose values already fit.
  const MAX_WIDTH = 48;
  const widths: number[] = Array.from({ length: widest }, (_, i) => (i === 0 ? 30 : 18));
  for (const sec of tables) {
    sec.columns.forEach((c, i) => {
      if (c.type !== "text") return;
      for (const row of [...sec.rows, ...(sec.totals ? [sec.totals] : [])]) {
        const v = row[c.key];
        if (typeof v === "string" && v.length + 2 > widths[i]) widths[i] = Math.min(MAX_WIDTH, v.length + 2);
      }
    });
  }
  const sheetChars = widths.reduce((a, b) => a + b, 0);
  let wraps = false; // the wrap style (12) is only added to the file when something uses it
  const merges: string[] = [];
  const heights = new Map<number, number>();
  /** A note: as before when it fits across the table; a longer one is merged across the table and wrapped. */
  const note = (s: string) => {
    if (s.length <= sheetChars) return put([text(0, s)]);
    wraps = true;
    merges.push(`A${r + 1}:${colName(widest - 1)}${r + 1}`);
    heights.set(r, 15 * Math.ceil(s.length / (sheetChars * 0.95)) + 3);
    put([text(0, s, 12)]);
  };
  const dataCell = (ref: string, value: Cell, type: ColumnType, bold = false) => {
    if (type === "text" && !bold && typeof value === "string" && value.length + 2 > MAX_WIDTH) {
      wraps = true;
      return `<c r="${ref}" t="inlineStr" s="12"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
    }
    return cell(ref, value, type, bold);
  };
  for (const sec of doc.sections) {
    put([]);
    put([text(0, sec.title, 1)]);
    if (!sec.rows.length) {
      put([text(0, sec.empty)]);
      continue;
    }
    put(sec.columns.map((c, i) => text(i, c.label, 8)));
    for (const row of sec.rows) put(sec.columns.map((c, i) => dataCell(`${colName(i)}${r + 1}`, row[c.key] ?? null, c.type)));
    if (sec.totals) {
      const totals = sec.columns.map((c, i) => cell(`${colName(i)}${r + 1}`, sec.totals![c.key] ?? null, c.type, true));
      // A totals row always starts in column A (a blank cell when its first column has no total), because some
      // viewers (Apple's preview) stop showing the sheet at a row that starts further right (BBR-003).
      if (!totals[0]) totals[0] = `<c r="A${r + 1}" s="1"/>`;
      put(totals);
    }
    if (sec.note) note(sec.note);
  }
  if (doc.notes.length) put([]);
  for (const n of doc.notes) note(n);

  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
  // The first four rows are a little taller, so the picture (64 px) sits beside the identity lines.
  const sized = rows.map((row, i) =>
    i < 4 ? row.replace(/^<row r="(\d+)">/, `<row r="$1" ht="${i === 0 ? 24 : 16}" customHeight="1">`) : heights.has(i) ? row.replace(/^<row r="(\d+)">/, `<row r="$1" ht="${heights.get(i)}" customHeight="1">`) : row,
  );
  const mergeXml = merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><cols>${cols}</cols><sheetData>${sized.join("")}</sheetData>${mergeXml}${withLogo ? `<drawing r:id="rId1"/>` : ""}</worksheet>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd mmm yyyy"/></numFmts>
<fonts count="6"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FF0A2C4C"/><name val="Calibri"/></font><font><b/><sz val="13"/><color rgb="FF0C60E7"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF55606E"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F7"/></patternFill></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${wraps ? 13 : 12}">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1"/>
${wraps ? `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>\n` : ""}</cellXfs></styleSheet>`;
  const name = esc(doc.title.slice(0, 31).replace(/[\\/?*[\]:]/g, " "));
  const files: [string, string][] = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", styles],
    ["xl/worksheets/sheet1.xml", sheet],
  ];
  const entries: [string, Buffer][] = files.map(([n, c]) => [n, Buffer.from(c, "utf8")]);
  if (withLogo) {
    // A picture anchored at A1, 64 px on its longer side (1 px = 9525 EMU).
    const scale = 64 / Math.max(logo!.width, logo!.height);
    const cx = Math.round(logo!.width * scale * 9525);
    const cy = Math.round(logo!.height * scale * 9525);
    const drawing = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>76200</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>38100</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Property logo" descr="${esc(prop?.name ?? "Property")} logo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;
    entries[0] = ["[Content_Types].xml", Buffer.from(files[0][1].replace('<Default Extension="xml" ContentType="application/xml"/>', '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>').replace("</Types>", '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>'), "utf8")];
    entries.push(
      ["xl/worksheets/_rels/sheet1.xml.rels", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`, "utf8")],
      ["xl/drawings/drawing1.xml", Buffer.from(drawing, "utf8")],
      ["xl/drawings/_rels/drawing1.xml.rels", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>`, "utf8")],
      ["xl/media/image1.png", logo!.png],
    );
  }
  return zip(entries);
}

/** A minimal ZIP (deflate) — the container format of .xlsx. */
function zip(entries: [string, Buffer][]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, packed);
    centrals.push(central, n);
    offset += local.length + n.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}
