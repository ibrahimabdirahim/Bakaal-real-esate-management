// Property profile image and branded documents (2026-11-26). Uploads are checked on the server (real type,
// size, dimensions) and re-encoded; set, replace and remove are audited and keep storage tidy; every PDF
// and Excel file carries its own property's image and identity (the portfolio its own); a property without
// an image gets the default mark; portfolio rows name their property. Test database only.
import { beforeEach, describe, expect, it } from "vitest";
import { inflateRawSync } from "node:zlib";
import sharp from "sharp";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import type { Actor } from "@/server/auth/actor";
import { createAgreement, createParty, createUnit } from "@/server/services/property";
import { issueBilling } from "@/server/services/billing";
import { recordPayment, verifyPayment } from "@/server/services/finance";
import { runReport } from "@/server/reports/catalog";
import { reportPdf } from "@/server/reports/pdf";
import { reportXlsx } from "@/server/reports/xlsx";
import { detectLogoType, documentLogo, logoForProperty, MAX_LOGO_BYTES, normalizeLogo, readLogo, setPropertyLogo } from "@/server/properties/logo";
import { readStoredFile } from "@/server/storage";
import { addMonths, monthStart, todayISO } from "@/lib/dates";

assertTestDatabase();

const today = todayISO();
let A = "";
let B = "";
const inA = (role: Actor["role"] = "ADMIN", id = "admin-a"): Actor => ({ ...actor(role, id), propertyIds: "ALL", propertyId: A });
const inB = (role: Actor["role"] = "ADMIN", id = "admin-b"): Actor => ({ ...actor(role, id), propertyIds: "ALL", propertyId: B });
const portfolio = (): Actor => ({ ...actor("ADMIN", "admin-all"), propertyIds: "ALL", propertyId: null });
const image = (w: number, h: number, format: "png" | "jpeg" | "webp", color = "#0c60e7") => sharp({ create: { width: w, height: h, channels: 4, background: color } })[format]().toBuffer();

/** The entries of a zip (an .xlsx), inflated. */
function unzip(zip: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let i = 0;
  while (zip.readUInt32LE(i) === 0x04034b50) {
    const size = zip.readUInt32LE(i + 18), nameLen = zip.readUInt16LE(i + 26), extra = zip.readUInt16LE(i + 28);
    const name = zip.subarray(i + 30, i + 30 + nameLen).toString();
    out.set(name, inflateRawSync(zip.subarray(i + 30 + nameLen + extra, i + 30 + nameLen + extra + size)));
    i += 30 + nameLen + extra + size;
  }
  return out;
}
/** The text drawn in a PDF (its content streams, inflated), plus the raw file. */
function pdfText(buf: Buffer): string {
  const raw = buf.toString("latin1");
  const parts = [raw];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      parts.push(inflateRawSync(Buffer.from(m[1], "latin1").subarray(2)).toString("latin1"));
    } catch {
      // an image stream
    }
  }
  return parts.join("\n");
}
const hexOf = (s: string) => Buffer.from(s, "latin1").toString("hex");

beforeEach(async () => {
  await resetTestData();
  A = (await db.building.create({ data: { name: "Green Valley Apartments", code: "GVA-01", address: "Ngong Road", city: "Nairobi", country: "Kenya", contactPhone: "0700 000 001" } })).id;
  B = (await db.building.create({ data: { name: "Sunrise Residency", code: "SUN-02", city: "Mombasa", country: "Kenya" } })).id;
  const u = (await createUnit(inA("MANAGER"), { unitNumber: "101", floor: null, unitType: null, notes: null })).id;
  const t = (await createParty(inA(), { displayName: "Alice Green", phone: "0711 000 001", email: null, idNumber: null, notes: null })).id;
  await createAgreement(inA("MANAGER"), { type: "RENTAL", unitId: u, partyId: t, reference: null, startDate: addMonths(monthStart(today), -1), endDate: null, rentAmount: 3000000, managementFeeAmount: null, dueDay: 5, graceDays: null, purchaseDate: null, ownershipEvidence: null, lateFeeTerms: null, allocationTerms: null, notes: null });
  await issueBilling(inA("FINANCE"), addMonths(monthStart(today), -1));
  const p = await recordPayment(inA("FINANCE", "fin-1"), { partyId: t, method: "MPESA", reference: "LOGO1", amount: 1000000, receivedDate: today, evidenceNote: null });
  await verifyPayment(inA("FINANCE", "fin-2"), p.id);
});

describe("upload checks (server side)", () => {
  it("accepts JPEG, PNG and WebP, and stores a clean PNG of at most 512 px", async () => {
    for (const f of ["png", "jpeg", "webp"] as const) {
      const out = await normalizeLogo(await image(1200, 800, f));
      expect(detectLogoType(out)).toBe("image/png");
      const meta = await sharp(out).metadata();
      expect(Math.max(meta.width!, meta.height!)).toBe(512);
      expect(meta.exif).toBeUndefined();
    }
  });
  it("keeps a small image small (no enlargement)", async () => {
    const meta = await sharp(await normalizeLogo(await image(200, 200, "png"))).metadata();
    expect([meta.width, meta.height]).toEqual([200, 200]);
  });
  it("refuses other types by their bytes, whatever the name or stated type", async () => {
    const gif = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "latin1");
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const pdf = Buffer.from("%PDF-1.4\n");
    for (const b of [gif, svg, pdf]) await expect(normalizeLogo(b)).rejects.toThrow(/JPEG, PNG or WebP/);
  });
  it("refuses an oversized file, a tiny image, an empty file and a damaged image", async () => {
    const big = Buffer.concat([await image(64, 64, "png"), Buffer.alloc(MAX_LOGO_BYTES)]);
    await expect(normalizeLogo(big)).rejects.toThrow(/larger than 2 MB/);
    await expect(normalizeLogo(await image(40, 40, "png"))).rejects.toThrow(/too small/);
    await expect(normalizeLogo(Buffer.alloc(0))).rejects.toThrow(/empty/);
    const png = await image(300, 300, "png");
    await expect(normalizeLogo(Buffer.concat([png.subarray(0, 40), Buffer.alloc(200)]))).rejects.toThrow(/could not be read/);
  });
});

describe("set, replace and remove", () => {
  it("adds, replaces (old file deleted) and removes the image, audited, without touching anything else", async () => {
    const before = await db.building.findUniqueOrThrow({ where: { id: A } });
    await setPropertyLogo(inA(), A, await image(600, 600, "png"));
    const one = await db.building.findUniqueOrThrow({ where: { id: A } });
    expect(one.logoKey).toBeTruthy();
    expect(await readLogo(one.logoKey)).not.toBeNull();
    // Nothing but the image fields changed.
    expect({ ...one, logoKey: null, logoSha256: null, logoUpdatedAt: null, logoUpdatedById: null, updatedAt: null }).toEqual({ ...before, updatedAt: null });

    await setPropertyLogo(inA(), A, await image(600, 600, "jpeg", "#ff0000"));
    const two = await db.building.findUniqueOrThrow({ where: { id: A } });
    expect(two.logoKey).not.toBe(one.logoKey);
    await expect(readStoredFile(one.logoKey!)).rejects.toThrow(); // the replaced file is gone

    await setPropertyLogo(inA(), A, null);
    const three = await db.building.findUniqueOrThrow({ where: { id: A } });
    expect(three.logoKey).toBeNull();
    await expect(readStoredFile(two.logoKey!)).rejects.toThrow();
    const events = await db.auditEvent.findMany({ where: { entityId: A, action: { startsWith: "property.logo" } }, orderBy: { id: "asc" } });
    expect(events.map((e) => [e.action, e.buildingId])).toEqual([["property.logo_set", A], ["property.logo_set", A], ["property.logo_remove", A]]);
  });

  it("is refused for another property, for roles without settings access, and on an archived property", async () => {
    const limitedB: Actor = { ...actor("ADMIN", "lim-b"), propertyIds: [B], propertyId: B };
    await expect(setPropertyLogo(limitedB, A, await image(300, 300, "png"))).rejects.toThrow(/not found/);
    await expect(setPropertyLogo(inA("FINANCE"), A, await image(300, 300, "png"))).rejects.toThrow();
    await db.building.update({ where: { id: B }, data: { status: "ARCHIVED" } });
    await expect(setPropertyLogo(inB(), B, await image(300, 300, "png"))).rejects.toThrow(/archived/);
    expect((await db.building.findMany({ where: { logoKey: { not: null } } })).length).toBe(0);
  });

  it("falls back gracefully when the stored file is missing", async () => {
    await db.building.update({ where: { id: A }, data: { logoKey: "2026/11/00000000-0000-0000-0000-000000000000.png", logoSha256: "x" } });
    expect(await logoForProperty({ scope: "PROPERTY", id: A })).toBeNull();
    const r = await runReport(inA(), "collections", {});
    if (!("doc" in r)) throw new Error("no doc");
    expect(reportPdf(r.doc, { logo: await logoForProperty(r.doc.property) }).length).toBeGreaterThan(1000); // the default mark is drawn
  });
});

describe("branded documents", () => {
  it("puts property A's image and identity in its PDF; B's PDF has B's identity and the default mark", async () => {
    await setPropertyLogo(inA(), A, await image(500, 300, "png"));
    const a = await runReport(inA(), "collections", {});
    const b = await runReport(inB(), "collections", {});
    if (!("doc" in a) || !("doc" in b)) throw new Error("no doc");
    const logo = await logoForProperty(a.doc.property);
    expect(logo).not.toBeNull();
    expect((await sharp(logo!.jpeg).metadata()).channels).toBe(3); // RGB, as the PDF declares
    const pdfA = pdfText(reportPdf(a.doc, { logo }));
    expect(pdfA).toContain("/Subtype /Image");
    expect(pdfA).toContain("/DCTDecode");
    expect(pdfA).toContain("/Im1 Do");
    for (const t of ["GREEN VALLEY APARTMENTS", "Property code: GVA-01", "Ngong Road, Nairobi, Kenya", "0700 000 001", "COLLECTIONS REPORT", "Page 1 of 1"]) expect(pdfA).toContain(hexOf(t));
    expect(pdfA).not.toContain(hexOf("Sunrise"));
    const pdfB = pdfText(reportPdf(b.doc, { logo: await logoForProperty(b.doc.property) }));
    expect(pdfB).not.toContain("/Subtype /Image");
    expect(pdfB).toContain(hexOf("SR")); // Sunrise Residency's initials in the default mark
    expect(pdfB).toContain(hexOf("SUNRISE RESIDENCY"));
    expect(pdfB).not.toContain(hexOf("Green Valley"));
  });

  it("puts the image and identity at the top of the Excel sheet; the data rows stay plain cells", async () => {
    await setPropertyLogo(inA(), A, await image(400, 400, "webp"));
    const a = await runReport(inA(), "collections", {});
    if (!("doc" in a)) throw new Error("no doc");
    const logo = await logoForProperty(a.doc.property);
    const files = unzip(reportXlsx(a.doc, { logo }));
    expect(files.has("xl/media/image1.png")).toBe(true);
    expect(files.get("xl/drawings/drawing1.xml")!.toString()).toContain("Green Valley Apartments logo");
    expect(files.get("[Content_Types].xml")!.toString()).toContain('Extension="png"');
    const sheet = files.get("xl/worksheets/sheet1.xml")!.toString();
    expect(sheet).toContain('<drawing r:id="rId1"/>');
    for (const t of ["GREEN VALLEY APARTMENTS", "Property code: GVA-01", "Ngong Road, Nairobi, Kenya", "COLLECTIONS REPORT"]) expect(sheet).toContain(t);
    expect(sheet).toContain(">LOGO1<"); // the payment reference, still a normal cell
    // Without an image: no picture, the identity text is still there.
    const plain = unzip(reportXlsx(a.doc));
    expect(plain.has("xl/media/image1.png")).toBe(false);
    expect(plain.get("xl/worksheets/sheet1.xml")!.toString()).toContain("GREEN VALLEY APARTMENTS");
  });

  it("gives the portfolio its own identity (never one property's image) and names each row's property", async () => {
    await setPropertyLogo(inA(), A, await image(300, 300, "png"));
    const all = await runReport(portfolio(), "collections", {});
    if (!("doc" in all)) throw new Error("no doc");
    expect(await logoForProperty(all.doc.property)).toBeNull();
    const pdf = pdfText(reportPdf(all.doc, { logo: await logoForProperty(all.doc.property) }));
    expect(pdf).toContain(hexOf("BAKAAL PROPERTY PORTFOLIO"));
    expect(pdf).not.toContain("/Subtype /Image");
    expect(pdf).not.toContain(hexOf("GREEN VALLEY APARTMENTS"));
    const receipts = all.doc.sections.find((s) => s.rows.length)!;
    expect(receipts.columns[0]).toMatchObject({ key: "_property", label: "Property" });
    expect(receipts.rows.map((r) => r._property)).toEqual(["GVA-01"]);
    expect(all.doc.notes[0]).toMatch(/^All properties/);
    expect(unzip(reportXlsx(all.doc)).get("xl/worksheets/sheet1.xml")!.toString()).toContain("BAKAAL PROPERTY PORTFOLIO");
  });

  it("caches the document image per stored file; a replaced image is a new file", async () => {
    await setPropertyLogo(inA(), A, await image(300, 300, "png"));
    const k1 = (await db.building.findUniqueOrThrow({ where: { id: A } })).logoKey;
    expect(await documentLogo(k1)).toBe(await documentLogo(k1));
    await setPropertyLogo(inA(), A, await image(300, 300, "png", "#00ff00"));
    const k2 = (await db.building.findUniqueOrThrow({ where: { id: A } })).logoKey;
    expect(k2).not.toBe(k1);
    expect((await documentLogo(k2))!.png.equals((await documentLogo(k1))?.png ?? Buffer.alloc(0))).toBe(false);
  });
});
