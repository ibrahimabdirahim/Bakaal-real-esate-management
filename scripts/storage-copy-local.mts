// Copies the documents stored on this server's disk to the S3 bucket (Cloudflare R2), keeping each file's
// key, so the database is not changed. Dry run by default (reports what it would do); `--apply` copies.
// Each file is checked against the checksum recorded at upload, never overwrites a bucket object, is read
// back to verify, and is never deleted locally. Settings: DATABASE_URL, the local folder (DOCUMENT_STORAGE_DIR
// or ./storage/documents) and the S3_* values, from the environment or a git-ignored `.env.storage`.
// Prints counts and document ids only, never a key or secret value.
// Usage: npm run storage:copy-local            (dry run)
//        npm run storage:copy-local -- --apply (copy)
import { existsSync } from "node:fs";

if (existsSync(".env.storage")) process.loadEnvFile(".env.storage");
const apply = process.argv.includes("--apply");
const missing = ["DATABASE_URL", "S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Not started: ${missing.join(", ")} not set. Nothing was read or copied.`);
  process.exit(1);
}
const { copyLocalDocumentsToS3 } = await import("@/server/storage-copy");
const { db } = await import("@/server/db");
const dbName = new URL(process.env.DATABASE_URL!).pathname.slice(1);
console.log(`${apply ? "COPYING" : "DRY RUN (nothing copied)"}: documents of database "${dbName}" to bucket "${process.env.S3_BUCKET}" at ${new URL(process.env.S3_ENDPOINT!).host}`);
const report = await copyLocalDocumentsToS3({ apply });
console.log(`${report.total} document record(s):`);
for (const [k, v] of Object.entries(report.counts)) if (v) console.log(`  ${k.padEnd(20)} ${v}`);
for (const p of report.problems) console.log(`  PROBLEM ${p.outcome} — document ${p.documentId}${p.detail ? `: ${p.detail}` : ""}`);
await db.$disconnect();
const ok = report.problems.length === 0;
console.log(ok ? (apply ? "COPY COMPLETE: every file is in the bucket and verified." : "DRY RUN OK: run again with --apply to copy.") : `${report.problems.length} PROBLEM(S): see above. Nothing was deleted or overwritten.`);
process.exit(ok ? 0 : 1);
