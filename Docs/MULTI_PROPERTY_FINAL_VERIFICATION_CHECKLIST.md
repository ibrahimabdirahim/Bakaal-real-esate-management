# BAKAAL — Multi-Property Final Verification Checklist

**Date:** 2026-11-25. ✅ = verified on this date (local, `bakaal_test` / `bakaal_dev`). ☐ = still to do by a person, before any production step.

## A. Automated checks

- ✅ `npm run typecheck`: pass
- ✅ `npm run lint`: 0 problems
- ✅ `npm test`: 140/140
- ✅ `npm run test:integration`: 372/372 (40 files), on `bakaal_test` (database name verified before running)
- ✅ Fixed-date baseline passes **without** `BASELINE_RECORD`
- ✅ `npm run build`: pass
- ✅ `npm run test:workflow`: pass (314 checks)
- ✅ `npm run test:smoke`: pass (every role, every link)
- ✅ `npm run test:storage-restart`: pass (local fake bucket only)
- ✅ `npm run db:check` on dev and `npm run db:check -- --test`: all checks passed
- ✅ Property-filter inventory reviewed and re-recorded (`PFC_RECORD=1`)

## B. Isolation (covered by `src/server/multi-property.int.test.ts`)

- ✅ Same unit number allowed in two properties
- ✅ Lists show only the selected property; "All properties" shows both
- ✅ Another property's unit, account and invoice by id → not found; update by id refused, nothing changed
- ✅ Agreement on another property's unit refused
- ✅ Billing preview and runs per property
- ✅ Payment of property A cannot be allocated to an invoice of B (service **and** database trigger)
- ✅ Agreement whose property differs from its unit's, or moving a unit to another property: refused by the database
- ✅ Dashboard per property; All-properties totals; portfolio comparison rows
- ✅ Organization expense: shares must add up exactly; invisible to property-limited staff; only organization-wide staff may record one
- ✅ A property expense cannot carry allocations
- ✅ Granting and changing property access; no user left with no property; audited
- ✅ New property starts inactive: no agreements or billing; archived: no new units; code immutable
- ✅ Account with no property at all: visible to organization-wide staff only
- ✅ D18: self-verification counts only verifiers of the payment's property

## C. Data and environment

- ✅ Dev backup taken, checksummed and restore-tested **before** the dev migration
- ✅ Migration applied to `bakaal_test` and `bakaal_dev`; `prisma migrate diff` shows the schema and migrations agree
- ✅ Dev back-fill verified (BKL-01, Active; admin organization-wide; other user granted BKL-01)
- ✅ 5 `@manual.test` users restored in `bakaal_test`, byte-identical
- ✅ Audit log never truncated (no foreign key from `AuditEvent` to `Building`; test resets keep it)
- ✅ Port 3001 (user's dev server) untouched

## D. Manual checks for a person (in the browser, dev)

- ☐ Sign in as the administrator: the top bar shows "BKL-01 · Bakaal Tower" (one property → name only, no menu)
- ☐ Properties → register a fictional test property **only in a throwaway database**, never with real data in dev unless the owner supplies it (D13)
- ☐ With two properties: switch between them and "All properties"; record pages of the old property redirect to the section
- ☐ User Management → change a user's property access; sign in as that user and confirm what they see
- ☐ Expenses → in "All properties", record an organization expense with shares; check it on the expense page
- ☐ Settings → the property profile edits the selected property

## E. Before production (owner sign-off required)

- ☐ Owner approves (or changes) the D1–D18 defaults in `Docs/DECISIONS.md`
- ☐ Follow `MULTI_PROPERTY_PRODUCTION_DEPLOYMENT_GUIDE.md` (Neon backup branch first)
- ☐ Decide R2 before a second production property (D14)
