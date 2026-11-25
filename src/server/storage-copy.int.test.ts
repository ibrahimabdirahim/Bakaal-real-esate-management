// Copying documents from local storage to the S3 bucket (Cloudflare R2), 2026-11-23: dry run first,
// checksums verified, never overwriting a bucket object or deleting a local file, database unchanged.
// Against an in-memory test bucket and a temporary folder; the test database only.
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import { createParty } from "@/server/services/property";
import { documentForDownload } from "@/server/services/documents";
import { storeFile } from "@/server/storage";
import { copyLocalDocumentsToS3 } from "@/server/storage-copy";
import { startFakeS3, type FakeS3 } from "@/server/fake-s3";

assertTestDatabase();

const admin = actor("ADMIN");
const KEY = "TESTACCESSKEY";
const ENV = ["DOCUMENT_STORAGE", "DOCUMENT_STORAGE_DIR", "S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "S3_REGION", "S3_PREFIX"] as const;
const pdf = (s: string) => new TextEncoder().encode(`%PDF-1.4\n% ${s}\n%%EOF\n`);

let s3: FakeS3;
let dir: string;
const saved: Partial<Record<(typeof ENV)[number], string | undefined>> = {};

beforeAll(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  s3 = await startFakeS3(KEY);
});
afterAll(async () => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await s3.close();
});
beforeEach(async () => {
  await resetTestData();
  dir = await mkdtemp(path.join(tmpdir(), "bakaal-copy-"));
  delete process.env.S3_PREFIX;
  Object.assign(process.env, { DOCUMENT_STORAGE: "local", DOCUMENT_STORAGE_DIR: dir, S3_ENDPOINT: s3.endpoint, S3_BUCKET: s3.bucket, S3_ACCESS_KEY_ID: KEY, S3_SECRET_ACCESS_KEY: "test-secret", S3_REGION: "auto" });
  s3.objects.clear();
  s3.failWith = null;
});

/** A document saved the way the application saves it on local storage, attached to an account. */
async function localDoc(partyId: string, label: string) {
  const { key, sha256 } = await storeFile(pdf(label), "application/pdf");
  return db.document.create({ data: { ownerType: "PARTY", ownerId: partyId, category: "OTHER", originalName: `${label}.pdf`, storageKey: key, mimeType: "application/pdf", sizeBytes: pdf(label).length, sha256, uploadedById: admin.id, attachedAt: new Date() } });
}
const files = async (d: string): Promise<string[]> => (await readdir(d, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);

describe("copying local documents to the bucket", () => {
  it("dry run reports and copies nothing; --apply copies and verifies; a second run finds them there; nothing local is deleted", async () => {
    const p = await createParty(admin, { displayName: "Docs", phone: null, email: null, idNumber: null, notes: null });
    const [a, b] = [await localDoc(p.id, "lease"), await localDoc(p.id, "id-card")];
    const rows = await db.document.findMany({ orderBy: { id: "asc" } });

    const dry = await copyLocalDocumentsToS3({ apply: false });
    expect(dry).toMatchObject({ total: 2, counts: { "would-copy": 2, copied: 0 }, problems: [] });
    expect(s3.objects.size).toBe(0);

    const run = await copyLocalDocumentsToS3({ apply: true });
    expect(run).toMatchObject({ counts: { copied: 2 }, problems: [] });
    expect([...s3.objects.keys()].sort()).toEqual([`test-documents/${a.storageKey}`, `test-documents/${b.storageKey}`].sort());
    expect(await files(dir)).toHaveLength(2); // local files kept
    expect(await db.document.findMany({ orderBy: { id: "asc" } })).toEqual(rows); // database unchanged

    expect(await copyLocalDocumentsToS3({ apply: true })).toMatchObject({ counts: { "already-in-bucket": 2, copied: 0 }, problems: [] });
    // Switched to the bucket, the document opens as before (same key, permission-checked route).
    process.env.DOCUMENT_STORAGE = "s3";
    const got = await documentForDownload(admin, a.id);
    expect(Buffer.from(got!.bytes).toString()).toContain("lease");
  });

  it("reports a missing file, a file that does not match its checksum and a different object already in the bucket; overwrites and deletes nothing", async () => {
    const p = await createParty(admin, { displayName: "Problems", phone: null, email: null, idNumber: null, notes: null });
    const [gone, changed, clash, fine] = [await localDoc(p.id, "gone"), await localDoc(p.id, "changed"), await localDoc(p.id, "clash"), await localDoc(p.id, "fine")];
    await rm(path.join(dir, gone.storageKey));
    await writeFile(path.join(dir, changed.storageKey), pdf("tampered"));
    s3.objects.set(`test-documents/${clash.storageKey}`, { body: Buffer.from(pdf("someone else")), type: "application/pdf" });

    const run = await copyLocalDocumentsToS3({ apply: true });
    expect(run.counts).toMatchObject({ copied: 1, "missing-locally": 1, "checksum-mismatch": 1, "conflict-in-bucket": 1 });
    expect(run.problems.map((x) => [x.documentId, x.outcome]).sort()).toEqual(
      [[gone.id, "missing-locally"], [changed.id, "checksum-mismatch"], [clash.id, "conflict-in-bucket"]].sort(),
    );
    expect(s3.objects.get(`test-documents/${clash.storageKey}`)!.body.toString()).toContain("someone else"); // not overwritten
    expect(s3.objects.has(`test-documents/${changed.storageKey}`)).toBe(false); // a mismatching file is not copied
    expect(s3.objects.has(`test-documents/${fine.storageKey}`)).toBe(true);
  });

  it("a bucket failure is reported per file, not hidden, and nothing is marked copied", async () => {
    const p = await createParty(admin, { displayName: "Outage", phone: null, email: null, idNumber: null, notes: null });
    await localDoc(p.id, "one");
    s3.failWith = 503;
    const run = await copyLocalDocumentsToS3({ apply: true });
    expect(run.counts).toMatchObject({ copied: 0, failed: 1 });
    expect(run.problems[0].detail).toMatch(/HTTP 503/);
  });
});
