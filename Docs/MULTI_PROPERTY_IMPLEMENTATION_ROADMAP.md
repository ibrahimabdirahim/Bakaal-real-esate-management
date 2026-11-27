# BAKAAL — Multi-Property Implementation Roadmap

**Date:** 2026-11-25 · **Status:** Proposed. Implementation is not authorized; each phase needs its own approval.
**Related:**
- readiness report (gaps **G-…**, risks **R-…**);
- test strategy (**T-…**);
- migration plan (steps **M…**);
- decision register (**D…**);
- architecture plan (**AP §…**).

---

## 1. Phase sequence and dependencies

```mermaid
flowchart LR
  P0[P0 Baseline] --> P1[P1 Foundation] --> P2[P2 Context & isolation] --> P3[P3 Access] --> P4[P4 Properties & units] --> P5[P5 Accounts & agreements] --> P6[P6 Billing] --> P7[P7 Payments] --> P10[P10 Reports & dashboard]
  P4 --> P9[P9 Maintenance & move-out]
  P5 --> P9
  P7 --> P8[P8 Expenses & head office] --> P10
  P9 --> P10
  P6 --> P11[P11 Settings]
  P10 --> P12[P12 Production readiness]
  P11 --> P12
  R2[(R2 live · D14)] --> P12
  P12 --> P13[P13 Migration completion & 2nd property]
```

**Rollout stages** (decision D17, progressive releases):

| Stage | Content | Users see |
|---|---|---|
| S1 — Invisible foundation | P0–P2 released to production | Nothing changes |
| S2 — Single-property multi-ready | P3–P11 released one by one, still with one property | The property name and code; otherwise identical; no switcher dropdown, no Portfolio menu (AP §17.1) |
| S3 — Readiness sign-off | P12 | No change |
| S4 — Pilot property | P13: second property created **Inactive**, configured, dry-run billing | Admins and the new property's staff see the switcher |
| S5 — Go-live | Second property **Active** | Portfolio views become meaningful |

Milestones:
- **M-A:** S1 complete (isolation in place).
- **M-B:** P7 complete (financial integrity).
- **M-C:** P12 sign-off.
- **M-D:** second property active.

Mapping to the architecture plan's phases (AP §22):

| AP phase | Roadmap phase(s) |
|---|---|
| 0 Foundation | P0, P1, P2 |
| 1 Property management | P4 |
| 2 Context & navigation | P2 (server), P3 (switcher UI) |
| 3 Units & blocks | P4 |
| 4 Accounts & agreements | P5 |
| 5 Billing & payments | P6, P7 |
| 6 Expenses & financial reporting | P8, P10 |
| 7 Maintenance & operations | P9 |
| 8 Staff & permissions | P3 (moved early, as the AP recommends) |
| 9 Documents & storage | P3 (access), P9 (stamping), P12 (R2) |
| 10 Portfolio analytics | P10 |
| (none) Settings | P11 |
| (none) Readiness and onboarding | P12, P13 |

Sequence changes against the brief, and why: access (P3) before property management (P4); production readiness (P12) before onboarding (P13); migration split across phases. The reasons are in readiness report §7.

---

## 2. Phases

Each phase lists: objective · scope · areas likely affected · DB changes · dependencies · risks · tests · acceptance · rollback · completion conditions. "Areas likely affected" names existing files from the code inspection; the list is indicative, not exhaustive.

### P0 — Baseline and preservation
- **Objective:** freeze a provable reference of today's behaviour.
- **Scope:**
  - Record the baseline: commit, migration list, test counts, `db:check` output.
  - Generate reference outputs on a seeded `bakaal_test`: every report on screen, as PDF and as Excel; dashboard figures; balances and statements for all accounts.
  - Store the outputs as test fixtures.
  - Write the "scope-lint" test skeleton.
  - Agree the code review checklist.
- **Areas:** tests and scripts only (`src/server/*.int.test.ts`, `scripts/`).
- **DB:** none.
- **Depends on:** approval; D17.
- **Risks:** R-27.
- **Tests:** T-REG-01..06 recorded as the baseline.
- **Acceptance:** baseline outputs are reproducible twice in a row.
- **Rollback:** not applicable (no application change).
- **Completion:** baseline fixtures committed (on approval); suites green.

### P1 — Organization and property foundation
- **Objective:** give the property its identity and the organization its record, without changing behaviour.
- **Scope:**
  - Prisma `model Property @@map("Building")` with relation fields mapped.
  - Property attributes (M1a), Organization (M1b), access tables (M1c), all unused by the UI.
  - Property currency and time zone exposed through a read helper (not yet used).
- **Areas:** `prisma/schema.prisma`, `src/server/services/common.ts` (`getBuilding`/`findBuilding` kept), admin settings service (read).
- **DB:** M1a, M1b, M1c.
- **Depends on:** P0; D1, D2, D16.
- **Risks:** R-19, R-20, R-21.
- **Tests:** T-MIG-01..05 (rehearsal), T-REG-*.
- **Acceptance:** identical outputs; Property 1 has its code; all users `allProperties = true`.
- **Rollback:** previous code runs on the new schema (nullable or unused columns).
- **Completion:** deployed; health shows the new migration; production smoke passes.

### P2 — Property context and server-side data isolation
- **Objective:** every service knows which property it works in, and reads are scoped.
- **Scope:**
  - A `PropertyContext` resolver for each request: cookie or explicit id, validated, defaulting to Property 1.
  - `propertyScope()` where-fragments.
  - Replace every `getBuilding()` call (20 files, G-01) with the resolved context or the parent record's property.
  - Scope every list, get, dashboard and report loader (G-02).
  - Write `AuditEvent.propertyId` on new events.
  - The two-property test fixture.
  - New `db:check` rules (G-18).
- **Areas:** `src/server/services/*.ts` (property, finance, billing, operations, salaries, move-out, reports, admin, documents); `src/server/reports/data.ts`, `catalog.ts`; pages that call `getBuilding()`; `src/server/audit.ts`.
- **DB:** M2a.
- **Depends on:** P1.
- **Risks:** R-01, R-02, R-15, R-27.
- **Tests:** T-ISO-01..05, T-CTX-01..05, T-REG-*.
- **Acceptance:** with one property, identical outputs; in the two-property fixture, zero leakage in every list and report.
- **Rollback:** previous commit (schema compatible).
- **Completion:** scope-lint test enforced in CI; no `getBuilding()` left in write paths.

### P3 — Property access and permissions
- **Objective:** users only reach properties they are granted, enforced on the server.
- **Scope:**
  - `Actor.propertyIds` loaded with the session.
  - `requirePropertyAccess(actor, propertyId)` on every record read and write.
  - Foreign records return "not found".
  - API routes (G-15) and document downloads (G-08) are checked through the owner's property.
  - Users & access admin screen.
  - Property switcher (lists accessible properties; hidden for single-property users).
  - Audit visibility per D15.
- **Areas:** `src/server/auth/actor.ts`, `session.ts`, `permissions.ts` (roles unchanged), `src/app/api/*`, `documents.ts`, `admin.ts`, layout and navigation (`src/app/(app)/layout.tsx`, `nav-links.tsx`).
- **DB:** uses M1c.
- **Depends on:** P2; D7, D15.
- **Risks:** R-14, R-02.
- **Tests:** T-AUTH-01..08, T-API-01..05, T-DOC-01..02, T-UI-01..02.
- **Acceptance:** the access matrix passes; direct API bypass attempts fail.
- **Rollback:** previous commit; all users are `allProperties`, so no lock-out is possible.
- **Completion:** security review of the access checks signed off.

### P4 — Property management and units
- **Objective:** properties can be created and managed; units are organised by optional blocks.
- **Scope:**
  - Properties register.
  - Property page (overview, configuration, lifecycle with pre-checks).
  - Blocks.
  - Units register by property and block.
  - Retirement unchanged.
  - Staff tasks property.
  - Archived and inactive rules (D11, D12).
- **Areas:** `property.ts` (units, registration), units pages (`src/app/(app)/units/*`), settings pages, operations.ts (tasks).
- **DB:** M2b, M3a, M4.
- **Depends on:** P3; D3, D8, D11, D12.
- **Risks:** R-16, R-17, R-12.
- **Tests:** T-UNIT-01..03, T-LIFE-01..05, T-RDY-01, T-OCC-01..03.
- **Acceptance:** a second property can be created **in test only**; unit numbering rules hold.
- **Rollback:** previous commit; the new tables stay unused.
- **Completion:** property creation in production restricted to portfolio admins; no second property created yet.

### P5 — Accounts and agreements
- **Objective:** global accounts with per-property balances; agreements always in their unit's property.
- **Scope:**
  - Account visibility (D5); origin property.
  - Per-property `accountBalance` and `partyBalances` (G-11); account page grouped by property.
  - Agreement pickers scoped; agreement trigger.
  - `/api/accounts/[id]/context` scoped.
- **Areas:** `property.ts` (parties, accounts, agreements), `finance.ts` (balances), accounts and agreements pages, `account-input.ts`.
- **DB:** M2c, M3b.
- **Depends on:** P4; D5.
- **Risks:** R-09, R-03, R-01.
- **Tests:** T-ACC-01..04, T-AGR-01..05.
- **Acceptance:** shared account correct in both properties; Σ per-property balance = today's global balance.
- **Rollback:** previous commit.
- **Completion:** balances reconcile in the fixture and the baseline.

### P6 — Billing isolation
- **Objective:** billing runs per property with every existing rule unchanged.
- **Scope:**
  - `previewBilling` and `issueBilling` take an explicit property; refused in All mode.
  - Property time zone for "today" and month boundaries (G-05, billing paths).
  - Manual invoices take their building from the unit (G-04).
  - Invoice consistency trigger; inactive or archived refusal.
- **Areas:** `billing.ts`, `billing/compute.ts` (**no rule changes**), `finance.ts` (manual invoices), billing and invoices pages, `lib/dates.ts` (time-zone parameter only).
- **DB:** M3c.
- **Depends on:** P5; D2 (if numbering changes).
- **Risks:** R-07, R-08, R-15.
- **Tests:** T-BIL-01..08, T-TZ-01..03, T-AGR-05, T-MO-03.
- **Acceptance:** all existing billing tests unchanged and green; A and B billed in parallel without interference.
- **Rollback:** previous commit.
- **Completion:** billing reviewer sign-off.

### P7 — Payments and financial integrity
- **Objective:** payments belong to a property; allocation never crosses properties.
- **Scope:**
  - `recordPayment` takes the property from context or invoice (G-04).
  - `applyAllocations` same-property check (G-03) plus trigger.
  - Verification and reversal access.
  - Single-admin exception per D18 (G-10).
  - Receipts and ledger scoped; reminders scoped.
- **Areas:** `finance.ts` (payments, allocation, verify, reverse), payments, finance and notices pages, receipt page.
- **DB:** M3d.
- **Depends on:** P6; D6, D18.
- **Risks:** R-05, R-06, R-14.
- **Tests:** T-PAY-01..07, T-DB-03, T-AUTH-08.
- **Acceptance:** cross-property allocation refused by service and trigger; existing payment tests unchanged.
- **Rollback:** previous commit.
- **Completion:** milestone **M-B** (financial integrity).

### P8 — Expenses and head office
- **Objective:** expenses per property; organization-level costs per D10.
- **Scope:**
  - Expenses scoped; links to work orders and staff of the same property.
  - Salaries in the staff member's home property.
  - Head-office expenses per D10 (nullable property or HQ property) with portfolio-only visibility.
- **Areas:** `operations.ts` (expenses), `salaries.ts`, expenses and staff pages.
- **DB:** M3e (and the D10 change).
- **Depends on:** P7; **D10 (blocking)**, D8.
- **Risks:** R-13.
- **Tests:** T-EXP-01..05.
- **Acceptance:** property P&L excludes head office; portfolio includes it once.
- **Rollback:** previous commit; if D10 (a), old code always sets the property, so it stays compatible.
- **Completion:** finance sign-off.

### P9 — Maintenance and move-out
- **Objective:** maintenance and move-out operate inside their property; workflows unchanged.
- **Scope:**
  - Scoped work orders; block location; optional assignee staff and due/target (D9).
  - Move-out scoped (property from agreement); work orders from a move-out in the same property.
  - Document property stamping (M2d).
- **Areas:** `operations.ts` (work orders), `move-out.ts`, maintenance and move-out pages, `documents.ts`.
- **DB:** M2d, M3f.
- **Depends on:** P4, P5; D9.
- **Risks:** R-11, R-12, R-23.
- **Tests:** T-MNT-01..04, T-MO-01..05, T-DOC-*.
- **Acceptance:** existing move-out suites unchanged and green.
- **Rollback:** previous commit.
- **Completion:** operations sign-off.

### P10 — Reporting and portfolio dashboard
- **Objective:** property and portfolio reporting without mixing currencies.
- **Scope:**
  - Report scope parameter (one, several or all accessible).
  - Currency in formatting (G-06).
  - Portfolio dashboard and comparison; readiness board; P&L (cash view).
  - Audit log filter; indexes.
- **Areas:** `reports/catalog.ts`, `reports/data.ts`, `services/reports.ts`, dashboard page, reports pages and download/export routes, `lib/money.ts`, `components` (`<Money>`).
- **DB:** M3g.
- **Depends on:** P7, P8, P9; D4, D15.
- **Risks:** R-03, R-04, R-26, R-25.
- **Tests:** T-REP-01..04, T-CUR-01..04, T-PERF-01..02, T-AUD-01.
- **Acceptance:** portfolio = Σ properties per currency; historical reports equal the baseline.
- **Rollback:** previous commit.
- **Completion:** management review of the portfolio dashboard.

### P11 — Settings hierarchy
- **Objective:** organization, property and agreement settings with the agreed precedence.
- **Scope:**
  - Organization settings page.
  - Property policies (existing due-day policy; new keys such as grace default and D9 targets) with propose → approve.
  - Precedence documented on screen.
  - Currency and code locks.
- **Areas:** `billing.ts` (policies: propose and approve unchanged), `admin.ts`, settings pages.
- **DB:** new `PolicyKey` values (additive enum values, applied in their own migration).
- **Depends on:** P1, P6.
- **Risks:** R-27 (precedence must not alter billing).
- **Tests:** precedence unit tests; T-BIL-07 unchanged.
- **Acceptance:** agreement terms always win; issued invoices unchanged by policy changes.
- **Rollback:** previous commit.
- **Completion:** finance sign-off.

### P12 — Production readiness
- **Objective:** prove the whole system is ready for a second property.
- **Scope:**
  - Full regression.
  - Two-property end-to-end run on staging.
  - Migration rehearsal on a production copy of the complete M-chain.
  - Performance tests; security review (access, API, documents).
  - Rollback drill.
  - R2 live in production (D14).
  - Staff training material; go/no-go meeting.
- **Areas:** tests, scripts, documentation; `DEPLOYMENT.md` update.
- **DB:** none new.
- **Depends on:** P10, P11, D14.
- **Risks:** R-20, R-21, R-22, R-23, R-25.
- **Tests:** all P0 and P1 tests; T-PRD-01..03; T-PERF-*.
- **Acceptance:** test strategy §5 gate met; sign-off by management, finance and the technical lead.
- **Rollback:** not applicable (readiness only).
- **Completion:** milestone **M-C**.

### P13 — Migration completion and second-property onboarding
- **Objective:** verify the final migrated state, then onboard the first additional property safely.
- **Scope:**
  - Final verification (A5 of the migration plan) in production.
  - Onboarding per the migration plan Part B (inactive → configured → dry run → active).
  - 30-day monitoring.
- **Areas:** operations only; no code.
- **DB:** none (data entry through the application).
- **Depends on:** P12; D13; plus D4 if the property uses another currency.
- **Risks:** R-15, R-17, R-23.
- **Tests:** onboarding verification steps; T-PRD-01..02.
- **Acceptance:** the onboarding checklist is complete; Property 1 unaffected.
- **Rollback:** before Active, set the property Inactive or Archived (nothing billed). After Active, corrections follow normal finance rules (credit notes, reversals); nothing is deleted.
- **Completion:** milestone **M-D**.

---

## 3. Modules needing regression after the isolation change (P2)

Every module, with extra depth on:
- billing (T-BIL-07);
- payments and balances (T-PAY, T-ACC-04);
- move-out (T-MO-05);
- reports and exports (T-REP-02..03);
- dashboard (T-ISO-04);
- documents (T-DOC);
- the workflow and smoke suites (T-REG-04..05).

## 4. Work that may proceed in parallel

| While | In parallel |
|---|---|
| P1 | Two-property fixture, scope-lint test, review checklist |
| P5–P7 | P9 (maintenance and move-out), once P5's agreement scoping is merged |
| P6 | P11 policy design |
| P2 onwards | P10 report-scope plumbing (behind single-property identity) |
| Any time | R2 configuration (D14), Neon password confirmation (DEPLOYMENT.md §1a) |
