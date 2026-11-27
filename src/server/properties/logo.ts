// Property profile image (2026-11-26). An optional logo per property, kept in the existing private
// document storage (local folder, or the S3/R2 bucket when configured) under a random key, and served only
// by /api/properties/[id]/logo after an access check. The database holds the key and checksum, never the
// image. Every upload is checked on the server (size, real file type from its bytes, dimensions) and
// re-encoded: only a clean PNG we produced is ever stored or served (metadata stripped, at most 512 px).
import sharp from "sharp";
import { db } from "@/server/db";
import { audit } from "@/server/audit";
import { BusinessError, requirePermission, type Actor } from "@/server/auth/actor";
import { requireWorkingProperty } from "@/server/properties/access";
import { deleteStoredFile, readStoredFile, storeFile } from "@/server/storage";
import { errorFields, log } from "@/server/log";

/** The largest file accepted (before it is resized). */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
/** Shown to users: a square image of at least this size looks sharp everywhere. */
export const LOGO_RECOMMENDED = "Square image, at least 256 × 256 px (512 × 512 px ideal); JPEG, PNG or WebP up to 2 MB.";
const MIN_SIDE = 64;
const MAX_SIDE_IN = 8000;
const STORED_SIDE = 512;

type LogoType = "image/jpeg" | "image/png" | "image/webp";

/** The real type from the file's first bytes (the browser's stated type and the file name are not trusted). */
export function detectLogoType(b: Uint8Array): LogoType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/** Checks an upload and turns it into the stored PNG. Refusals are plain-language BusinessErrors. */
export async function normalizeLogo(bytes: Uint8Array): Promise<Buffer> {
  if (bytes.length === 0) throw new BusinessError("The image file is empty.");
  if (bytes.length > MAX_LOGO_BYTES) throw new BusinessError(`The image is larger than ${MAX_LOGO_BYTES / 1024 / 1024} MB. Choose a smaller file.`);
  if (!detectLogoType(bytes)) throw new BusinessError("Use a JPEG, PNG or WebP image. Other file types (including SVG, GIF, HEIC and PDF) are not accepted.");
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: "error" }).metadata();
  } catch {
    throw new BusinessError("The image could not be read. It may be damaged; try saving it again as JPEG or PNG.");
  }
  const w = meta.autoOrient?.width ?? meta.width ?? 0;
  const h = meta.autoOrient?.height ?? meta.height ?? 0;
  if (w < MIN_SIDE || h < MIN_SIDE) throw new BusinessError(`The image is too small (${w} × ${h} px). Use at least ${MIN_SIDE} × ${MIN_SIDE} px; ${LOGO_RECOMMENDED}`);
  if (w > MAX_SIDE_IN || h > MAX_SIDE_IN) throw new BusinessError(`The image is too large (${w} × ${h} px). Use at most ${MAX_SIDE_IN} px on each side.`);
  return sharp(bytes, { limitInputPixels: 40_000_000, pages: 1 })
    .rotate() // respect the camera's orientation
    .resize(STORED_SIDE, STORED_SIDE, { fit: "inside", withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toBuffer(); // no metadata is copied (sharp drops EXIF/ICC unless asked)
}

/**
 * Sets (file) or removes (null) a property's logo. Administrators and managers who may reach the property;
 * not on an archived property. Audited. The old image file is deleted once the change is saved.
 */
export async function setPropertyLogo(actor: Actor, propertyId: string, file: Uint8Array | null) {
  requirePermission(actor, "settings.manage");
  await requireWorkingProperty(actor, propertyId); // in the property's own selected context
  const before = await db.building.findUniqueOrThrow({ where: { id: propertyId }, select: { code: true, name: true, status: true, logoKey: true } });
  if (before.status === "ARCHIVED") throw new BusinessError("An archived property is read-only. Restore it first.");
  if (!file && !before.logoKey) return;
  const png = file ? await normalizeLogo(file) : null;
  const stored = png ? await storeFile(png, "image/png") : null;
  try {
    await db.$transaction(async (tx) => {
      await tx.building.update({
        where: { id: propertyId },
        data: { logoKey: stored?.key ?? null, logoSha256: stored?.sha256 ?? null, logoUpdatedAt: new Date(), logoUpdatedById: actor.id },
      });
      await audit(tx, actor, {
        action: stored ? "property.logo_set" : "property.logo_remove",
        entityType: "Building",
        entityId: propertyId,
        summary: `${stored ? (before.logoKey ? "Replaced" : "Added") : "Removed"} the profile image of ${before.code ?? before.name}`,
        after: stored ? { sha256: stored.sha256, bytes: png!.length } : null,
        propertyId,
      });
    });
  } catch (e) {
    if (stored) await deleteStoredFile(stored.key).catch(() => undefined); // nothing points at it
    throw e;
  }
  if (before.logoKey) {
    documentLogos.delete(before.logoKey);
    await deleteStoredFile(before.logoKey).catch((e) => log("warn", "Old property image could not be deleted", errorFields(e)));
  }
}

/** The stored PNG of a property's logo, or null (no logo, or the file is unavailable: callers fall back). */
export async function readLogo(key: string | null | undefined): Promise<Buffer | null> {
  if (!key) return null;
  try {
    return await readStoredFile(key);
  } catch (e) {
    log("warn", "Property image unavailable", errorFields(e));
    return null;
  }
}

export interface DocumentLogo {
  /** For PDF (DCTDecode): the logo on white, JPEG. */
  jpeg: Buffer;
  /** For Excel and screens: the stored PNG. */
  png: Buffer;
  width: number;
  height: number;
}

const documentLogos = new Map<string, DocumentLogo>();

/** The logo in the forms documents need, cached per stored file (a new image has a new key). */
export async function documentLogo(key: string | null | undefined): Promise<DocumentLogo | null> {
  if (!key) return null;
  const hit = documentLogos.get(key);
  if (hit) return hit;
  const png = await readLogo(key);
  if (!png) return null;
  try {
    const { data: jpeg, info } = await sharp(png).flatten({ background: "#ffffff" }).toColourspace("srgb").jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer({ resolveWithObject: true });
    const out = { jpeg, png, width: info.width, height: info.height };
    if (documentLogos.size > 100) documentLogos.clear();
    documentLogos.set(key, out);
    return out;
  } catch (e) {
    log("warn", "Property image could not be prepared for a document", errorFields(e));
    return null;
  }
}

/** The logo of a report's property, by its id (never for the portfolio). Null: the document draws the default mark. */
export async function logoForProperty(property: { scope: "PROPERTY" | "PORTFOLIO"; id?: string } | undefined): Promise<DocumentLogo | null> {
  if (!property || property.scope !== "PROPERTY" || !property.id) return null;
  const b = await db.building.findUnique({ where: { id: property.id }, select: { logoKey: true } });
  return documentLogo(b?.logoKey);
}
