# Deploying BAKAAL to production (Render + Neon + Cloudflare R2)

Production: the app on **Render**, the database on **Neon** (PostgreSQL 18), uploaded documents in a
private **Cloudflare R2** bucket. Nothing deploys by itself: the database migration is applied by hand,
and Render builds the code when `main` is pushed. Never put a credential in this repository, in chat or
in a screenshot.

## Next release — status 2026-11-25 (not deployed)

The branch `audit-fixes-2026-10-29` holds unit types, unit registration and retirement, tenant move-out,
agreement expiry and billing eligibility, the reports workspace and the Billing & Payments changes. Local
checks are green (lint, typecheck, unit, integration, build, workflow, smoke, storage-restart). Before it
can go live:

| Prerequisite | State |
|---|---|
| Work committed and the branch pushed (not `main`) | Waiting for the owner's approval |
| Neon password rotated (it was exposed before 2026-10-29) | **Confirm**: section 1a |
| R2 bucket and token; `npm run storage:check` passes | **Not done**: section 1b |
| Documents already in production counted (and kept, if any) | **Not done**: section 1b, step 5 |
| Render: Node 24 (`.node-version`), the `S3_*` variables, the commit live now noted | **Not done**: section 1c |
| Neon backup branch, then the **five** pending migrations | **Not done**: section 2 |

The 2026-10-29 table below is kept as the record of that release. Since then three commits were pushed
to `main` (`75e5037`, `0f2be4a`, `fe4a99c`); if Render deploys `main` automatically, one of them is live
now. Check Render → **Events** before the release and use that commit as the rollback point.

## Production status — 2026-10-29

| Item | State | Evidence |
|---|---|---|
| Code | **Live: `47503be`** (main) | `/api/health` exists (old code had none); nonce CSP and HSTS on every page |
| Database | **Migrated**: 8 migrations, `20261029120000_billed_charges` applied | `npm run db:neon:status` → up to date; `/api/health` `latestMigration` |
| Backup before the migration | `~/Bakaal-db-backups/2026-10-29_neon_before-billed-charges/` (not in git) | checksum OK, restore-tested |
| Access control | Verified live | anonymous and forged-cookie requests: pages → sign-in, APIs → 401; HTTP → HTTPS |
| Security headers | Verified live | CSP (nonce, strict-dynamic, frame-ancestors none, upgrade-insecure-requests), HSTS, COOP, nosniff, DENY |
| **Document storage** | **NOT persistent** — `storageKind: "local"` | no R2 bucket or credentials exist yet → do 1b, then set the Render variables |
| **Neon password** | **NOT rotated** — still the exposed one | do 1a now |
| Signed-in smoke test | Not run on production (no test account; no real records to touch) | run section 3 yourself after 1a/1b |

Until storage shows `"storageKind":"s3"`, do not upload documents in production: they would be lost at
the next deploy or restart.

## 1. One-time set-up (owner, in the providers' consoles)

### 1a. Rotate the Neon password (if not done since it was exposed)

Neon console → the project → **Branches** → the production branch → **Roles** → `neondb_owner` →
**Reset password**. Then update the password part (between `neondb_owner:` and `@`) in:
- `.env.neon` on this computer (both lines), and
- Render → the service → **Environment**: `DATABASE_URL` and `DIRECT_DATABASE_URL`.

Check from this computer: `npm run db:neon:check` (read-only).

### 1b. Cloudflare R2 bucket (free tier: 10 GB storage)

1. Cloudflare dashboard → **R2 Object Storage** → **Create bucket**: name `bakaal-documents`, location
   automatic. Leave **Public access disabled** (the default); do not add a custom domain or `r2.dev` URL.
2. R2 → **Manage API tokens** → **Create API token**: permission **Object Read & Write**, applied to the
   `bakaal-documents` bucket only; no expiry or a long one you record. Copy the **Access Key ID**, the
   **Secret Access Key** and the **S3 endpoint** (`https://<account-id>.r2.cloudflarestorage.com`) —
   the secret is shown once.
3. Optional: R2 bucket → **Settings** → object lifecycle: none (documents are kept).
4. **Prove it works before production uses it** (on this computer): put the five values in a git-ignored
   file `.env.storage` in the project folder —
   `DOCUMENT_STORAGE=s3`, `S3_ENDPOINT=…`, `S3_BUCKET=bakaal-documents`, `S3_ACCESS_KEY_ID=…`,
   `S3_SECRET_ACCESS_KEY=…` (plus `S3_REGION=auto`) — then run `npm run storage:check`. It stores a test
   file in the bucket, reads it back, compares it and deletes it, and prints only the bucket and host.
   It must end with `STORAGE CHECK PASSED`. Delete `.env.storage` afterwards (the values live in Render).
5. **Documents already uploaded while production used local disk** (added 2026-11-23, corrected 2026-11-25).
   Those files live on the current Render instance only and are lost at the next deploy, restart or
   environment change (each replaces the instance). **First count them**, read-only, in the Neon console
   → SQL Editor: `SELECT count(*) FROM "Document";`. If it is 0, skip the rest of this step.
   The copy tool below is part of the *new* release, so it is **not available on an instance still running
   the 2026-10-29 code**, and deploying the release to get it would itself replace the disk. If the count is
   above 0 before this release, save each document from the app (open it and download it) before
   deploying, and attach it again once production stores documents in R2; files that are already missing
   (after an earlier restart) cannot be recovered.
   The tool is for an instance that already runs this release with `DOCUMENT_STORAGE=local`: copy the
   files *before* switching `DOCUMENT_STORAGE` to `s3`: in the Render **Shell** of the running service (where
   `DATABASE_URL` is already set), with the S3 values exported for that shell session only, run
   `npm run storage:copy-local` (a dry run: it reports what it would copy and any problem) and then
   `npm run storage:copy-local -- --apply`. Each file keeps its key (no database change), is checked
   against the checksum recorded at upload, never overwrites an object already in the bucket, is read
   back to verify, and is never deleted from the disk. It must end with `COPY COMPLETE`; any
   `PROBLEM` line names the document (missing, checksum mismatch, different object in the bucket) for a
   person to resolve. Then set the Render variables (1c) and redeploy. Rollback: set
   `DOCUMENT_STORAGE=local` again; the local files were not touched (until the instance is replaced).
   If nothing was ever uploaded in production, there is nothing to copy (the dry run reports 0).

### 1c. Render service settings

Render → the web service:

| Setting | Value |
|---|---|
| Build command | `npm ci && npm run build` |
| Start command | `npx next start -p $PORT` (Render sets `PORT`; `npm start` is for this computer: port 3001) |
| Health check path | `/api/health` |
| Instance | one instance (the failed-sign-in limit is kept in memory) |
| Node.js | **24**, from `.node-version` in the repository (added 2026-11-25). Do not set a `NODE_VERSION` variable on Render: it would override the file. |
| Auto-deploy branch | `main` (check it in Settings → Build & Deploy): pushing any other branch deploys nothing |

Why Node 24: the scripts run in the Render Shell (`storage:copy-local`, `user:create-admin`) are TypeScript
files Node runs directly (Node 22.18 or later), `prisma.config.ts` uses `process.loadEnvFile`, and Prisma 7
needs Node 20.19 / 22.12 or later. Everything is tested on Node 24.

The build needs the development dependencies (the Prisma CLI for `prisma generate`, TypeScript,
Tailwind). `npm ci` skips them when `NODE_ENV=production` is set *at build time*; the 2026-10-29 build
installed them, so keep the build settings as they were and check the build log if `prisma generate` or
`next build` reports a missing package.

**Environment** (set as secret values; never in the repository):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` (Render's default for Node) |
| `DATABASE_URL` | Neon **pooled** string (host contains `-pooler`), ending `?sslmode=verify-full` |
| `DIRECT_DATABASE_URL` | Neon **direct** string (no `-pooler`), ending `?sslmode=require` |
| `DOCUMENT_STORAGE` | `s3` |
| `S3_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` |
| `S3_BUCKET` | `bakaal-documents` |
| `S3_ACCESS_KEY_ID` | from 1b |
| `S3_SECRET_ACCESS_KEY` | from 1b |
| `S3_REGION` | `auto` |
| `S3_PREFIX` | optional, default `documents/` (the key prefix inside the bucket); leave unset |
| `DOCUMENT_MAX_MB` | optional, default `10` |
| `ERROR_ALERT_WEBHOOK_URL` | optional: a webhook (e.g. Slack incoming webhook) that receives every logged error |

Do **not** set `DOCUMENT_STORAGE_DIR` or a persistent disk: documents go to R2.

## 2. Deploy (in this order)

Do steps 1–5 in one sitting and step 5 straight after step 4: the new code needs the new tables (it fails
against the old database), and once migrated, the old code can no longer end a rental agreement (see the
trigger below). Before step 1, the prerequisites at the top of this file must be done, including R2 (1b),
the document count (1b step 5) and the Render settings (1c), and the commit currently live must be noted.

```bash
# 0. On this computer, the branch must be green (all local; the test databases only):
npm run lint && npm run typecheck && npm test && npm run test:integration \
  && npm run build && npm run test:workflow && npm run test:smoke && npm run test:storage-restart

# 1. Neon backup: console → Branches → Create branch from the production branch,
#    name it e.g. backup-2026-MM-DD-before-move-out (instant, copy-on-write). Note its name.

# 2. What is pending (read-only):
npm run db:neon:status
#    expected: exactly these five, in this order —
#      20261120095119_unit_types
#      20261120152751_move_out
#      20261120152755_move_out_safeguards
#      20261123140359_move_out_cancel
#      20261123140400_move_out_lifecycle_guards

# 3. Apply them (owner approval required):
npm run db:neon:deploy -- --confirm
npm run db:neon:status          # "Database schema is up to date!"

# 4. Publish the code (Render builds and starts it). Do not end rental agreements between 3 and 4.
git switch main
git merge --ff-only audit-fixes-2026-10-29
git push origin main

# 5. Watch the build in Render → Events / Logs, then section 3.
```

**What the five migrations do** (checked 2026-11-25; the files match what dev and test applied):

| Migration | Change | Existing data |
|---|---|---|
| `20261120095119_unit_types` | New table `UnitType` (unique key, length checks) | Untouched |
| `20261120152751_move_out` | New enums `MoveOutStatus`, `UnitReadiness`; new values in `DocumentCategory` and `DocumentOwner`; nullable columns `Unit.readiness`, `WorkOrder.moveOutId`; new tables `MoveOut`, `MeterReading` with foreign keys | Untouched (nullable columns: no table rewrite) |
| `20261120152755_move_out_safeguards` | Meter readings append-only; move-outs never deleted (triggers on the new tables) | Untouched |
| `20261123140359_move_out_cancel` | `CANCELLED` move-out status; four nullable columns on `MoveOut`; its unique index becomes a plain one | Untouched (new table) |
| `20261123140400_move_out_lifecycle_guards` | One open move-out per agreement (exclusion constraint), checks, updated move-out guard, and a **new trigger on `Agreement`**: an active rental agreement can only be ended while its move-out is being finalised | Untouched; changes behaviour (below) |

Nothing is dropped, deleted or rewritten, and no existing row is changed. Each migration runs in its own
transaction, in the order above; the last needs the `CANCELLED` value committed by the one before. Locks
are short (new tables, nullable columns, one trigger on `Agreement`). If one fails, the ones before it stay
applied: read the message, fix the cause, and run step 3 again (`npx prisma migrate resolve` only if
Prisma marks the failed one and the cause is understood).

## 3. Check after the deploy

1. `https://<render-url>/api/health` →
   `{"status":"ok","database":"ok","storage":"ok","storageKind":"s3","latestMigration":"20261123140400_move_out_lifecycle_guards",...}`.
   `storage: "unwritable"` means the R2 settings are wrong (endpoint, bucket or key).
2. Sign in; open Dashboard, Units & Accounts, Agreements, Billing & Payments (preview only, do not issue),
   Payments, Expenses, Maintenance, Staff, Move-Outs, Reports and Settings. Sign in with a non-admin role
   too and check that restricted pages are refused.
3. Upload a test document to a record and open it. Then **restart the service** (Render → Manual
   Deploy → Restart service) and open it again: it must still open (files live in R2, not on the server).
   Remove it afterwards (removal keeps it for the audit trail).
4. Render → **Logs**: lines are JSON; search `"level":"error"`.
5. If documents were saved before the release (1b step 5), attach them again and open each.

## 4. If something goes wrong

Migrations cannot be undone by Prisma. Prefer fixing forward; restoring the database is the last resort.

| Problem | What to do |
|---|---|
| Step 3 (a migration) fails | That migration changed nothing (its own transaction); earlier ones stay. Read the message, fix, run step 3 again. The old code keeps running meanwhile. |
| The new code misbehaves after step 4 | Render → **Manual deploy** → the commit that was live before (noted in the prerequisites). The schema change is additive, so the old code starts, but: it **cannot end a rental agreement** (the new `Agreement` trigger refuses it), it has no move-out pages, and records using the new document categories may not display. Use it only as a short stop-gap; bill through the new code only. |
| Data were damaged | Neon → the backup branch from step 1: restore it as the production branch (Neon "Restore" / reset from parent), or point `DATABASE_URL` to it. **Everything entered after the backup is lost.** Then redeploy the commit that matches that schema (the old one: the backup has none of the five migrations). Documents in R2 are not affected by a database restore; files whose records are lost stay private and unused. |
| `storage: "unwritable"` | Check the five `S3_*` variables and that the token covers the bucket; redeploy. Uploads fail with a message until fixed; nothing half-saves. Do not switch back to `DOCUMENT_STORAGE=local` once documents are in R2: they would no longer open (they stay in the bucket). |
| Database unreachable (`503` from `/api/health`) | Neon status page; check `DATABASE_URL`; Render restarts on failed health checks. |

## 5. Ongoing

- **Backups**: Neon keeps point-in-time history (plan-dependent window); before any future migration,
  create a backup branch (step 1). R2 objects are written once and never overwritten.
- **Before each release**: the checks in step 0 (`npm run test:storage-restart`: documents survive an
  app restart; uses a local test bucket and `bakaal_test`), then `npm run db:neon:status`.
- **Monitoring**: Render health checks on `/api/health`; errors as JSON lines in the logs, and to
  `ERROR_ALERT_WEBHOOK_URL` when set.
- **Scale**: measured 2026-10-29 at 2,880 invoices / 1,920 payments: invoice list ~100 ms, dashboard
  ~130 ms, arrears report ~240 ms. Revisit database-level paging of the lists beyond ~10,000 invoices.
