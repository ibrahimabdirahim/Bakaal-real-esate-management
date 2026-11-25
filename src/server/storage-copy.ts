// Moving documents from local storage to the S3 bucket (Cloudflare R2), 2026-11-23. See
// scripts/storage-copy-local.mts and docs/DEPLOYMENT.md. Reads document records only; changes none.
import { db } from "@/server/db";
import { ALLOWED_TYPES, copyLocalFileToS3, type AllowedType, type CopyOutcome } from "@/server/storage";

export interface CopyReport {
  total: number;
  counts: Record<CopyOutcome, number>;
  problems: { documentId: string; key: string; outcome: CopyOutcome; detail?: string }[];
}

/**
 * Every document record (attached, staged or removed — removed files are kept as history) checked or
 * copied to the bucket, one at a time. Problems are listed by document id and key (never file contents).
 */
export async function copyLocalDocumentsToS3({ apply }: { apply: boolean }): Promise<CopyReport> {
  const docs = await db.document.findMany({ select: { id: true, storageKey: true, sha256: true, mimeType: true }, orderBy: { uploadedAt: "asc" } });
  const counts = { "would-copy": 0, copied: 0, "already-in-bucket": 0, "missing-locally": 0, "checksum-mismatch": 0, "conflict-in-bucket": 0, failed: 0 } satisfies Record<CopyOutcome, number>;
  const problems: CopyReport["problems"] = [];
  for (const d of docs) {
    const r = d.mimeType in ALLOWED_TYPES ? await copyLocalFileToS3(d.storageKey, d.sha256, d.mimeType as AllowedType, apply) : { outcome: "failed" as const, detail: `unexpected type ${d.mimeType}` };
    counts[r.outcome]++;
    if (!["would-copy", "copied", "already-in-bucket"].includes(r.outcome)) problems.push({ documentId: d.id, key: d.storageKey, outcome: r.outcome, detail: r.detail });
  }
  return { total: docs.length, counts, problems };
}
