# BAKAAL — Multi-Property Test Strategy

**Date:** 2026-11-25 · **Status:** Proposed (no test written yet)
**Related:** `MULTI_PROPERTY_IMPLEMENTATION_READINESS_REPORT.md` (risks **R-…**, gaps **G-…**), `MULTI_PROPERTY_IMPLEMENTATION_CHECKLIST.md`, `MULTI_PROPERTY_IMPLEMENTATION_ROADMAP.md` (phases **P0–P13**)

---

## 1. Principles

1. **Regression first.** Every phase must leave the existing suites green, with no assertion weakened:
   - unit tests (24 files, 138 tests);
   - integration tests (38 files, 355 tests);
   - the workflow test (314 checks), the smoke test and the storage-restart test;
   - `db:check` (23 rules).
2. **Identical single-property output.** The Phase 0 baseline outputs must be byte-identical (or numerically identical where timestamps differ) after every phase while only Property 1 exists:
   - report screens, PDF and Excel;
   - dashboard figures, account balances and statements.
3. **Two-property fixture for everything new.** A shared seed in `bakaal_test`:

   | Property | Currency | Time zone | Notes |
   |---|---|---|---|
   | **A** `TST-A` | KES | Africa/Nairobi | No blocks |
   | **B** `TST-B` | KES | Africa/Nairobi | Two blocks |
   | **C** `TST-C` | USD | Africa/Nairobi; one variant uses a different time zone for the tz tests | Used for the currency tests |

   Plus one **shared account** with agreements in A and B, and users granted A only, B only, A+B, and all.
4. **Defence in depth is tested at both layers.** Every cross-property rule gets a service test and a direct-SQL test against its database trigger.
5. **No production data in tests.** Tests run only against `bakaal_test` (`assertTestDatabase`), as today. The migration rehearsal uses a restored production dump on a local throw-away database, never Neon.

## 2. Test levels

| Level | Tooling (existing) | What is added |
|---|---|---|
| Unit | Vitest (`npm test`) | Property-scope helpers, currency grouping, time-zone date helpers, precedence resolver |
| Integration | Vitest + `bakaal_test` (`npm run test:integration`) | Isolation, access, billing, payments, balances, agreements, move-out, maintenance, expenses, reports, lifecycle |
| Database integrity | SQL (`npm run db:check`) plus direct-insert tests | New cross-property consistency rules; trigger refusals |
| Authorization | Integration + HTTP (smoke harness) | Role × property-access matrix; direct API requests |
| UI / mobile | Browser workflow test (`npm run test:workflow`) | Switcher, context chip, prompts, notices, phone layout |
| Migration | Scripted rehearsal on a restored dump | Row counts, financial checksums, `db:check`, idempotency |
| Performance | Scripted seed (e.g. 25 properties × 400 units) on a local database | List, report and dashboard timings |
| Production readiness | Checklist in P12 | Health, logs, rollback drill, sign-off |

## 3. Test matrix

Priority: **P0** blocks the phase · **P1** blocks the second property · **P2** recommended.

### 3.1 Property isolation and context (R-01, R-02, R-15)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-ISO-01 | Every list service called with scope A | Only A's rows; zero B rows (seeded markers) | All lists | R-01 | P0 |
| T-ISO-02 | Scope "all accessible" for a user with A+B | A and B rows, C absent | All lists | R-01 | P0 |
| T-ISO-03 | Scope-lint: each service touching a property-scoped model is called without a scope | Test fails the build (no unscoped `findMany`) | All | R-01 | P0 |
| T-ISO-04 | Dashboard in Property A mode | Figures equal the A-only computation | Dashboard | R-01, R-03 | P0 |
| T-ISO-05 | Report loader with scope A | No B invoices, payments or expenses in any section | Reports | R-01 | P0 |
| T-CTX-01 | Property context changed from A to B (switcher) | Next request lists only B; the cookie value is validated | Context | R-15 | P0 |
| T-CTX-02 | Context cookie forged with a property the user lacks | Falls back to the default; no B data | Context | R-14 | P0 |
| T-CTX-03 | In All mode, a create action | Server refuses a create without an explicit property; UI asks first | All creates | R-15 | P0 |
| T-CTX-04 | Opening a B record while the context is A | Page shows B as the record's property and a notice; context unchanged | Record pages | R-15 | P1 |
| T-CTX-05 | A form submitted in context A with a parent record (unit, agreement, invoice) of B | Refused: the property comes from the parent; mismatch rejected | All writes | R-15 | P0 |

### 3.2 Authorization and direct requests (R-14, R-02)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-AUTH-01 | User authorized for A requests B's unit, account-in-B-only, agreement, invoice, payment, expense, work order, move-out by id | "Not found" (404), nothing revealed | All get services | R-14 | P0 |
| T-AUTH-02 | Same user attempts writes on B (create agreement on a B unit, record payment in B, approve a B expense, update a B work order, finalize a B move-out) | Refused server-side; nothing written; no audit of success | All writes | R-14 | P0 |
| T-AUTH-03 | User with all properties | Access to A, B and C | All | R-14 | P0 |
| T-AUTH-04 | Staff access to B revoked while signed in | Next request to B refused; B leaves the switcher | Access | R-14 | P0 |
| T-AUTH-05 | Deactivated user | Cannot sign in (existing rule unchanged) | Auth | R-27 | P0 |
| T-AUTH-06 | Role matrix × access (no / one / all) for each permission | Permission and property must both pass | All | R-14 | P0 |
| T-AUTH-07 | Auditor with A only | Read-only A; audit log filtered to A (D15) | Audit | R-14, R-24 | P1 |
| T-AUTH-08 | Single-admin verification exception in a property with another verifier who has access to that property | Exception unavailable (rule per D18) | Payments | R-14 | P1 |
| T-API-01 | Direct `GET /api/accounts/{B-only account}/context` as an A user | 404 | API | R-02 | P0 |
| T-API-02 | Direct `GET /api/documents/{B document}` | 404; no file bytes | Documents | R-02 | P0 |
| T-API-03 | Direct `GET /api/billing-report?property=B` as an A user | Refused | API | R-02 | P0 |
| T-API-04 | Report download/export with a B scope or a mixed scope | Refused; never silently filtered to A without saying so | Reports | R-02 | P0 |
| T-API-05 | Server action invoked with a crafted form posting a B id | Refused (same as T-AUTH-02) | Actions | R-02 | P0 |

### 3.3 Units, occupancy and readiness (R-10)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-UNIT-01 | Same unit number in A and B | Allowed | Units | — | P0 |
| T-UNIT-02 | Duplicate unit number in A, any letter case | Refused (existing rule) | Units | R-27 | P0 |
| T-UNIT-03 | Unit assigned to a block of another property | Refused (service + trigger) | Units | R-12 | P0 |
| T-OCC-01 | Unit occupied through its agreement end date | Occupied on the end date | Occupancy | R-10 | P0 |
| T-OCC-02 | The day after the end date | Vacant | Occupancy | R-10 | P0 |
| T-OCC-03 | Occupancy figures in A unaffected by B agreements | Correct per property and per portfolio | Occupancy | R-10, R-03 | P0 |
| T-RDY-01 | Readiness changed in B | A unchanged; occupancy and billing unchanged (existing rule) | Readiness | R-27 | P0 |
| T-RDY-02 | Portfolio readiness board | Counts per property = per-property counts | Readiness | R-03 | P1 |

### 3.4 Accounts and agreements (R-09)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-ACC-01 | Shared account with agreements in A and B | One account; balance per property; combined per currency only for users with A and B | Accounts | R-03 | P0 |
| T-ACC-02 | User with A only views the shared account | Sees the account and A figures; B figures hidden (D5) | Accounts | R-01 | P0 |
| T-ACC-03 | Duplicate account across properties | Refused as today (organization-wide check) | Accounts | R-27 | P0 |
| T-ACC-04 | Account balance tests: invoices − credits − verified payments per property | Matches the ledger per property; sum across properties = today's global figure | Balances | R-03 | P0 |
| T-AGR-01 | Agreement on a unit of another property (service) | Refused | Agreements | R-09 | P0 |
| T-AGR-02 | Same, by direct SQL | Trigger refuses | DB | R-09 | P0 |
| T-AGR-03 | Overlapping agreements on a unit | Refused (existing exclusion) | Agreements | R-27 | P0 |
| T-AGR-04 | Rental agreement ended without a move-out | Refused (existing trigger) | Agreements | R-27 | P0 |
| T-AGR-05 | Agreement ends during a billing period | Month held for review (PARTIAL_PERIOD); never billed after the end (existing) | Billing | R-07 | P0 |

### 3.5 Billing (R-07, R-08)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-BIL-01 | Billing preview and issue for A | Only A agreements; B untouched | Billing | R-07 | P0 |
| T-BIL-02 | Billing generated twice for A, same month | Second run "nothing new to invoice" (existing) | Billing | R-07 | P0 |
| T-BIL-03 | A and B billed at the same time (parallel) | Both succeed; per-property locks; no duplicates | Billing | R-07 | P0 |
| T-BIL-04 | Billing in All mode | Not offered; the server refuses without a property | Billing | R-15 | P0 |
| T-BIL-05 | Inactive or archived property | Billing refused | Billing | R-16, R-17 | P0 |
| T-BIL-06 | Manual invoice for a B unit while the context is A | Invoice belongs to B (from the unit) or is refused per context rule; never stamped A | Invoices | R-15 | P0 |
| T-BIL-07 | Existing billing integration suite | Unchanged and green | Billing | R-27 | P0 |
| T-BIL-08 | Billed month blocks an earlier move-out date unless fully credited | Unchanged (existing rule) | Billing | R-27 | P0 |

### 3.6 Payments and allocation (R-05, R-06)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-PAY-01 | Payment recorded in A | `propertyId` = A; pending until verified (existing) | Payments | R-05 | P0 |
| T-PAY-02 | Payment from A allocated to an invoice of B (same account) | Refused by the service | Payments | R-06 | P0 |
| T-PAY-03 | Invoice allocated to a payment of another account | Refused (existing party check) | Payments | R-05 | P0 |
| T-PAY-04 | Partial allocation, then the remainder later | Both allocations; balances correct (existing) | Payments | R-05 | P0 |
| T-PAY-05 | Overpayment | Excess stays unallocated on the payment in its property | Payments | R-05 | P0 |
| T-PAY-06 | Duplicate (method, reference) across properties | Refused organization-wide (existing) | Payments | R-05 | P0 |
| T-PAY-07 | Reversal of a B payment by an A-only user | Refused | Payments | R-14 | P0 |
| T-DB-03 | Direct SQL insert of an allocation linking an A payment to a B invoice | Trigger refuses | DB | R-06 | P0 |

### 3.7 Expenses, maintenance, move-out (R-11, R-12, R-13)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-EXP-01 | Expense recorded in A | Belongs to A; appears only in A reports | Expenses | R-13 | P0 |
| T-EXP-02 | Expense in A linked to a B work order or staff member | Refused (service + trigger) | Expenses | R-13 | P0 |
| T-EXP-03 | Head-office expense (per D10) | Recorded at organization level; excluded from property P&L; shown in portfolio | Expenses | R-13 | P1 |
| T-EXP-04 | Approval separation of duties | Unchanged (existing) | Expenses | R-27 | P0 |
| T-EXP-05 | Salary payments per staff member per month | Unchanged exclusion; staff home property | Salaries | R-27 | P0 |
| T-MNT-01 | Work order on a B unit created in context A | Belongs to B or is refused; never A | Maintenance | R-12 | P0 |
| T-MNT-02 | Work-order status rules | Unchanged (forward-only, closed final) | Maintenance | R-27 | P0 |
| T-MNT-03 | Portfolio maintenance counts | Σ per property | Maintenance | R-03 | P1 |
| T-MNT-04 | Overdue per D9 rule | Counted per the decided rule | Maintenance | R-12 | P2 |
| T-MO-01 | Move-out started on a B agreement by an A-only user | Refused | Move-out | R-11 | P0 |
| T-MO-02 | Move-out finalized in B | B agreement ends; B unit readiness set; A unaffected | Move-out | R-11 | P0 |
| T-MO-03 | Billing after a finalized move-out | Not billed after the end date (existing) | Billing | R-11 | P0 |
| T-MO-04 | Work order opened from a B move-out | Belongs to B | Move-out | R-12 | P0 |
| T-MO-05 | Existing move-out integration suites | Unchanged and green | Move-out | R-27 | P0 |

### 3.8 Properties lifecycle (R-16, R-17)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-LIFE-01 | Property inactive | No new agreements or billing runs; payments still recordable and allocatable (D11) | Properties | R-17 | P0 |
| T-LIFE-02 | Reactivation | Normal operation | Properties | R-17 | P1 |
| T-LIFE-03 | Archive with an agreement in force | Refused (pre-check) | Properties | R-16 | P0 |
| T-LIFE-04 | Archived property | Read-only; trigger refuses new agreements, invoices and runs | Properties | R-16 | P0 |
| T-LIFE-05 | Archived property in historical reports | Included for past periods | Reports | R-16 | P1 |

### 3.9 Reports, currency, time zone (R-03, R-04, R-08, R-18, R-26)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-REP-01 | Portfolio totals displayed | Σ property figures, per currency | Reports | R-03 | P0 |
| T-REP-02 | Historical report for a past period | Same figures as before migration (baseline) | Reports | R-19 | P0 |
| T-REP-03 | Property report screen = PDF = Excel | Identical (existing single source) | Reports | R-26 | P0 |
| T-REP-04 | Report scope list contains an inaccessible property | Refused | Reports | R-14 | P0 |
| T-CUR-01 | Two properties with different currencies | Never summed; shown per currency | Reports, dashboard | R-04 | P0 |
| T-CUR-02 | Property currency change after a money record | Refused (locked) | Properties | R-04 | P0 |
| T-CUR-03 | Amount formatting | Each amount in its property's currency | UI | R-04 | P0 |
| T-CUR-04 | Converted report without an approved rate | Not available | Reports | R-04 | P1 |
| T-TZ-01 | Month boundary for a property in another time zone | "Today" and billing month follow the property tz | Billing | R-08 | P1 |
| T-TZ-02 | Due dates and arrears bands | Computed in the property tz | Finance | R-08 | P1 |
| T-TZ-03 | Existing date tests with Africa/Nairobi | Unchanged | Dates | R-27 | P0 |

### 3.10 Documents and audit (R-23, R-24)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-DOC-01 | Download a B document as an A-only user | 404 | Documents | R-23 | P0 |
| T-DOC-02 | Documents list in context A | Only documents of A records (plus accessible accounts) | Documents | R-01 | P0 |
| T-DOC-03 | Storage restart test with R2 | Unchanged and green | Storage | R-23 | P1 |
| T-AUD-01 | New audit events carry the property | Property set for property-scoped actions | Audit | R-24 | P1 |
| T-AUD-02 | Historical audit events | Unchanged (append-only trigger) | Audit | R-19 | P0 |

### 3.11 Migration (R-19, R-20, R-21)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-MIG-01 | Each migration step on a restored production dump | Succeeds; `db:check` passes before and after | DB | R-20 | P0 |
| T-MIG-02 | Row counts of all tables before and after | Equal (except new tables and rows) | DB | R-19 | P0 |
| T-MIG-03 | Financial checksums (Σ invoice totals, payments, allocations, credit notes, expenses per status) | Equal | DB | R-19 | P0 |
| T-MIG-04 | Property 1 keeps its id; every `buildingId` unchanged | Verified by query | DB | R-19 | P0 |
| T-MIG-05 | Old code against the migrated schema (rollback drill) | Starts and works for single-property use | Deploy | R-21 | P0 |
| T-MIG-06 | Re-running a back-fill | Idempotent; no duplicates | DB | R-20 | P1 |
| T-DB-01 | Each consistency trigger: forbidden insert or update by SQL | Refused with a clear message | DB | R-01, R-06 | P0 |
| T-DB-02 | New `db:check` rules on dev and test | Pass | DB | R-19 | P0 |

### 3.12 Regression, performance, UI and production readiness (R-22, R-25, R-27)

| ID | Scenario | Expected outcome | Module | Risk | Priority |
|---|---|---|---|---|---|
| T-REG-01 | All existing suites after each phase | Green, unchanged assertions | All | R-27 | P0 |
| T-REG-02 | Baseline outputs (P0) re-generated with one property | Identical | All | R-27 | P0 |
| T-REG-03 | Single-property UI | No switcher dropdown, no Portfolio menu; otherwise unchanged | UI | R-27 | P0 |
| T-REG-04 | Workflow test (314 checks) | Green | UI | R-27 | P0 |
| T-REG-05 | Smoke test (all roles, all links) | Green | UI | R-27 | P0 |
| T-REG-06 | `db:check` (23 + new rules) on dev and test | Pass | DB | R-27 | P0 |
| T-PERF-01 | 25 properties × 400 units × 24 months: invoice list, payments list | < 500 ms server time (target, to be confirmed) | Performance | R-25 | P1 |
| T-PERF-02 | Portfolio dashboard and comparison | < 1.5 s (target) | Performance | R-25 | P1 |
| T-PERF-03 | Billing preview for the largest property | < 3 s (target) | Performance | R-25 | P2 |
| T-UI-01 | Switcher search, selection, persistence, keyboard | Works | UI | R-15 | P1 |
| T-UI-02 | Context chip and breadcrumbs on every page | Present and correct | UI | R-15 | P1 |
| T-UI-03 | Phone width (360–390 px) every page | No horizontal scroll; drawer has the switcher | Mobile | — | P1 |
| T-PRD-01 | Health check after deploy | `database: ok`, expected latest migration | Deploy | R-22 | P0 |
| T-PRD-02 | Signed-in smoke on production (one property) | All pages as before | Deploy | R-22 | P0 |
| T-PRD-03 | Rollback drill (code to the previous commit) on staging | Works with the migrated schema | Deploy | R-21 | P0 |

## 4. Specific scenarios requested

| Request | Test IDs |
|---|---|
| User of A accesses B | T-AUTH-01, T-AUTH-02 |
| Payment from A settles an invoice of B | T-PAY-02, T-DB-03 |
| Invoice allocated to an account of another property | T-PAY-03 (party check), T-PAY-02 (property) |
| Billing generated twice | T-BIL-02, T-BIL-03 |
| Two properties with different currencies | T-CUR-01..03 |
| Agreement ends during a billing period | T-AGR-05 |
| Unit occupied through its end date / vacant the next day | T-OCC-01, T-OCC-02 |
| Move-out finalized | T-MO-02, T-MO-03 |
| Property archived / inactive | T-LIFE-01, T-LIFE-03..05 |
| Staff access revoked | T-AUTH-04 |
| Portfolio totals displayed | T-REP-01, T-CUR-01 |
| Historical reports generated | T-REP-02, T-LIFE-05 |
| Property context changed | T-CTX-01, T-CTX-02 |
| Bypassing UI restrictions with direct API requests | T-API-01..05 |

## 5. Acceptance criteria by gate

| Gate | Criteria |
|---|---|
| End of each phase | All P0 tests of the phase pass; T-REG-01..06 pass; no existing assertion changed; reviewer sign-off |
| Before second-property data (P13) | All P0 and P1 tests pass; T-MIG-01..05 pass on a production copy; T-PRD-03 drill done; performance targets met or accepted; D-gating decisions approved |
| After go-live | T-PRD-01..02 pass; first billing run of the new property reviewed in preview by two people; first week of daily `db:check` clean |
