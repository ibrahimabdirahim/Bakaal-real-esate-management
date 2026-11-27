# Full System End-to-End Audit Report

**Date:** 2026-11-26 · **Branch:** `audit-fixes-2026-10-29` (working tree only; nothing committed, pushed or deployed)
**Companion documents:** `FULL_SYSTEM_DEFECT_REGISTER.md` (each defect in detail) and `FULL_SYSTEM_AUDIT_CHECKLIST.md` (status per module and workflow).

## 1. Executive summary

The whole application was inventoried from the code: 55 pages, 9 API routes, 71 server actions and 175 service functions. It was then audited by:
- static scans across all of them (authentication, form guards, property-context guards on every data-writing function, unscoped reads, dates, money arithmetic);
- new targeted probes (financial and lifecycle rules, including simultaneous requests, and staff administration);
- the full existing test suite, before and after the fixes.

**Findings:**
- **1 Critical defect, fixed (FSA-01).** An administrator limited to one property could still list every staff account and **reset any user's password**, including an organization-wide administrator's. That would let them escape the property restriction. Staff-account management now requires organization-wide access, the same rule property access already had.
- **3 smaller defects, fixed:**
  - FSA-02: the integrity check falsely flagged every manual rent invoice. That was the "1 problem" in dev; dev now passes **with no data change**.
  - FSA-03: a floating-point money comparison in the archive pre-check.
  - FSA-04: export routes could return 500 instead of "not found".
- **4 items need a decision or authorization:**
  - FSA-05: a possible duplicate "tayo plaza" in dev;
  - FSA-06: pagination and performance at scale;
  - FSA-07: production storage (R2, D14);
  - FSA-08: browser verification by a person.
- **Everything else checked held:**
  - billing never bills a month twice (also simultaneously) and keeps invoice history;
  - allocations never exceed the payment or the invoice and never cross properties;
  - duplicate payment references are refused (also simultaneously);
  - reversals free allocations;
  - one open move-out per agreement;
  - "All properties" is read-only on the server;
  - the selected property is enforced on every write;
  - reports and exports carry the right identity and data.

This is an evidence-based assessment, **not** a claim that the system has no defects: see §19 and §20.

## 2. System inventory

- **Pages (55):** dashboard; units (list, new, detail); accounts (list, new, detail, statement); agreements; billing; invoices; payments (with receipts); expenses; maintenance; move-outs; staff (directory, salaries, salary payments, tasks); properties; settings and users; audit; documents; notices; finance and ledger; reports (workspace plus six older report pages); account; sign-in; no-access.
- **API routes (9):**
  - report download (PDF/Excel) and report export (CSV);
  - billing report CSV;
  - account context (lookup);
  - document upload, download and discard;
  - property logo;
  - session property;
  - health.
- **Server actions:** 71 (in 14 action files plus sign-in).
- **Services:** 175 exported functions (property, finance, billing, operations, salaries, move-out, documents, reports, admin, properties, access, identity, logo).

The full lists were generated from the code (`find src/app -name page.tsx`, `route.ts`, exported `*Action` and service functions).

## 3. Audit methodology

1. **Baseline:** every suite was run before any change (§4).
2. **Static scans over the whole codebase:**
   - every server action authenticates and passes its form to the stale-form and duplicate guard;
   - every service function that writes data has a property-context guard, or is an internal helper called only from guarded functions (11 flagged, each reviewed by hand: §9);
   - every direct database read in pages and components is scoped or authorized;
   - no UTC "today" in business dates;
   - no floating-point money arithmetic;
   - no TODO or FIXME markers.
3. **Targeted probes (new tests):** financial and lifecycle rules attacked directly, including simultaneous requests; staff administration by a limited administrator; the integrity rule with real manual rent.
4. **Existing suites as regression:** unit, 47 integration files, the HTTP workflow test against a production build (351 checks), the smoke test (every page and link per role), the storage restart test, and `db:check` on dev (read-only) and test.
5. **Approved decisions as the source of truth:** `MULTI_PROPERTY_DECISION_REGISTER.md`, the property-context decisions of 2026-11-26, and the existing business-rule tests (fixed-date baseline). No business rule was changed.

## 4. Baseline results (before any change)

| Suite | Result |
|---|---|
| Typecheck / lint | Pass / Pass |
| Unit | 151 / 151 |
| Integration | 422 / 422 (44 files) |
| Build | Pass |
| Workflow (HTTP) | Pass, 349 checks |
| Smoke / storage restart | Pass / Pass |
| `db:check` test | All passed |
| `db:check` dev | **1 problem**: billed-charge record without its invoice line (later found to be FSA-02, a false alarm) |

## 5. Defect register (summary)

| ID | Severity | Status | Summary |
|---|---|---|---|
| FSA-01 | **Critical** | Fixed + tested | A property-limited administrator could manage every staff account, including password resets of organization-wide administrators |
| FSA-02 | Medium | Fixed + tested | Integrity rule flagged every manual rent invoice (dev false alarm) |
| FSA-03 | Low | Fixed + tested | Archive pre-check compared money as floating-point numbers |
| FSA-04 | Low | Fixed + tested | Export routes: an access refusal would have been a 500 |
| FSA-05 | Low (data) | Open: owner | Second property named "tayo plaza" (`EA-3224`, inactive) |
| FSA-06 | Medium (scale) | Open: approval | In-memory pagination; portfolio comparison computes a dashboard per property |
| FSA-07 | High (operational) | Open: authorization | Production documents and images on local disk (lost on redeploy) until R2 (D14) |
| FSA-08 | — | Open | No browser verification possible in this session |
| FSA-09 | — | Not a defect | Move-out start is idempotent by design (probe corrected) |

Details, root causes and reproduction steps: `FULL_SYSTEM_DEFECT_REGISTER.md`.

## 6. Fixes by module

- **Staff accounts (FSA-01):**
  - `src/server/services/admin.ts`: `requireStaffAdministration` for list, create, update and reset;
  - `src/app/(app)/settings/users/page.tsx`: a notice instead of the list for a limited administrator.
- **Integrity check (FSA-02):** `scripts/check-integrity.sql`: the manual-rent case is accepted; real mismatches are still flagged.
- **Property lifecycle (FSA-03):** `src/server/services/properties.ts`: `archiveChecks` uses whole cents.
- **Exports (FSA-04):** the three export routes map `PropertyAccessError` to 404.

## 7. Multi-property integrity

- **Writes:** all 175 service functions were scanned. Every function that writes data either:
  - enforces the selected property (`requireWorkingProperty` / `requireRecordAccess` / `currentProperty`, which also enforce "All properties is read-only"); or
  - is organization administration by design (registering properties, user access, staff accounts, now organization-wide only); or
  - is an internal helper called only from guarded functions.
- **Reads:** pages and components only read scoped data, the user's own selection, or a property already authorized by the page.
- **Tests:** 50+ property-context and isolation tests pass, plus 30+ HTTP checks:
  - context mismatch;
  - stale forms and tabs;
  - direct URLs;
  - All-properties refusals for 21 operations;
  - property administration;
  - branding isolation;
  - per-property exports.

## 8. Financial integrity

The probes (`src/server/audit-probes-lifecycle.int.test.ts`, 8 tests) together with the existing finance suites show, on the test database:
- **Billing:** a month is billed once, even with two runs at the same moment and a repeat afterwards.
- **Carry-forward:** unpaid rent carries into the balance while each month's invoice stays as issued.
- **Allocation:** more than the payment, or more than an invoice owes, is refused; a simultaneous double allocation applies once.
- **Partial payments and overpayment:** partial payments leave the right balance; an overpayment stays unallocated as a credit, never a negative invoice.
- **Duplicates and reversals:** a payment reference is recorded once (also simultaneously); a reversal frees its allocations and the balance returns.
- **Fixed-date baseline:** every report, statement, balance, dashboard and billing preview is unchanged.

**Not calculated, by design** (approved rules): late fees (terms are text), proration (none invented).

## 9. Security

- **Authentication:** every server action and API route authenticates. Sign-in has lockout; sessions are hashed; cookies are httpOnly. The property cookie is only a preference, re-validated on every request.
- **Authorization:** role permissions are enforced in services; property access is enforced in services and the database (triggers).
- **FSA-01 fixed** (staff accounts).
- **The 11 data-writing functions without a context guard were reviewed:**
  - staff accounts (now organization-wide);
  - own password;
  - discarding one's own unattached upload;
  - the property profile (it works on the selected property);
  - internal helpers (billing month, attaching staged files, inserting work orders, ending an agreement via move-out).
- **Errors:** refusals reveal nothing ("not found"); no secrets in logs or responses (unchanged).

## 10. Database integrity

- **Constraints:** foreign keys, unique keys, CHECK constraints and cross-property triggers (from the multi-property migration) are unchanged.
- **`db:check`:** **all checks passed** on dev and test after FSA-02. On dev this was read-only, and the data is unchanged.
- **No schema change** in this audit.

## 11. Reports and exports

- **Every report runs:** all 12 catalog reports run in All properties and in one property (HTTP); statements ask for their account or unit.
- **Identity:** PDF, Excel and CSV carry the right identity (property or portfolio) and file names; portfolio rows name their property; exports match the screen (same calculation).
- **Integrity:** collections CSV totals reconcile with source payments (workflow).
- **FSA-04** hardening applied.

## 12. UX and responsiveness

- **Tested over HTTP:** the pages render for every role (smoke); context banners, prompts and notices appear where expected (workflow).
- **Not tested:** the visual and responsive behaviour needs a browser (§16).
- **No UX defect was confirmed** without one; none was guessed at.

## 13. Performance

**FSA-06 (open):**
- invoice and payment lists load every matching row and paginate in memory;
- the portfolio comparison computes one dashboard per property.

Both are adequate at today's volume. They should move to database-side pagination and grouped queries before many properties or years of data. That is a planned change needing approval, not an audit fix. No caching was added (financial correctness first).

## 14. End-to-end workflows

| Workflow | How it was exercised | Result |
|---|---|---|
| A Property registration (code, details, blocks, logo, select, branding, reports) | workflow HTTP; property and branding tests | Pass |
| B Unit registration (property, block, list, search, export) | workflow; property-context tests | Pass |
| C Account registration (type label, context, list, search, export) | workflow; accounts tests | Pass |
| D Rental agreement (dates, rent, occupancy, history) | workflow; agreements tests | Pass |
| E Billing | workflow; billing and probes | Pass |
| F Payment (verify, allocate, receipt, report, export) | workflow; finance tests | Pass |
| G Partial payments (balances, statement) | probes; finance tests | Pass |
| H Property expense (approval, report, export) | workflow; expenses tests | Pass |
| I Organization expense (no property, shares, reporting) | multi-property and property-context tests | Pass |
| J Work order (unit, staff, status, history) | workflow; maintenance tests | Pass |
| K Move-out (dates, end of agreement, readiness, balances) | move-out tests; workflow; probes | Pass |
| L Property isolation | multi-property, context and identity tests; workflow | Pass |
| M All Properties (dashboard, reports, exports, refusals) | workflow; context and portfolio tests | Pass |
| N Context switching (stale form, mismatch, switch-and-stay) | workflow; context tests | Pass |
| O Documents and images (upload, access, fallback) | documents and logo tests; workflow; storage restart | Pass |
| P Reports and exports (every report, PDF, Excel, CSV, totals, identity) | workflow; identity-exports tests | Pass |
| Q Regression | every suite, after the fixes | Pass |

All of these are automated on the test database. None is a browser run.

## 15. Automated tests (after the fixes)

| Suite | Result |
|---|---|
| Typecheck / lint | Pass / Pass (0 problems) |
| Unit | **151 / 151** |
| Integration | **434 / 434** (47 files; +12 tests in 3 new files); fixed-date baseline unchanged |
| Build | Pass |
| Workflow (HTTP, production build, port 3100) | **Pass, 351 checks** (+2 for FSA-01) |
| Smoke (every role, every link) / storage restart | Pass / Pass |
| `db:check` test / dev | All passed / **All passed** (dev read-only) |
| Property-filter inventory | Unchanged |

## 16. Browser testing

**Not performed.** No browser tool was available in this session. Please verify after restarting the dev server (`npm run dev:restart`):

1. **Staff accounts (FSA-01):** as an organization-wide administrator, open Settings → Staff accounts: the list and actions are there. Give a test administrator access to one property only and sign in as them: the page says only organization-wide administrators manage staff accounts.
2. **Integrity:** `npm run db:check` on dev shows all checks passed.
3. **Property switching:** BKL-01 → tayo plaza → All properties. The top-left logo and name, the dashboard, Units and Reports change; Register Unit in All properties asks you to choose a property.
4. **A record of another property by URL:** the amber notice appears; editing is refused until you switch.
5. **Property image:** save, replace and remove on Bakaal Tower; the top-left updates at once.
6. **Reports:** in All properties and in BKL-01, generate Tenant Statement and Occupancy, then export PDF and Excel.
7. **Phone and tablet widths:** the dashboard, Reports and the menu.

## 17. Files changed (this audit)

**Code and checks:**
- `src/server/services/admin.ts`
- `src/app/(app)/settings/users/page.tsx`
- `scripts/check-integrity.sql`
- `src/server/services/properties.ts`
- `src/app/(app)/reports/download/route.ts`
- `src/app/(app)/reports/export/[report]/route.ts`
- `src/app/api/billing-report/route.ts`

**Tests (new):**
- `src/server/staff-administration.int.test.ts`
- `src/server/integrity-manual-rent.int.test.ts`
- `src/server/audit-probes-lifecycle.int.test.ts`

**Tests (extended):** `scripts/workflow-test.mts` (+2 FSA-01 HTTP checks).

**Docs:**
- this report
- `FULL_SYSTEM_DEFECT_REGISTER.md`
- `FULL_SYSTEM_AUDIT_CHECKLIST.md`

**Git status:** compared with the start of the audit, the only new untracked files are the three test files and these three documents; every pre-existing change is preserved.

## 18. Database changes

| Database | Changes |
|---|---|
| Production / Neon | **None.** Not accessed |
| `bakaal_dev` | **None.** Read-only checks only. Its 4 properties (BKL-01, 22426272, EA-3224, EA-4454), images and invoices are exactly as you left them. No migration |
| `bakaal_test` | Test data created and reset by the suites (identity verified first; the audit log is never truncated). The 5 `@manual.test` users were restored (byte-identical) |

**Schema:** no change in this audit.

## 19. Remaining defects

- **FSA-05:** possible duplicate property in dev (your decision).
- **FSA-06:** performance at scale (needs approval).
- **FSA-07:** production storage (needs R2 authorization).
- **FSA-08:** browser verification.

Also still pending from earlier phases: every D1–D18 decision awaits formal approval, and the multi-property migrations have not been run on production.

## 20. Limitations

- **Static scans** recognise known patterns; each flag was reviewed by hand, but a scan cannot prove the absence of every defect.
- **Probes** cover the main financial and lifecycle rules and their simultaneous use, not every combination of dates and amounts.
- **Visual, responsive and interaction behaviour** was not seen in a browser.
- **Production behaviour** (Render, Neon, real storage) was out of scope by the safety rules.

## 21. Git and deployment status

No commit, push, merge or deploy, and no branch switch, reset, clean or stash. All staged, unstaged and untracked work is preserved. Your dev server on port 3001 (PID 53809) was not touched; the test servers used ports 3100 and 3200.
