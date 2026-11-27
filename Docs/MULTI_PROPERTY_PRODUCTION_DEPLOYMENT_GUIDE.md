# BAKAAL — Multi-Property Production Deployment Guide

**Status:** a plan only. **Nothing in this guide has been run against production.** Every step needs the owner's go-ahead on the day.

## 0. Preconditions

1. The owner has approved the D1–D18 defaults (or changes) in `Docs/DECISIONS.md`. In particular D1 (the code `BKL-01`) — once migrated the code is immutable.
2. The working tree is reviewed and committed on a branch, a pull request is approved and merged by the owner. (Not done: this implementation was left uncommitted.)
3. All checks of `MULTI_PROPERTY_FINAL_VERIFICATION_CHECKLIST.md` §A pass on the merged commit.
4. A quiet time is agreed (the migration takes a few seconds on the current data size; app writes should pause).

## 1. Back up production first

1. In Neon, create a **backup branch** of the production branch named e.g. `pre-multi-property-YYYY-MM-DD`. Do not delete it until the release is signed off.
2. Also take a logical dump with the project's usual procedure, record its checksum, and test-restore it into a scratch database (as was done for dev on 2026-11-25).
3. Record row counts of every table (the same query used for dev, see `~/Bakaal-db-backups/2026-11-25_bakaal_dev_before-multi-property/RECOVERY.md`).

## 2. Dry run on a copy

1. Create a Neon branch from the backup branch (a copy of production).
2. Run `npx prisma migrate deploy` against that copy only.
3. Run `npm run db:check` against it (all checks must pass) and compare row counts (only new tables/columns differ).
4. Check the back-fill: one property with code `BKL-01`; every administrator `allProperties = true`; every other active user has exactly one access row; every account has an origin property.
5. If anything differs, stop. Delete the copy branch; production is untouched.

## 3. Migrate production

1. Pause writes (maintenance notice to staff).
2. `npx prisma migrate deploy` with the production connection string (one migration: `20261125200000_multi_property_foundation`).
3. `npm run db:check` against production: must pass.
4. Deploy the merged commit to Render with the usual procedure. No environment variable changes are needed.
5. Sign in as the administrator: the top bar shows "BKL-01 · …". Open Dashboard, Units, Invoices, Payments, Expenses, Reports, Settings → User Management: figures must equal those before the release.
6. Ask each other user to sign in and check they see what they saw before.

## 4. Rollback

- **Before any new data is written:** restore from the Neon backup branch (point the production branch at it, or restore from the dump) and redeploy the previous commit.
- **After new data is written:** do not drop columns. The previous release ignores the new columns and tables, so redeploying the previous commit is safe; the new data stays and is used again on the next attempt. Note that the triggers stay active (they only refuse cross-property mixing, which the previous release never does with one property).

## 5. After the release

- Do **not** add a second production property until: D13 (which property, when), D14 (R2 storage), and D4 (currency/time zone) are decided.
- Add the second property through **Properties → Register a property**; it starts Inactive. Grant staff access, add blocks/units/accounts, then activate.

## 6. Addendum (2026-11-26): property profile images

- A second additive migration, `20261126090000_property_logo`, adds four nullable columns to `Building`. Deploy it with the first one, after the same backup and dry run. Existing rows are unchanged.
- `sharp` is now a declared dependency (it was already installed with Next.js). Render installs it from `package-lock.json`.
- `next.config.ts` raises the server-action body limit to 3 MB (property images up to 2 MB travel with the property form). No environment variable changes.
- **Storage:** images are kept in the document storage. While production uses local storage, uploaded images are lost on every redeploy (the same limitation as documents), and documents then show the default mark. Configure R2 (decision D14) before relying on images in production.
