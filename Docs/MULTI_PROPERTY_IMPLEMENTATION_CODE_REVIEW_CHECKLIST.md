# BAKAAL — Multi-Property Implementation Code Review Checklist

**Status:** finalized in Phase 0b (2026-11-25) as the **mandatory review checklist** for every change in the multi-property programme. It is a process document; it does not change application behaviour.
**Adoption:**
- Every pull request in the programme includes this checklist (copied into the PR description) with each item answered **Yes**, **N/A (reason)** or **No (blocking)**.
- A reviewer other than the author signs it off.
- Any **No** blocks the merge.
- The checklist is referenced from the roadmap's phase completion conditions.

> ## Mandatory requirement
> **No multi-property implementation change may be approved without confirming that existing single-property functionality and existing business rules remain preserved.**
> Evidence required:
> - the existing suites are green with no weakened assertion;
> - the Phase 0b fixed-date baseline (`phase0-baseline.int.test.ts`) passes **without re-recording**, or a re-recording is justified line by line and approved;
> - the business rules in `MULTI_PROPERTY_PHASE_0_BUSINESS_RULE_PRESERVATION.md` (BR-…) are unchanged.

References: business rules **BR-…**, tests **T-…**, gaps **G-…**, decisions **D…**, phases **P…**.

---

## A. Scope and governance
- [ ] The change belongs to the authorized phase and its scope.
- [ ] Every decision it depends on (D…) is recorded as approved in `Docs/DECISIONS.md`; nothing pending is implemented as if approved.
- [ ] The change is additive; no unrelated refactoring.

## B. Business rule preservation
- [ ] No BR-… rule changes meaning. If one must, the authorizing decision is named.
- [ ] Billing calculations (`computeBillingPreview`, `billMonth`) are unchanged apart from receiving an explicit property (BR-B01…B13).
- [ ] Payment, allocation, verification and reversal rules are unchanged (BR-P01…P09).
- [ ] Account balance formulas are unchanged; per-property balances sum to today's figure (BR-A01…A05).
- [ ] Agreement types, terms, overlap rules and the rental-ends-by-move-out rule are unchanged (BR-G01…G09).
- [ ] Move-out lifecycle and guards are unchanged (BR-M01…M07).
- [ ] Occupancy (end date inclusive) and readiness independence are unchanged (BR-O01…O03, BR-R01…R02).
- [ ] Maintenance statuses, quotes and completion rules are unchanged (BR-W01…W04).
- [ ] Expense and salary workflows, separation of duties and protections are unchanged (BR-E01…E06).
- [ ] Roles and the permission matrix are unchanged unless a decision says otherwise (BR-S01…S06).
- [ ] Financial and audit history are never rewritten or deleted (BR-H01…H04).
- [ ] Document rules are unchanged (BR-D01…D04); reports remain a single calculation for screen, PDF and Excel (BR-RP01…02).

## C. Data isolation and query filtering
- [ ] Every new or changed query on a property-scoped model has an explicit property scope (`propertyScope()` once it exists).
- [ ] The property-filter check (`property-filter-check.test.ts`) passes. New or changed sites are reviewed one by one and the inventory is re-recorded deliberately.
- [ ] Records looked up by id are checked against the actor's property access (no existence leak: "not found").
- [ ] Child records (charges, lines, credits, allocations, move-outs, readings, tasks, documents) are scoped through their parent.
- [ ] Raw SQL touched by the change is reviewed for property scope, locks and numbering.
- [ ] Organization-wide reads (accounts, users, audit) follow the visibility rules (D5, D15).

## D. Server-side authorization and property context
- [ ] Every page, server action and route handler resolves the property on the server and checks access (`requirePropertyAccess`). UI hiding is never the control.
- [ ] A new record's property comes from its **parent record** (unit, agreement, invoice), never from the switcher alone. A mismatch is refused.
- [ ] In "All properties" mode, operational writes require an explicit property.
- [ ] Direct API requests that bypass the UI are covered by tests (T-API-…).
- [ ] Revoked access takes effect on the next request (T-AUTH-04).

## E. Financial integrity
- [ ] Billing runs only for one explicit property, under its lock; duplicate protection intact (T-BIL-…).
- [ ] Payments belong to one property; allocation never crosses properties (service + trigger) (T-PAY-02, T-DB-03).
- [ ] Amounts are never summed across currencies; formatting uses the property currency (T-CUR-…).
- [ ] Dates use the property's time zone where "today" or a month boundary matters (T-TZ-…).
- [ ] Reconciliation invariants hold: dashboard outstanding = Σ balances = arrears; Balances Owed Check 0 disagreements.

## F. Module-specific
- [ ] **Accounts:** global identity kept; no duplicates; per-property figures only for accessible properties.
- [ ] **Agreements:** agreement property = unit property (service + trigger).
- [ ] **Move-out:** inherits the agreement's property; work orders from it stay in that property.
- [ ] **Occupancy and readiness:** computed per property; readiness never changes occupancy or billing.
- [ ] **Maintenance:** work order property = unit or chosen property; status rules unchanged.
- [ ] **Expenses:** linked work order and staff in the same property; head-office handling per D10 only.
- [ ] **Documents:** access through the owner record's property; storage keys unchanged.
- [ ] **Reporting:** explicit scope; portfolio = Σ properties per currency; screen = PDF = Excel.

## G. Database and migrations
- [ ] Migrations are additive (no drop, rename or rewrite); nullable first, back-filled, then constrained.
- [ ] Old code runs against the new schema (rollback compatibility).
- [ ] Rehearsed on a restored production copy: row counts and financial checksums equal; `db:check` passes before and after (T-MIG-…).
- [ ] New consistency triggers and integrity rules are added where the change introduces a cross-property link.
- [ ] No applied migration file is edited.

## H. Audit history
- [ ] New property-scoped actions write their property on the audit event; existing audit rows are untouched.
- [ ] No audit cleanup, truncation or rewrite is introduced (including in tests).

## I. Tests and regression
- [ ] New behaviour has tests in the strategy's matrix (IDs named in the PR).
- [ ] The full suites pass: unit, integration (including the fixed-date baseline), workflow, smoke, storage restart; `db:check` on dev and test.
- [ ] No existing assertion weakened or removed; no test skipped.
- [ ] The two-property fixture is used for isolation tests.

## J. Performance
- [ ] New queries on large tables use `(propertyId, …)` indexes or are justified; no N+1 introduced in lists or reports.
- [ ] Performance targets in the test strategy are re-measured when lists, reports or the dashboard change (T-PERF-…).

## K. Usability and mobile
- [ ] The property context (chip, breadcrumbs) is visible on every changed screen.
- [ ] Single-property users see no switcher dropdown and no Portfolio menu (T-REG-03).
- [ ] Changed screens work at phone width (360–390 px) with no horizontal page scroll (T-UI-03).

## L. Deployment and rollback
- [ ] `DEPLOYMENT.md` lists the phase's migrations, backup step and post-deploy checks.
- [ ] A Neon backup branch is taken before production migrations; `db:neon:status` shows exactly the expected pending migrations.
- [ ] The rollback path (previous commit on the new schema) is stated and was rehearsed where the schema changed.
- [ ] After deploy: health, latest migration and signed-in smoke on production are confirmed.

---

**Reviewer sign-off:** name, date, phase, PR, and "single-property behaviour and business rules preserved: Yes".
