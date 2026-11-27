# Multi-Property: Property Identity, Data Isolation, Duplicate Prevention and Export Audit Report

**Date:** 2026-11-25 · **Branch:** `audit-fixes-2026-10-29` (working tree only; nothing committed, pushed or deployed) · **Databases:** `bakaal_test` for every data-changing test; `bakaal_dev` read only.

## A. Executive summary

The audit found that the **data** behind every report and download was already limited to the selected property, but the **files did not say whose data they held**:

- PDF and Excel headers read "BAKAAL — {report}";
- CSV files had no property at all;
- every file was named `bakaal-{report}-{date}`.

You hit exactly this on dev at 20:06–20:09 today: you registered *tayo plaza* and downloaded a billing CSV and a Collections PDF that did not name it.

The audit also found three gaps that the first pass had not closed:

1. A form opened for one property could be **saved into another** if the property was switched in a different tab.
2. There was **no server-side guard against the same submission arriving twice**. The only protection was the button disabling itself in the browser.
3. **Property registration and block creation** were only checked before their transaction, so two simultaneous submissions could both pass.

All of these are now fixed, with no schema change. They are tested by:
- 9 new unit tests;
- 20 new integration tests on two properties ("Green Valley Apartments" and "Sunrise Residency", both with unit 101);
- 5 new HTTP checks against a real production build.

Every suite passes. The fixed-date baseline had to be **re-recorded once**, deliberately; §R explains why and gives the proof that no figure changed.

## B. Property identity architecture

- **Source of truth:** the property's id (`Building.id`, the CUID). Every relation uses the id; nothing is keyed by name.
- **Code:** `Building.code` is unique (database), checked against a format, and immutable once set (trigger).
- **New helper:** `propertyIdentity(actor)` in `src/server/properties/identity.ts` reads the **current** name, code and address from the database on every call. In "All properties" mode it returns the portfolio ("All properties (n)", counting only the properties the reader may reach). A test renames a property and confirms the new name appears immediately.
- **No hard-coded names:** a search of `src/` finds no hard-coded property name or code (only one doc comment). "BAKAAL Real Estate Management" remains as the organization's brand line, which is not a property.
- **Original property:** BKL-01 is unchanged (`db:check` passes on dev).

## C. Property switching implementation

- **Switching:** the switcher posts to a server action. That action checks the choice against the properties the user may reach, stores it in a cookie (a preference only), and redirects. A record page goes back to its section list, because the record belongs to the previous property.
- **On every request:** `getActor` validates the cookie again. A forged or revoked value falls back safely: the single property if the user has only one, otherwise "All properties".
- **After the redirect:** every page is a server component and renders again with the new property. There is no client-side data cache to clear, because pages fetch on the server per request and actions call `revalidatePath`.
- **Refresh:** the page renders the cookie's property, re-validated. Another user's or a revoked property can never come back.

## D. Frontend state and caching

**Stale-form guard (new).**
- The app layout provides the page's property context (`PropertyContextProvider`).
- Every `ActionForm` sends it as `__propertyContext`.
- `runAction` refuses the save when it differs from the context of the current request: "The property was changed after this page was opened, so nothing was saved…"
- This covers a form left open in tab 1 while the property is switched in tab 2, and dropdown selections loaded for the old property.
- 54 server actions pass their form to `runAction`: 52 updated by a script, plus `saveParty` and `issueBillingAction`, both updated by hand. Billing issue is guarded so a preview made for property A cannot issue for B.
- The remaining actions are bound to one record (approve, verify, delete draft and similar). Each of those checks that record's own property on the server.

**Late responses.**
- The only client-side fetch is the account lookup in the account picker. It already cancels a superseded request (`AbortController`) and on unmount (switching navigates away).
- New: the API returns the `propertyContext` it answered for, and the picker discards an answer for a different context.
- The same API now reports another property's account as "not found" (404). Before, it returned an error 500.

## E. Data isolation

These are unchanged from the first pass and still verified:
- every service read is scoped (`propertyWhere`, `relationWhere`, `accountWhere`);
- every change by id checks the record's property (`requireRecordAccess`);
- database triggers refuse cross-property agreements, invoices, allocations, work orders, expenses, tasks and unit/block mixes.

New in this pass:
- **Export row labels:** `rowPropertyLabels(actor, …)` labels portfolio rows. It is itself scoped to the reader: a test confirms that a property-limited reader gets no label for another property's record, even when given its id.
- **Report statements:** the Tenant Statement and Property Statement reports refuse another property's account or unit with "not found" (tested).

## F. Duplicate prevention

| Entity | Rule | Where | New? |
|---|---|---|---|
| Property code | Unique, immutable | DB unique key + trigger; checked again inside the transaction | Check moved into the locked transaction |
| Property | Same name **and** address **and** city (ignoring case, spacing, punctuation) refused; a similar name elsewhere allowed | `refuseDuplicateProperty` under an advisory lock (register and edit) | **New** |
| Block | Name unique per property, any case; the same name in another property allowed | Advisory lock per property + case-insensitive check; DB unique `(buildingId, name)` | **Concurrency fixed** |
| Unit | Number unique per property, any case and surrounding spaces; 101 in two properties allowed | Existing service check + DB unique `(buildingId, unitNumber)` | Unchanged (tested) |
| Account | Existing contact-based duplicate detection under a lock (phone / e-mail / ID); accounts are global, never merged across properties | Existing | Unchanged |
| Agreement | No overlapping agreement on a unit, under a row lock on the unit | Existing | Unchanged |
| Invoice | One charge per agreement, month and source (`BilledCharge` unique); global number sequence (D2) | Existing | Unchanged |
| Payment | `(method, reference)` unique across the organization | DB unique key | Unchanged (tested across properties) |
| Expense / every form | The same submission token is saved once; a failed save frees it for a retry | `src/server/form-guard.ts` via `runAction` | **New** |

The submission guard keeps its memory in the server process. That is enough for one instance (today's set-up). With several instances, a resend landing on another instance would not be caught by this guard; database rules remain the final protection. A shared table would be needed then (§V).

## G. Property-aware forms

- **Record-creating forms that need a property** show "choose a property" in "All properties" mode instead of guessing one: register unit, add account, record payment, record expense (organization-wide staff get the organization-expense form instead).
- **Dropdowns** list only the context's records: units, work orders and accounts on new agreement, work order, manual invoice, payment, expense and report filters (first pass, verified again).
- **The server decides the property:** it never trusts a property id from a form. A new record takes the property from its parent record, or from the validated context.
- **Switching while a form is open** is refused (§D).

## H. Reports audit

**All 12 catalog reports:**
- tenant
- property
- collections
- arrears
- reconciliation
- rentroll
- occupancy
- vacant
- grouping
- month
- year
- expenses

For each of them, the following is tested for property A, property B and the portfolio (10 reports run over all three contexts; the 2 statements tested for refusal):
- the document carries the correct identity;
- no record of the other property appears (account names, payment references, payees).

**Older report pages and services:**
- occupancy
- rent roll
- arrears
- collections
- expenses
- ledger
- statement
- reconciliation
- dashboard
- recent activity
- account activity

All of them are scoped by the actor (first pass). The collections, expenses, rent-roll and occupancy services are tested again with two properties.

**Filters:** downloads re-run the same report function with the same filter parameters as the screen. Totals therefore come from one calculation. The workflow test checks that the collections CSV total equals verified receipts minus reversals.

## I. Downloads and exports audit

Search terms used across `src/`:
- export, download, pdf, xlsx, csv;
- print, receipt, statement;
- `Content-Disposition`, `route.ts`.

| Module | Export / download | Format | Property-aware | Filters validated | Status |
|---|---|---|---|---|---|
| Reports | `/reports/download?report=…` (all 12 catalog reports) | PDF | Yes: header line (code · name — address), footer, PDF title; file `Property-Name_Report_date.pdf` | Same `runReport` as the screen | **Fixed, tested** |
| Reports | `/reports/download?report=…` | Excel | Yes: title row and Property/Portfolio row; file name | Same | **Fixed, tested** |
| Reports | `/reports/export/occupancy` | CSV | Yes: header lines; per-row Property column in portfolio mode; file name | As at date | **Fixed** |
| Reports | `/reports/export/rent-roll` | CSV | Same | As at date | **Fixed** |
| Reports | `/reports/export/arrears` (by account / `detail=invoices`) | CSV | Header lines; per-row property for the invoice detail; by-account rows total each account across the properties in view | — | **Fixed** (see §V) |
| Reports | `/reports/export/collections` | CSV | Header lines; per-row property in portfolio mode | from / to | **Fixed, tested over HTTP** |
| Reports | `/reports/export/expenses` | CSV | Header lines; per-row property ("Organization" for head-office expenses) | from / to | **Fixed** |
| Billing | `/api/billing-report` | CSV | Header lines; per-row Property column in portfolio mode; file name | from / to | **Fixed, tested over HTTP** |
| Invoices | `/invoices/[id]` (print view) | Print / HTML | Prints the invoice's **own** property (code, name, address) | — | Verified; code added |
| Payments | `/payments/[id]/receipt` | Print / HTML | Prints the payment's **own** property | — | Verified; code added |
| Accounts | `/accounts/[id]/statement` | Print / HTML | Prints the reader's scope (property, or "All properties"), with the address | from / to | **Fixed** |
| Documents | `/api/documents/[id]` | Stored files | Access through the owner record's property (`canView` → `ownerVisible`); 404 otherwise | — | Verified (first pass) |
| Audit | `/audit` | Screen only (no export exists) | Scoped (`auditScope`) | — | Verified |

Every export is audited with its property ("…, GVA-01 · Green Valley Apartments").

No export, receipt or statement exists as a separate PDF generator. Invoices, receipts and statements are print views of server-rendered pages.

## J. Receipts, invoices and statements

- **Invoices and receipts** use the record's own property, not the selected one. An invoice of BKL-01 opened from "All properties" still prints BKL-01.
- **Statements** cover the reader's scope, because an account is global (D5). The statement now says which scope it covers.
- **Numbering** is unchanged and global (D2): INV-/RCT-/CN- sequences stay unique across properties, so a number never collides.

## K. Document generation and retrieval

- **Access:** documents are reached only through `/api/documents/[id]`. It checks the owner record's property and the document category. It answers 404 for anything the reader cannot see, so guessing an id reveals nothing.
- **Storage keys** are random, not file names. File names are not used as a security control.
- **No storage change:** storage configuration was not changed (still local in dev; R2 pending, D14).

## L. All-properties mode

- **Identified as a portfolio:** the switcher shows "All properties (n)". Reports, PDFs, Excel and CSV files say "All properties (n)" and are named `All-Properties_…`. Portfolio CSV rows carry their property code.
- **Totals:** these are over the reader's accessible properties only (tested: 2 properties → totals of both).
- **No arbitrary assignment:** forms that need a property ask for one and never assign silently.
- **Organization expenses** are recorded only by organization-wide staff, in this mode.

## M. Database integrity

- No schema change and no migration in this pass.
- `db:check` (with the 10 cross-property checks from the first pass) passes on dev and test.
- New concurrency protection uses transaction-scoped advisory locks, which leave nothing behind.

## N. Backend authorization

- Unchanged and re-verified: role permissions, plus property access, checked on the server for every read, change and export.
- New: the form guards run in `runAction`, before any service code.
- The account-context API maps a property refusal to 404.

## O. Existing data audit (read only, inside `BEGIN READ ONLY`)

| Check | bakaal_dev | bakaal_test |
|---|---|---|
| Properties | **2** (BKL-01 Bakaal Tower; `22426272` tayo plaza, created by you through the app today at 20:06 and activated) | 1 (workflow fixture) |
| Properties without a code | 0 | 1 (test fixture created directly, not through the app) |
| Duplicate codes / possible duplicate properties | 0 / 0 | 0 / 0 |
| Duplicate blocks or units within a property | 0 | 0 |
| Accounts without an origin property | 0 | 0 |
| Possible duplicate accounts (phone, e-mail, ID, name) | 0 | 0 |
| Overlapping rental agreements on a unit | 0 | 0 |
| Duplicate invoice numbers / possible duplicate issued invoices | 0 / 0 | 0 / 0 |
| Possible duplicate payments / expenses | 0 / 0 | 0 / 0 |
| Payment for an account with no record in its property | 0 | 0 |
| Invoice whose account has no agreement on its unit | 0 | 0 |
| Documents whose owner record is missing | 0 | 0 |
| Audit events without property (history from before the migration) | 231 | 248,495 |
| Audit events with a property | 4 | 2,712 |

**Findings and proposals (nothing was changed):**
1. *tayo plaza*'s code `22426272` is valid under the current format rule (capital letters, digits and dashes), but it does not follow the recommended `AAA-NN` pattern. It is immutable now. If you want a readable code, the only safe option is to archive it and register the property again with a proper code. Its two audit entries and the two exports stay as history. It has no units, blocks or staff access yet.
2. *tayo plaza*'s name is lower case. Names can be edited freely on the property page.
3. The two files downloaded at 20:08 and 20:09 were produced before this fix. They carry no property name and are named `bakaal-…`. Download them again to get identified files.

## P. Business rule preservation

- No billing, allocation, credit, late-fee, grace, overpayment, move-out, readiness, end-date, vacancy or archived-account rule was touched.
- Proof: the fixed-date baseline (every report, statement, balance, dashboard and billing preview on a fixed date) recomputes **identically** with the identity set aside (§R).
- The full integration suite (392 tests) passes.
- Two existing tests were changed deliberately, only to match the new file layout:
  - the workflow test now reads the CSV table after the new property header, and checks that header and the file name;
  - the baseline expected file was re-recorded.

## Q. Tests executed

**Typecheck and lint:**
- `npm run typecheck`
- `npm run lint`

**Unit tests (`npm test`):**
- new `src/server/form-guard.test.ts` (9 tests): stale context, duplicate token, file names, CSV header.

**Integration tests (`npm run test:integration`, on `bakaal_test`, name verified):**
- new `src/server/property-identity-exports.int.test.ts` (20 tests): identity from the database; 10 reports × 3 contexts; PDF and Excel contents; file names; statement refusal; filter options; export data per property and portfolio row labels; duplicate property, block, unit and payment rules, including simultaneous submissions.

**Build:**
- `npm run build`

**HTTP and production-server suites:**
- `npm run test:workflow` (production build on port 3100, `bakaal_test`). Five new HTTP checks:
  - the billing CSV names its property in the header and the file name;
  - a report download is named after its property;
  - every form carries a property context and a submission token;
  - a stale-context save is refused and nothing is saved;
  - the same submission sent twice is saved once.
- `npm run test:smoke` (port 3200)
- `npm run test:storage-restart` (local fake bucket)

**Database checks:**
- `npm run db:check` on dev and test.
- Property-filter inventory reviewed and re-recorded.

## R. Test results

| Suite | Result |
|---|---|
| Typecheck | Pass |
| Lint | Pass (0 problems) |
| Unit | **149 / 149** |
| Integration | **392 / 392** (41 files) |
| Build | Pass |
| Workflow (HTTP) | **Pass**, 318 checks (5 new) |
| Smoke | Pass (every role, every link) |
| Storage restart | Pass |
| `db:check` dev / test | All checks passed / All checks passed |
| Property-filter inventory | 9 new sites reviewed: 4 scoped label queries, 1 identity lookup, 1 duplicate check, 3 advisory locks. Exposure count 157 → 160 (the 3 locks) |

**Fixed-date baseline: re-recorded once, deliberately.**

- **Why it failed:** the baseline compares the full report documents and the SHA-256 of every PDF and Excel file. This task *requires* the property identity in every report and file, so the documents gain a `property` field and all 24 file hashes change.
- **Proof that nothing else changed:**
  1. A temporary test recomputed the whole baseline with the identity removed. It matched the recorded file exactly, including all 24 PDF/Excel files byte for byte. The test was then deleted.
  2. After re-recording, the new and old expected files compare equal once identity and hashes are set aside.
- **Before:** `src/server/__baseline__/phase0-baseline.expected.json`, SHA-256 `10959251d15225c7bd59c705ac619e23ea04eb1f1849be526a8c8ac66b9149d2`. A copy is kept at `~/Bakaal-db-backups/2026-11-25_phase0-baseline-before-property-identity/` with its `SHA256SUMS`.
- **After:** SHA-256 `15e9c5a23f28f99c70dc52e1b886b1d3206c8c6827ded88a7296a6aa8ce771ab`.

## S. Files changed

**New:**
- `src/components/property-context.tsx`
- `src/lib/form-guard.ts`
- `src/server/form-guard.ts`
- `src/server/form-guard.test.ts`
- `src/server/properties/identity.ts`
- `src/server/properties/export-labels.ts`
- `src/server/property-identity-exports.int.test.ts`
- this report

**Modified, by area:**
- **Forms and actions:**
  - `src/components/forms.tsx` (ActionForm fields)
  - `src/server/action.ts` (guards)
  - `src/app/(app)/layout.tsx` (provider)
  - the 14 `src/app/(app)/**/actions.ts` files (pass the form)
- **Reports:**
  - `src/lib/report-doc.ts` (identity type, title, file names)
  - `src/server/reports/catalog.ts`, `src/server/reports/pdf.ts`, `src/server/reports/xlsx.ts`
  - `src/app/(app)/reports/page.tsx`
- **Exports:**
  - `src/lib/csv.ts`
  - `src/app/(app)/reports/download/route.ts`
  - `src/app/(app)/reports/export/[report]/route.ts`
  - `src/app/api/billing-report/route.ts`
- **Print views:**
  - `src/app/(app)/accounts/[id]/statement/page.tsx`
  - `src/app/(app)/invoices/[id]/page.tsx`
  - `src/app/(app)/payments/[id]/receipt/page.tsx`
- **Account lookup:**
  - `src/app/api/accounts/[id]/context/route.ts`
  - `src/components/account-picker.tsx`
- **Services:**
  - `src/server/services/properties.ts` (duplicate checks, locks)
  - `src/server/services/reports.ts` (rent-roll rows carry `unitId`)
- **Tests and records:**
  - `scripts/workflow-test.mts`
  - `src/server/__baseline__/property-filter-inventory.json`
  - `src/server/__baseline__/phase0-baseline.expected.json`
- **Docs:**
  - `Docs/MULTI_PROPERTY_DEVELOPER_GUIDE.md` §8
  - `Docs/MULTI_PROPERTY_USER_GUIDE.md` (downloads, switching, duplicates)

## T. Database changes

| Database | Changes |
|---|---|
| Production / Neon | **None.** Not accessed |
| `bakaal_dev` | **None.** Read-only queries inside `BEGIN READ ONLY … ROLLBACK`, plus `db:check` (SELECT only). No migration |
| `bakaal_test` | Test data written and reset by the suites (identity verified first). The audit log is never truncated. The 5 `@manual.test` users were restored afterwards, and the re-exported rows are byte-identical to their backup |

## U. Existing records preservation

- No record in dev was created, changed, merged, reassigned or deleted.
- BKL-01 and tayo plaza are exactly as you left them.
- Port 3001 (your dev server, PID 33765) was not touched. The test servers used ports 3100 and 3200.

## V. Remaining risks

1. **Submission-guard memory is per server process.** It is enough for one Render instance. With more than one instance, it should move to a database table, which is an additive migration.
2. **Arrears CSV "by account" in portfolio mode:** each row totals an account across all properties in view, with no property column, because one account row can span properties. The invoice-detail CSV does show each row's property.
3. **Catalog reports in portfolio mode** (PDF/Excel/screen) are identified as "All properties (n)", but their rows do not carry a property column. Per-row property columns in the catalog documents are a further enhancement.
4. **Currency** is still KES only and printed literally (D4). **Time zone** is East Africa Time for every property. **Numbering** is global (D2).
5. **No browser verification has been done yet.** These results come from automated tests and HTTP checks against a real server, not from a person using a browser.
6. **Production migration of the first multi-property pass** (`20261125200000`) is still pending, with the backup and dry run described in the deployment guide. This pass adds no migration.

## W. Pending decisions

D1–D18 stay pending owner approval, with the conservative defaults recorded in the decision register. Most relevant here:
- **D2** global numbering;
- **D4** currency and time zone;
- **D9** overdue rule (not built);
- **D13** second production property;
- **D14** R2 storage;
- **D16** code format: `22426272` shows the current rule is permissive.

## X. Production readiness assessment

The implementation is complete and verified by automated and HTTP tests, but it is not production-ready yet:
- it is uncommitted;
- the first-pass migration is not on Neon;
- R2 is pending;
- no browser verification has been done;
- every decision is still pending approval.

## Y. Final recommendation

**IMPLEMENTATION COMPLETE — READY FOR BROWSER VERIFICATION**

All required behaviours are implemented and pass the unit, integration, workflow-over-HTTP, smoke and storage suites. The only change to an existing expectation, the baseline, is proven to be identity only. The next step is a person checking it in a browser. Dev now has two real properties (BKL-01 and tayo plaza), so that check is meaningful: switch between them, download each report, and confirm the names and file names.
