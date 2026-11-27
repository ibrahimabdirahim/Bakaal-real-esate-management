# Full System Audit Checklist

**Date:** 2026-11-26.

**Statuses:**
- **Tested:** automated evidence (unit, integration or HTTP against a production build).
- **Fixed + Tested:** a defect was found, fixed and covered by a test.
- **Requires manual verification:** browser or visual behaviour.
- **Blocked:** needs a decision or authorization.

No item is marked "Verified (browser)": no browser was available.

## Platform

| Item | Status | Evidence |
|---|---|---|
| Authentication, sign-in lockout, sessions, sign-out | Tested | auth-lockout, workflow tests |
| Server actions authenticated (71) | Tested | Static scan: every action uses `runAction`/`getActor` (except sign-in and sign-out, which are public by nature) |
| Stale-form and duplicate-submission guard on every form action | Tested | Static scan: every form action passes its form; workflow HTTP checks |
| API routes (9): authentication and property access | Tested | Code review; workflow checks (logo, session property, documents, exports) |
| Errors from refused access are "not found", never 500 | Fixed + Tested (FSA-04) | Workflow, smoke |
| Dead links and pages per role | Tested | Smoke test: every role, every link |
| Dates (business time zone) | Tested | Code scan: dates via `src/lib/dates.ts` only; fixed-date baseline |
| Money in whole cents | Fixed + Tested (FSA-03) | Code scan; tests |
| Incomplete-work markers (TODO, FIXME) | Tested | None in `src/` |

## Multi-property

| Item | Status | Evidence |
|---|---|---|
| Property identity, code format, uniqueness, immutability | Tested | DB CHECK and trigger; property tests |
| Selected property enforced on every write | Tested | Static scan of 175 service functions (every writer guarded or internal); property-context tests |
| Context mismatch (direct URL, stale tab, stale form, other property's record) | Tested | property-context tests; workflow HTTP |
| Cross-property leakage (lists, dropdowns, search, reports, exports, documents, images) | Tested | multi-property, identity-exports and branding tests; static scan of page queries |
| Property switching (branding, lists, forms) | Tested (HTTP) / Requires manual verification (visual) | Workflow |
| All Properties read-only (frontend and server, 21 operations) | Tested | property-context tests; workflow HTTP |
| Property administration in the selected context | Tested | property-context tests; workflow HTTP |
| Staff-account management limited to organization-wide administrators | **Fixed + Tested (FSA-01)** | staff-administration tests; workflow HTTP |
| Property images: upload, replace, remove, fallback, isolation | Tested | property-logo and property-context tests; workflow HTTP |
| Production image and document persistence | **Blocked (FSA-07, D14)** | — |

## Operations and finance

| Item | Status | Evidence |
|---|---|---|
| Units: register, block, per-property numbering, retire | Tested | Units and property-context tests |
| Accounts: register, edit, duplicate detection, archive, labels | Tested | Accounts tests; workflow |
| Agreements: dates, overlap, lifecycle, end only via move-out | Tested | Agreements and agreement-expiry tests |
| Billing: never twice (also simultaneously), carry-forward, history kept | Tested | billing and audit-probes-lifecycle tests |
| Invoices: manual (with billing month), credit notes, numbering | Tested | finance tests |
| Payments: duplicate reference (also simultaneously), verification, reversal | Tested | payment-verification and audit-probes-lifecycle tests |
| Allocation: never more than the payment or the invoice balance; no double allocation; same property | Tested | audit-probes-lifecycle and multi-property tests |
| Partial payments, overpayment kept unallocated (credit) | Tested | audit-probes-lifecycle tests |
| Receipts and statements (identity, figures) | Tested | finance-ledger and branding tests |
| Expenses: property, organization, shared, approval, salaries | Tested | expenses-maintenance and multi-property tests |
| Work orders and maintenance | Tested | expenses-maintenance and property-context tests |
| Move-out and readiness (one open move-out, protected end of agreement) | Tested | move-out and audit-probes-lifecycle tests |
| Late fees | Not applicable | Not calculated by design (agreement terms are text; no invented fees) |
| Dashboards (property and portfolio) | Tested | dashboard and portfolio-dashboard tests |
| Reports (12) and exports (PDF, Excel, CSV, print) | Tested | Reports and identity-exports tests; workflow (every report in both modes) |
| Notices (per account and property) | Tested | Reminders unit test |
| Settings, policies, audit log | Tested | approvals and audit-probes tests |

## Data, performance, UX

| Item | Status | Evidence |
|---|---|---|
| Integrity check (dev and test) | Fixed + Tested (FSA-02) | `db:check`: all passed |
| Possible duplicate property in dev | Blocked: owner decision (FSA-05) | — |
| Pagination and portfolio performance at scale | Blocked: approval (FSA-06) | — |
| Responsive layouts, visual design, dialogs | **Requires manual verification** | Report §16 |
