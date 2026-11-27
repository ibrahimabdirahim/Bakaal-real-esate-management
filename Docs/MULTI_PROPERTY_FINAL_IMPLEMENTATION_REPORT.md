# BAKAAL — Multi-Property Final Implementation Report

**Date:** 2026-11-25 · **Branch:** `audit-fixes-2026-10-29` (uncommitted working tree, nothing committed, pushed or deployed)
**Migration:** `prisma/migrations/20261125200000_multi_property_foundation` · applied to `bakaal_test` and (with the owner's authorization, after a verified backup) `bakaal_dev`. **Not applied to production.**

## 1. Outcome in one paragraph

Bakaal can now hold several properties in one organization. Each property has its own units (optionally in blocks), agreements, billing runs, invoices, payments, expenses, maintenance, move-outs, staff and tasks. Staff see and change only the properties they are given; a property switcher in the top bar picks the property to work in or "All properties" (portfolio view). Accounts stay global (one per person or company) but are only visible where they have records. Money never crosses properties: the services refuse it and database triggers refuse it again. With one property the system behaves as before. The existing building became property **BKL-01** with every record, number and id unchanged.

## 2. What was built, by roadmap area

| Area | Result |
|---|---|
| Architecture | `Building` **is** the property (model and `buildingId` columns kept, so every relation is unchanged). One access module, `src/server/properties/access.ts`, holds all scope and record checks |
| Security | Actor carries `propertyIds` ("ALL" or a list) and the selected `propertyId`. The property cookie is only a preference, validated on every request. A record of an unreachable property is answered "This record was not found." (existence not revealed). Every service read is scoped; every write by id checks the record's property |
| Property management | `/properties` list and register form; `/properties/[id]` details, status card with archive pre-checks, blocks, staff with access. Status Active / Inactive / Archived with reasons and audit. Code immutable; currency locked once money exists |
| Blocks / units | `Block` model, unique name per property; units may be placed in an active block of the same property (edit form) |
| Accounts | Global with `originBuildingId`; visibility from agreements, invoices, payments or origin; balances and statements limited to the actor's scope |
| Agreements / billing | Agreement takes its unit's property; refused unless the property is Active. Billing preview and issue per selected property; billing run refused unless Active |
| Payments | Recorded in the selected property; the account must have records there; allocations only to invoices of the same property (service + trigger) |
| Expenses | Property expenses follow their work order, staff member or the selected property. **Organization expenses** (no property) with optional explicit shares (`ExpenseAllocation`) that must add up exactly |
| Maintenance / move-out / staff | Work orders, move-outs, staff members, tasks and salary payments scoped and checked by property |
| Dashboards | Property dashboard scoped; "All properties" shows the portfolio and a **Property comparison** table with per-currency totals |
| Reports | Every catalog report and the older report pages run on the actor's scope; tenant and unit reports check visibility; report filter options are scoped |
| Settings | Settings page now edits the selected property's profile; User Management shows and edits property access ("All properties" or a chosen list) |
| Switcher / navigation | Property switcher with search; single-property users see the name only; "Properties" added to the Settings group |
| Cross-property operations | Organization expenses with allocations; portfolio comparison; All-properties lists show the property code on units, invoices, payments and expenses |
| Onboarding | New property starts **Inactive**; nobody gets access automatically; register → blocks → units → accounts → staff access → activate |
| Documents | Document visibility follows its owner record's property; storage unchanged (D14) |
| Audit | `AuditEvent.buildingId` recorded for new events; scoped reading with pre-migration history kept visible (D15) |
| Timezone / currency | Fields per property; only KES and UTC+3 zones offered (D4 pending); no conversion |
| Single-property assumptions | Pages that resolved "the building" now use the selected property; pages that must record into one property ask the user to choose one when in "All properties" |
| Database integrity | CHECK constraints and triggers (§4); 10 new read-only integrity checks in `scripts/check-integrity.sql` |
| Performance | `(buildingId, status)` indexes on Invoice, Payment, Agreement, Expense, WorkOrder, StaffTask; `(buildingId, occurredAt)` on AuditEvent |

## 3. Data migration (what happened to existing data)

Additive only; nothing deleted or rewritten except back-fills of new columns:

- The first building got code `BKL-01`, type Residential, status Active.
- Administrators: `allProperties = true`. Every other user: one `UserPropertyAccess` row to the first building (D7: nobody was given more than they could already reach).
- Every account: `originBuildingId` = first building. Every staff task: the property of its staff member (else the first building).
- Dev result: "Bakaal Tower", BKL-01, Active; 1 administrator organization-wide, 1 operations user granted BKL-01. `db:check` passes.
- **Dev backup before migrating:** `~/Bakaal-db-backups/2026-11-25_bakaal_dev_before-multi-property/` (`bakaal_dev.dump`, `SHA256SUMS`, row counts before and after restore, `RECOVERY.md`); restore-tested into a scratch database, then the scratch database was dropped.

## 4. Database safeguards (migration)

- `Building_code_format` CHECK; code immutable once set (trigger).
- A unit cannot move property; its block must be in the same property.
- Agreement property = unit's property; no new agreement unless the property is Active.
- Invoice property = unit's and agreement's; none on an archived property. Billing run only on an Active property. Payment none on an archived property.
- Payment allocation: payment and invoice in the same property.
- Work order: unit and move-out in its property. Expense: work order and staff member in its property. Staff task: staff member in its property.
- Expense allocations only on organization expenses; amount > 0; rows immutable. Salary expenses must have a property.

## 5. Verification (all run on 2026-11-25, local only)

| Check | Result |
|---|---|
| Typecheck (`npm run typecheck`, with route typegen) | Pass |
| Lint (`npm run lint`) | Pass, 0 problems |
| Unit tests (`npm test`) | **140 / 140** (25 files) |
| Integration (`npm run test:integration`, `bakaal_test`) | **372 / 372** (40 files), including the new `multi-property.int.test.ts` (13 tests) |
| Fixed-date baseline (`phase0-baseline.int.test.ts`) | Pass **without re-recording** (expected file unchanged since Phase 0b) |
| Production build (`npm run build`) | Pass; `/properties`, `/properties/[id]` built |
| Workflow (`npm run test:workflow`, port 3100, `bakaal_test`) | **Pass**, 314 checks |
| Smoke (`npm run test:smoke`, port 3200, `bakaal_test`) | **Pass**, 59 page checks per role, all links |
| Storage restart (`npm run test:storage-restart`, local fake S3) | Pass |
| Integrity (`npm run db:check`, dev and test) | **All checks passed** on both, including the 10 new cross-property checks |
| Property-filter inventory | Re-recorded after review. Exposure-category sites **283 → 157**; the rest are raw SQL (manual review), bulk writes and internal helpers called only after their parent's check |
| Manual test users (5 × `@manual.test`) | Restored after the runs; re-exported rows **byte-identical** to the backup; admin organization-wide, others granted property 1 |

Changes the test runs caused and that were adjusted deliberately: the workflow test's users are organization-wide (they existed "before" multi-property), its Settings-group navigation expectation now includes `/properties`; the payment-verification fixture users are organization-wide and a D18 test was added. One existing error message ("Choose a unit of this building.") was kept word for word.

## 6. Decisions

All D1–D18 have an implemented conservative default, listed in `MULTI_PROPERTY_DECISION_REGISTER.md` → *Implementation status*. **None is approved**; they stay pending owner approval.

## 7. Known limitations (not done, on purpose or for later)

1. **Currency display:** many screens still print "KES" literally. Safe while D4 allows KES only; a second currency needs a display pass first.
2. **Time zone:** "today" is still East Africa Time for every property; only UTC+3 zones can be chosen.
3. **Numbering** is global (D2). Per-property prefixes are not built.
4. **D9 overdue rule** for work orders is not built.
5. **Portfolio comparison** runs the dashboard once per property; fine for a handful of properties, should be replaced by grouped queries before dozens.
6. Raw SQL sites (33) were reviewed by hand, not proven by the analyzer.
7. Users with no property access (possible only for users created by an administrator working in "All properties") see empty pages until access is granted; the User Management page shows this.
8. Account pickers for a property-limited user list only accounts already visible in their properties; a new account for that property is created from the property itself.

## 8. Not done because of the safety rules

No commit, push, merge or branch change. No production database, Neon, Render, R2, credentials or environment variables touched. No deploy. The user's dev server on port 3001 was never stopped (test servers used ports 3100 and 3200). No real property, user or password created.
