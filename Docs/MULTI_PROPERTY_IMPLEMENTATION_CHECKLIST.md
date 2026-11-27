# BAKAAL — Multi-Property Implementation Checklist

**Date:** 2026-11-25 · **Status:** Proposed. Nothing is ticked: implementation has not started.
Every item states its **completion criterion** ("✔ when …"). Test IDs refer to `MULTI_PROPERTY_TEST_STRATEGY.md`; phases to `MULTI_PROPERTY_IMPLEMENTATION_ROADMAP.md`; decisions to `MULTI_PROPERTY_DECISION_REGISTER.md`.

**Rule for every item:** existing business rules, financial calculations and workflows are not changed. A change that would alter them is out of scope and needs a separate decision.

---

## 0. Governance (before any code)

- [ ] Plan, roadmap and test strategy approved by management — ✔ when the approval is recorded in `Docs/DECISIONS.md`.
- [ ] Gating decisions D1, D2, D3, D7, D16, D17 decided — ✔ when each is recorded with a date.
- [ ] Code review checklist adopted (scope on every query; property from the parent record; no rule changes) — ✔ when it is added to the PR template.
- [ ] Each phase authorized separately — ✔ when the phase approval is recorded.

## 1. Architecture (P0–P2)

- [ ] Baseline captured: commit, migrations, test counts, `db:check` output — ✔ when stored with the fixtures (P0).
- [ ] Reference outputs (reports on screen, PDF and Excel; dashboard; balances; statements) stored as fixtures — ✔ when T-REG-02 reproduces them twice.
- [ ] `Property` mapped in code with `@@map("Building")` — ✔ when the Prisma client compiles and no table is renamed (`prisma migrate diff` shows only additive changes).
- [ ] `PropertyContext` resolver implemented — ✔ when T-CTX-01..02 pass.
- [ ] `getBuilding()` removed from every write path (20 files at baseline) — ✔ when a grep shows it only in the compatibility helper and T-CTX-05 passes.

## 2. Database, schema and migrations

- [ ] M1a property attributes; code back-filled per D1; `code` NOT NULL — ✔ when T-MIG-01..04 pass on rehearsal and production.
- [ ] M1b Organization row — ✔ when settings read it.
- [ ] M1c access tables; every existing user `allProperties = true` — ✔ when the query shows all users with full access.
- [ ] M2a `AuditEvent.propertyId` — ✔ when new events carry it (T-AUD-01) and old ones are unchanged (T-AUD-02).
- [ ] M2b Block, `Unit.blockId`, `StaffTask.propertyId` (then NOT NULL, M4) — ✔ when the back-fill count is 0 nulls.
- [ ] M2c `Party.originPropertyId` — ✔ when every party has Property 1.
- [ ] M2d `Document.propertyId` and new owner types — ✔ when the back-fill matches the owner property for 100% of attached documents.
- [ ] M3a–M3f consistency triggers — ✔ when T-DB-01 (each forbidden SQL write refused) passes.
- [ ] M3g indexes — ✔ when the query plans use them (T-PERF-01).
- [ ] No migration drops, renames or rewrites data — ✔ when the migration review confirms additive SQL only.
- [ ] Each migration rehearsed on a restored production dump — ✔ when T-MIG-01..03 equal counts and checksums are recorded.

## 3. Authorization and security (P3)

- [ ] `Actor.propertyIds` loaded per session — ✔ when unit tests cover all / some / none.
- [ ] `requirePropertyAccess` on every record get and every write — ✔ when T-AUTH-01..02 pass for every module.
- [ ] Foreign records return "not found" (no existence leak) — ✔ when T-AUTH-01 asserts 404.
- [ ] API routes checked (`/api/accounts/[id]/context`, `/api/billing-report`, `/api/documents`, `/api/documents/[id]`, report download/export) — ✔ when T-API-01..04 pass.
- [ ] Server actions re-check property — ✔ when T-API-05 passes.
- [ ] Access revocation effective on the next request — ✔ when T-AUTH-04 passes.
- [ ] Roles and permission matrix unchanged — ✔ when `permissions.ts` matrix diff is empty and T-AUTH-06 passes.
- [ ] Single-admin exception per D18 — ✔ when T-AUTH-08 passes.
- [ ] Security review signed off — ✔ when the reviewer's note is attached to P3 and P12.

## 4. Property context and switching (P2–P3)

- [ ] Switcher lists only accessible properties; hidden for single-property users — ✔ when T-UI-01 and T-REG-03 pass.
- [ ] Context cookie validated on every request — ✔ when T-CTX-02 passes.
- [ ] All-properties mode: create actions require a property — ✔ when T-CTX-03 passes.
- [ ] Record pages show their own property and a switch notice — ✔ when T-CTX-04 passes.
- [ ] Context chip and breadcrumbs on every page — ✔ when T-UI-02 passes.
- [ ] Server-side isolation of every list, report and dashboard — ✔ when T-ISO-01..05 pass and the scope-lint test (T-ISO-03) is in CI.

## 5. Properties, blocks, units and readiness (P4)

- [ ] Properties register, details and lifecycle (Active, Inactive, Archived) with pre-checks — ✔ when T-LIFE-01..05 pass.
- [ ] Only portfolio admins administer properties (D12) — ✔ when T-AUTH-02 covers property admin actions.
- [ ] Blocks (optional) per property — ✔ when T-UNIT-03 passes.
- [ ] Unit numbers unique per property (D3) — ✔ when T-UNIT-01..02 pass.
- [ ] Units register by property and block; retirement unchanged — ✔ when the existing retire-unit suite is green.
- [ ] Occupancy rules unchanged (end date inclusive) — ✔ when T-OCC-01..03 pass.
- [ ] Readiness independent of occupancy and billing — ✔ when T-RDY-01 passes.
- [ ] Staff tasks carry a property; assignment to current staff of that property — ✔ when the operations suite plus a new task test pass.

## 6. Accounts and agreements (P5)

- [ ] Accounts global; duplicate check organization-wide — ✔ when T-ACC-03 passes.
- [ ] Visibility per D5 — ✔ when T-ACC-02 passes.
- [ ] Per-property balances; Σ equals today's global balance — ✔ when T-ACC-01 and T-ACC-04 pass.
- [ ] Agreement property = unit property (service + trigger) — ✔ when T-AGR-01..02 pass.
- [ ] Agreement rules unchanged (overlap, rental end via move-out, terms) — ✔ when T-AGR-03..05 and the existing suites are green.

## 7. Billing (P6)

- [ ] Preview and issue take an explicit property; refused in All mode — ✔ when T-BIL-01 and T-BIL-04 pass.
- [ ] Duplicate prevention and per-property lock unchanged — ✔ when T-BIL-02..03 pass.
- [ ] Property time zone used for "today" and month boundaries — ✔ when T-TZ-01..03 pass.
- [ ] Manual invoices take their property from the unit — ✔ when T-BIL-06 passes.
- [ ] Inactive or archived properties not billed — ✔ when T-BIL-05 passes.
- [ ] `computeBillingPreview` and every billing rule unchanged — ✔ when its diff is empty and T-BIL-07..08 are green.

## 8. Payments (P7)

- [ ] Payment property set from context or invoice — ✔ when T-PAY-01 passes.
- [ ] Same-property allocation (service + trigger) — ✔ when T-PAY-02 and T-DB-03 pass.
- [ ] Existing allocation rules (verified only, same account, ≤ unallocated, ≤ balance) unchanged — ✔ when T-PAY-03..05 pass.
- [ ] `(method, reference)` uniqueness stays global — ✔ when T-PAY-06 passes.
- [ ] Reversal and verification access per property — ✔ when T-PAY-07 passes.
- [ ] Receipts, ledger and reminders scoped — ✔ when T-ISO-01 covers them.

## 9. Expenses and head office (P8)

- [ ] Expenses scoped per property — ✔ when T-EXP-01 passes.
- [ ] Linked work order and staff in the same property — ✔ when T-EXP-02 passes.
- [ ] Head-office expenses per D10 — ✔ when T-EXP-03 passes and D10 is recorded.
- [ ] Approval and payment workflow and separation of duties unchanged — ✔ when T-EXP-04..05 and the existing expense suites are green.

## 10. Maintenance and move-out (P9)

- [ ] Work orders in the unit's (or chosen) property — ✔ when T-MNT-01 passes.
- [ ] Status rules unchanged — ✔ when T-MNT-02 passes.
- [ ] Overdue per D9 (if decided) — ✔ when T-MNT-04 passes.
- [ ] Move-out scoped; rules and guards unchanged — ✔ when T-MO-01..05 pass.
- [ ] Work orders from a move-out in the same property — ✔ when T-MO-04 passes.

## 11. Reports and dashboards (P10)

- [ ] Report scope (one, several, all accessible) — ✔ when T-REP-04 passes.
- [ ] Portfolio totals = Σ properties, per currency — ✔ when T-REP-01 and T-CUR-01 pass.
- [ ] No cross-currency sums; formatting per property currency — ✔ when T-CUR-01..03 pass.
- [ ] Historical reports equal the baseline — ✔ when T-REP-02 passes.
- [ ] Screen = PDF = Excel — ✔ when T-REP-03 passes.
- [ ] Portfolio dashboard and comparison — ✔ when T-ISO-04, T-RDY-02 and T-MNT-03 pass.

## 12. Settings (P11)

- [ ] Organization settings page — ✔ when settings read and write the Organization row (admins only).
- [ ] Property policies with propose → approve — ✔ when the existing policy tests pass and new keys are tested.
- [ ] Precedence agreement ▶ property ▶ organization ▶ review — ✔ when the precedence unit tests pass and T-BIL-07 is unchanged.
- [ ] Currency and code locks — ✔ when T-CUR-02 passes.

## 13. Documents and audit

- [ ] Document access through the owner's property — ✔ when T-DOC-01..02 pass.
- [ ] `Document.propertyId` stamped on attach — ✔ when new documents carry it.
- [ ] R2 live in production (D14) — ✔ when `/api/health` shows `storageKind: s3` and T-DOC-03 passes.
- [ ] Audit events carry the property going forward; visibility per D15 — ✔ when T-AUD-01 and T-AUTH-07 pass.
- [ ] Historical audit untouched — ✔ when T-AUD-02 passes.

## 14. Testing

- [ ] Two-property fixture in `bakaal_test` — ✔ when used by every new integration file.
- [ ] Every P0 test in the strategy implemented — ✔ when the matrix status column is all "implemented".
- [ ] Every P1 test implemented before the second property — ✔ when it is checked at the P12 gate.
- [ ] Existing suites green with no weakened assertion — ✔ when T-REG-01 passes and the review confirms.
- [ ] Workflow test extended (switcher, context, prompts, mobile) — ✔ when T-UI-01..03 pass.

## 15. Performance

- [ ] Large seed (25 properties × 400 units × 24 months) on a local database — ✔ when the seed script exists.
- [ ] Targets met or accepted — ✔ when T-PERF-01..03 are recorded.

## 16. Deployment and rollback (every phase)

- [ ] Neon backup branch before each migration — ✔ when its name is in the deploy log.
- [ ] `db:neon:status` shows exactly the expected pending migrations — ✔ when recorded before deploy.
- [ ] Health and production smoke after deploy — ✔ when T-PRD-01..02 pass.
- [ ] Rollback compatibility (old code on new schema) — ✔ when T-MIG-05 / T-PRD-03 pass in rehearsal.
- [ ] `DEPLOYMENT.md` updated for each phase's steps — ✔ when the doc lists that phase's migrations and checks.

## 17. Second-property onboarding (P13)

- [ ] All items of `MULTI_PROPERTY_MIGRATION_AND_ONBOARDING_PLAN.md` Part B (before, during, go-live, after) — ✔ when each is ticked with its own criterion.
- [ ] Management go-live approval (D13) — ✔ when recorded.

## 18. Traceability

The test strategy's P0 and P1 tests are all referenced in this checklist:

| Test group | Checklist section |
|---|---|
| T-ISO, T-CTX | §1, §4 |
| T-AUTH, T-API | §3 |
| T-UNIT, T-OCC, T-RDY, T-LIFE | §5 |
| T-ACC, T-AGR | §6 |
| T-BIL, T-TZ | §7 |
| T-PAY, T-DB-03 | §8 |
| T-EXP | §9 |
| T-MNT, T-MO | §10 |
| T-REP, T-CUR | §11, §12 |
| T-DOC, T-AUD | §13 |
| T-MIG, T-DB-01..02 | §2 |
| T-REG, T-UI | §1, §4, §14 |
| T-PERF | §15 |
| T-PRD | §16 |
