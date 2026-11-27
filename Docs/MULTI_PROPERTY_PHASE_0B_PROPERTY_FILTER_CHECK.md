# BAKAAL Multi-Property — Phase 0b: Property-Filter Check

**Date:** 2026-11-25 · **Baseline commit:** `c36b02c` · **Status:** implemented as a test-only static check; inventory recorded and reproduced twice.

> **Important.** This is an architecture and regression-preparation tool. It **does not** add property isolation, change any query, or prove that the application is isolated. With one building today, every listed site behaves correctly. The classification says what each site will need **once more than one property exists**.

## 1. Purpose

- Give the multi-property implementation a complete, reviewable list of every place that reads or writes data, with how each relates to the building (future: property).
- Make every **new or re-classified** query site visible in review. The check fails until the change is reviewed and the inventory is re-recorded deliberately.
- Supports checklist §1 and §4 (scope-lint, T-ISO-03 in `MULTI_PROPERTY_TEST_STRATEGY.md`).

## 2. Implementation (test-only files)

| File | Role |
|---|---|
| `src/server/__baseline__/property-filter-check.ts` | Analyzer: scans `src/**/*.ts(x)` (excluding generated code, tests and test helpers). Finds Prisma calls `<client>.<model>.<operation>(…)` for every schema model, raw SQL (`$queryRaw`, `$executeRaw`, …), single-building lookups (`getBuilding`, `findBuilding`, `listBuildings`), route handlers (`route.ts`) and server-action files (`"use server"`) |
| `src/server/__baseline__/property-filter-check.test.ts` | Unit test (no database). Compares the current inventory with the recorded one and reports added, changed and removed sites |
| `src/server/__baseline__/property-filter-inventory.json` | Recorded inventory: summary, routes, server-action files, and every site's stable key and category |

**Site key:** `file#enclosing-function#model.operation#n`. Line numbers are excluded, so unrelated edits don't trigger it.

**Model groups** (from `prisma/schema.prisma` and the architecture plan):

| Group | Models |
|---|---|
| Direct (store `buildingId`) | unit, agreement, buildingPolicy, billingRun, invoice, payment, expense, staffMember, workOrder |
| Derived (through a parent) | agreementCharge, invoiceLine, billedCharge, creditNote, paymentAllocation, moveOut, meterReading, staffTask, document |
| Organization-wide by design | party (global accounts, AP §9), user, session, auditEvent, documentSequence, unitType |
| Property record | building |

**Categories:**

| Category | Meaning | Could expose or mix data across properties without safeguards? |
|---|---|---|
| ALREADY_FILTERED | Read on a direct model whose arguments mention `buildingId` | No (filter present; correctness still to review) |
| NEEDS_FUTURE_FILTER | List, count or aggregate on a direct model with no `buildingId` | **Yes** |
| DERIVED_NEEDS_PARENT_SCOPE | List or count on a child model | **Yes** |
| RECORD_LOOKUP_NEEDS_ACCESS_CHECK | One record by id; update or delete by id | **Yes** (needs a record-level property access check) |
| WRITE_STAMPS_PROPERTY | Create that sets `buildingId` explicitly | No, but the value's source must become the parent or context (G-01, G-04) |
| WRITE_PROPERTY_FROM_INPUT | Create on a direct model where `buildingId` is not visible | **Yes** (review) |
| WRITE_VIA_PARENT | Create on a child model | No (inherits the parent) |
| BULK_WRITE_REVIEW | `updateMany`, `deleteMany`, `createMany` | **Yes** (review) |
| ORG_WIDE_BY_DESIGN | Global models | No (by design; visibility rules still apply, e.g. D5) |
| PROPERTY_RECORD | Reads or writes the Building row | No (becomes property management) |
| RAW_SQL_REVIEW | Raw SQL | **Yes** (manual review) |
| SINGLE_BUILDING_RESOLUTION | `getBuilding()` / `findBuilding()` / `listBuildings()` call | **Yes** (to be replaced by property context, G-01) |

## 3. Results (recorded 2026-11-25)

| Measure | Value |
|---|---|
| Query and lookup sites | **383** |
| Sites in exposure categories | **283** |
| Route handlers | 7 (`/api/health`, `/api/documents`, `/api/documents/[id]`, `/api/accounts/[id]/context`, `/api/billing-report`, `/reports/download`, `/reports/export/[report]`) |
| Server-action files | 14 (accounts, agreements, billing, documents, expenses, invoices, maintenance, move-outs, payments, settings, staff, staff salary-payments, units, login) |

By category:

| Category | Sites |
|---|---|
| RECORD_LOOKUP_NEEDS_ACCESS_CHECK | 124 |
| ORG_WIDE_BY_DESIGN | 68 |
| NEEDS_FUTURE_FILTER | 67 |
| RAW_SQL_REVIEW | 33 |
| SINGLE_BUILDING_RESOLUTION | 31 (in 19 files) |
| DERIVED_NEEDS_PARENT_SCOPE | 21 |
| WRITE_STAMPS_PROPERTY | 11 |
| ALREADY_FILTERED | 8 |
| WRITE_VIA_PARENT | 8 |
| BULK_WRITE_REVIEW | 7 |
| PROPERTY_RECORD | 5 |
| WRITE_PROPERTY_FROM_INPUT | 0 |

By model (Filt = already filtered, Need = needs future filter, Deriv = derived parent scope, ById = record lookup, WStamp / WPar = writes, Bulk, Org, Prop, Raw, Single):

| Model | Filt | Need | Deriv | ById | WStamp | WPar | Bulk | Org | Prop | Raw | Single |
|---|---|---|---|---|---|---|---|---|---|---|---|
| (building lookups) | | | | | | | | | | | 31 |
| (raw SQL) | | | | | | | | | | 33 | |
| agreement | 2 | 14 | | 15 | 1 | | | | | | |
| agreementCharge | | | 1 | 2 | | 1 | | | | | |
| auditEvent | | | | | | | | 14 | | | |
| billedCharge | | | 4 | 1 | | 1 | 1 | | | | |
| billingRun | | 1 | | 1 | 1 | | | | | | |
| building | | | | | | | | | 5 | | |
| buildingPolicy | 1 | 1 | | 2 | 1 | | | | | | |
| creditNote | | | 1 | | | 1 | | | | | |
| document | | | 7 | 5 | | 1 | 4 | | | | |
| expense | | 10 | | 21 | 2 | | | | | | |
| invoice | | 15 | | 13 | 2 | | | | | | |
| invoiceLine | | | | | | | 1 | | | | |
| meterReading | | | 2 | | | 1 | | | | | |
| moveOut | | | 4 | 12 | | 1 | | | | | |
| party | | | | | | | | 22 | | | |
| payment | | 12 | | 14 | 1 | | | | | | |
| paymentAllocation | | | | | | 1 | 1 | | | | |
| session | | | | | | | | 8 | | | |
| staffMember | | 2 | | 10 | 1 | | | | | | |
| staffTask | | | 2 | 2 | | 1 | | | | | |
| unit | 5 | 4 | | 15 | 1 | | | | | | |
| unitType | | | | | | | | 2 | | | |
| user | | | | | | | | 22 | | | |
| workOrder | | 8 | | 11 | 1 | | | | | | |

**Spot-checked findings (consistent with the readiness report):**

- **Already filtered (8):**
  - `billing.ts`: `approvedPolicies`, `loadInputs`, `previewBilling` (ended agreements);
  - `property.ts`: `listUnits`, `requireFreeUnitNumber`, `unitRegistration` (×2);
  - `reports.ts`: `occupancyReport`.
- **Writes that stamp the building (11):** billing run, invoices (monthly and manual), policy, payment, expense, salary, work order, staff member, agreement, unit. The value comes from `getBuilding()` or a parameter today (G-01, G-04).
- **Unscoped list reads by file:** `property.ts` 22, `services/reports.ts` 17, `move-out.ts` 8, `operations.ts` 8, `finance.ts` 7, `salaries.ts` 6, `reports/data.ts` 5, `billing.ts` 4, `admin.ts` 3, plus `documents.ts` (G-02).
- **Raw SQL by file:** `property.ts` 11, `finance.ts` 7, `operations.ts` 5, `move-out.ts` 3, `billing.ts` 2, `salaries.ts` 2, `common.ts` 2, `api/health` 1. These are mostly row locks (`FOR UPDATE` / `FOR SHARE`), advisory locks and numbering; each must be reviewed when the property becomes explicit.
- **Single-building lookups:** 31 calls in 19 files. Phase 0 counted 20 files that *mention* the helpers; one mentions without calling.

## 4. Known gaps and limitations

1. **Text patterns only.** Dynamically chosen models, or `where` objects built in variables, are classified from the visible text only. A `buildingId` defined elsewhere is not seen.
2. **ALREADY_FILTERED** means the text `buildingId` appears in the arguments. It does not mean the filter is right or uses the caller's property.
3. **Relations:** reads through `include` or nested `select` are attributed to the outer model only.
4. **Enclosing-function names are best-effort.** A site inside a small arrow function defined within a service is named after that arrow function (e.g. `saveStaff`'s staff create appears under `mask`). Keys stay stable. When reviewing, use `analyze()` (it returns the file and line of every site); the recorded inventory stores only keys and categories.
5. **Raw SQL** is never classified as safe.
6. **Pages and components** are not analysed. They get data from services, which are.
7. **Static only:** it does not execute code and says nothing about runtime authorization. Runtime isolation is tested by T-ISO, T-AUTH and T-API in the test strategy, to be written during implementation.

## 5. How to use during implementation

| Situation | Action |
|---|---|
| A PR adds or changes a query | `npm test` fails with the added or changed keys. The reviewer confirms each site's property handling (code review checklist §C), then re-records: `PFC_RECORD=1 npx vitest run src/server/__baseline__/property-filter-check.test.ts` |
| Tracking progress | The counts in the exposure categories should fall phase by phase. Sites move to ALREADY_FILTERED, or to a future category such as "scoped via PropertyContext" that the implementation will add to the analyzer |
| Before a second property (P12 gate) | Every remaining exposure-category site must be resolved or explicitly justified in review |
