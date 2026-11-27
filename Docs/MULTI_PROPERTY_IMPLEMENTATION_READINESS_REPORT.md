# BAKAAL — Multi-Property Implementation Readiness Report

**Date:** 2026-11-25 · **Status:** preparation complete; implementation **not started** and **not authorized**
**Baseline:** branch `audit-fixes-2026-10-29`, commit `c36b02c` (also `main`; deployed to production on 2026-11-25)
**Companion documents** (all in `Docs/`):

| Document | Purpose |
|---|---|
| `MULTI_PROPERTY_ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md` | Target design (the "architecture plan", referred to as **AP §n**) |
| `multi-property-prototype.html` and `MULTI_PROPERTY_PROTOTYPE_GUIDE.md` | Interactive UX prototype (fictional data) |
| `MULTI_PROPERTY_IMPLEMENTATION_CHECKLIST.md` | Checklist by phase and module |
| `MULTI_PROPERTY_TEST_STRATEGY.md` | Test strategy and matrix (test IDs **T-…**) |
| `MULTI_PROPERTY_MIGRATION_AND_ONBOARDING_PLAN.md` | Migration steps and second-property onboarding |
| `MULTI_PROPERTY_DECISION_REGISTER.md` | Management decisions **D1–D18** |
| `MULTI_PROPERTY_IMPLEMENTATION_ROADMAP.md` | Phases, milestones, rollout stages |
| `MULTI_PROPERTY_IMPLEMENTATION_READINESS_SUMMARY.md` | Two-page management summary |

### Labels used in every document

| Label | Meaning |
|---|---|
| **Existing** | In the code today (verified by reading the source on 2026-11-25) |
| **Verified** | An architecture-plan statement checked against the code and found correct |
| **Gap** | Something the code does today that must change for multi-property (IDs **G-…**) |
| **Proposed** | Part of the target design, not built |
| **Provisional** | A working assumption for an open decision, not approved |
| **Pending** | A decision management has not taken |
| **Prototype-only** | Shown in the HTML prototype; no equivalent in the application |

---

## 1. Executive summary

- **The data model is already property-aware; the application layer is not.** The table `Building` exists, and nine operational tables already store `buildingId`. Unit numbers are unique per building. Billing already runs and locks per building. However, 20 application files resolve "the building" with `getBuilding()` (the oldest building), and most list, report and dashboard queries read every row. *(Verified)*
- **18 concrete gaps** were found by reading the code (§4). Three matter most for financial safety:
  - **G-03:** payment allocation checks that the invoice belongs to the same account, but not to the same property.
  - **G-04:** manual invoices and payments take their building from `getBuilding()`, not from the unit or agreement.
  - **G-11:** account balances add up every property.
- **27 risks** are registered (§5). Eight are rated Critical. Each has a mitigation and a validation test.
- **The implementation can be done additively and in phases.** Each phase is released with one property and must behave exactly as today. Real data for a second property is entered only after the isolation, access, billing and payment phases have passed their tests and management has signed off.
- **Readiness:**
  - **Ready to begin Phase 0** (baseline), once management approves the plan and the gating decisions D1, D2, D3, D7, D16 and D17.
  - **Not ready** for a second property: that requires Phases 1–12, R2 document storage (D14), and the remaining decisions.

**Recommended next step:** management reviews the summary and the decision register, decides D1, D2, D3, D7, D16 and D17, and authorizes **Phase 0 (baseline and preservation)** only.

---

## 2. Current application baseline (Existing)

| Item | Value (2026-11-25) |
|---|---|
| Code | `c36b02c` on `main` and `audit-fixes-2026-10-29`; Next.js 16.4.6, React 19, Prisma 7.10.1, PostgreSQL 18, Node 24 (`.node-version`) |
| Migrations | 13 (latest `20261123140400_move_out_lifecycle_guards`), applied on dev, test and production |
| Production | Live on Render; Neon production had 2 users, 2 units, 0 agreements and 0 documents at deploy time; document storage still **local** (R2 not configured) |
| Roles | `ADMIN`, `MANAGER`, `FINANCE`, `OPERATIONS`, `AUDITOR` (`src/server/auth/permissions.ts`) |
| Tests | 24 unit test files (138 tests); 38 integration files (355 tests, `bakaal_test`); workflow test (314 browser checks); smoke test; storage-restart test |
| Integrity | `npm run db:check`: 23 SQL rules (`scripts/check-integrity.sql`) |
| Working tree | Only new, uncommitted documentation in `Docs/` (presentation, architecture plan, prototype, and this package) |

**Baseline rule for every phase:** with one property, every page, figure, PDF and Excel export is identical to this baseline, and all of the suites above pass unchanged.

---

## 3. Architecture validation

Each area compares the architecture plan (AP) with the code. Result: ✅ verified · ⚠ verified with a gap · ✳ proposed (nothing to verify yet).

### 3.1 Property architecture

| Point | Code today | Result |
|---|---|---|
| Property record | `model Building { id, name, address, currency='KES', timezone='Africa/Nairobi', totalUnits }` | ✅ AP §19.1: map in code as `Property` via `@@map("Building")`; no rename |
| Property identification | `cuid` id only; no code, type, status, city, manager | ⚠ **G-12** |
| Lifecycle | none (one building, never archived) | ✳ AP §5.2 |
| Property isolation | Writes stamp `getBuilding().id`; reads unscoped | ⚠ **G-01**, **G-02** |
| Relationships | `buildingId` on Unit, Agreement, BuildingPolicy, BillingRun, Invoice, Payment, Expense, StaffMember, WorkOrder | ✅ |

### 3.2 Units

| Point | Code today | Result |
|---|---|---|
| Unit → property | `Unit.buildingId` required | ✅ |
| Numbering | `@@unique([buildingId, unitNumber])` and a case-insensitive pre-check (`requireFreeUnitNumber`) | ✅ per property (D3) |
| Blocks | none | ⚠ **G-13** (AP §4: optional `Block`) |
| Floors | `Unit.floor` free text | ✅ kept as an attribute (AP §4.1) |
| Status, occupancy | Occupancy derived from agreements in force (`occupancyOn`, end date inclusive); `isActive` for retirement | ✅ unchanged |
| Readiness | `Unit.readiness` enum, separate from occupancy | ✅ unchanged |
| Maintenance link | `WorkOrder.unitId` optional, `WorkOrder.buildingId` required | ✅ (consistency trigger proposed) |
| Lifecycle | Retire / return to use, audited | ✅ unchanged |

### 3.3 Accounts

| Point | Code today | Result |
|---|---|---|
| Global accounts | `Party` has no `buildingId`; duplicate check under an organization-wide advisory lock (`bakaal.party.contacts`) | ✅ AP §9.1 option A |
| Account ↔ agreements | `Agreement.partyId` | ✅ |
| Balances | `accountBalance` / `partyBalances` sum every invoice and payment of the party | ⚠ **G-11**: per-property balance needed |
| History | Agreements, invoices and payments of all time | ✅ |
| Origin property | none | ⚠ **G-14** |

### 3.4 Agreements

| Point | Code today | Result |
|---|---|---|
| Agreement → property / unit | `buildingId` and `unitId`; `insertAgreement` refuses a unit of another building ("Choose a unit of this building.") under `FOR SHARE` | ✅ service check exists; DB trigger proposed |
| Lifecycle | ACTIVE / ENDED / CANCELLED; rental ends only via a finalized move-out (service and trigger `Agreement_rental_end_via_move_out`) | ✅ unchanged |
| Overlap | `Agreement_no_overlap` exclusion on (unitId, type, dates) | ✅ property-independent |
| Rent, fee | Check constraints (rent only on RENTAL, fee only on MANAGEMENT) | ✅ |
| Due day, grace | On the agreement; approved `DEFAULT_DUE_DAY` building policy as fallback | ✅ already per building |
| Late fees | `lateFeeTerms` recorded only, never calculated | ✅ unchanged (C10 deferred) |
| Service and shared charges | `AgreementCharge` (never RENT or MANAGEMENT_FEE) | ✅ |
| Deposits | `depositAmount` recorded only, never invoiced | ✅ |
| History | Agreements never deleted; cancelled kept | ✅ |

### 3.5 Billing

| Point | Code today | Result |
|---|---|---|
| Property-specific | `billMonth(tx, actor, buildingId, …)` takes the building; `previewBilling` / `issueBilling` call `getBuilding()` | ⚠ explicit property argument needed (G-01) |
| Eligibility | `computeBillingPreview`: whole months covered only; part month → `PARTIAL_PERIOD` review; never before start or after end; ended agreements listed (`preview.ended`) | ✅ unchanged |
| Duplicate prevention | `BilledCharge @@unique([agreementId, periodStart, sourceType, sourceId])`; server recalculation on confirm | ✅ property-independent |
| Locks | `pg_advisory_xact_lock(hashtext('billing:'+buildingId))` in `billMonth` and manual-invoice issue | ✅ already per property |
| Historical invoices | Protected by `Invoice_protect`; `BillingRun_no_change` | ✅ |
| Month boundaries | `todayISO()` defaults to `BUILDING_TIME_ZONE = "Africa/Nairobi"`; called in 46 files | ⚠ **G-05** |
| Manual invoices | `buildingId` from `getBuilding()` (finance.ts) | ⚠ **G-04** |

### 3.6 Payments

| Point | Code today | Result |
|---|---|---|
| Payment → property | `Payment.buildingId` from `getBuilding()` (finance.ts, `recordPayment`) | ⚠ **G-04** |
| Payment → account | `partyId` required | ✅ |
| Allocation | `applyAllocations`: payment must be VERIFIED; invoice ISSUED and locked; **same party**; amount ≤ unallocated and ≤ invoice balance | ⚠ **G-03**: no same-property check |
| Partial payments | Allowed (several allocations; partial invoice settlement) | ✅ |
| Overpayments | Remain as unallocated money on the payment (no automatic credit) | ✅ |
| Duplicates | `Payment @@unique([method, reference])`, organization-wide | ✅ keep global |
| History | `Payment_no_delete`, `PaymentAllocation_no_delete`; reversal with reason | ✅ |
| Independent verification | Recorder ≠ verifier; single-admin exception counts other verifiers **organization-wide** (`otherHolders`) | ⚠ **G-10** (D18) |

### 3.7 Expenses

| Point | Code today | Result |
|---|---|---|
| Property expenses | `Expense.buildingId` required, from `getBuilding()` | ⚠ G-01 |
| Head-office expenses | Impossible: `buildingId` NOT NULL | ⚠ **G-16** (D10) |
| Categories | Enum of 10, incl. SALARIES (Staff path only) | ✅ |
| Approval | Submit → approve or reject (reason) → paid (date, method, reference); separation of duties; row locks | ✅ unchanged |
| Links | `workOrderId`, `staffMemberId` (no same-building check) | ⚠ trigger proposed |
| Reporting | Report loader reads all expenses (`reports/data.ts`) | ⚠ G-02 |

### 3.8 Maintenance

| Point | Code today | Result |
|---|---|---|
| Relationships | `WorkOrder.buildingId` required; `unitId` optional; `moveOutId` optional | ✅ (consistency trigger proposed) |
| Statuses, priorities | Forward-only; closed is final; row lock (added 2026-11-25) | ✅ unchanged |
| History and reporting | Per unit and per account pages; dashboard counts | ⚠ unscoped (G-02) |
| Overdue | No due date or target | ✳ D9 |

### 3.9 Move-out

| Point | Code today | Result |
|---|---|---|
| Lifecycle | One open per agreement (exclusion); finalize or cancel; read-only after; `MoveOut_guard` | ✅ unchanged |
| Termination | `endAgreementIn(…, { moveOutId })`; billed months block an earlier end unless fully credited (`billedThroughProblem`) | ✅ |
| Final billing | No automatic settlement invoice; billing stops after the end date | ✅ unchanged |
| Readiness / vacancy | Readiness set on finalize; vacancy from the day after the end date (inclusive end) | ✅ |
| Property | Derived through agreement/unit (no column) | ✅ |

### 3.10 Staff and permissions

| Point | Code today | Result |
|---|---|---|
| Roles | Five roles, matrix in code, `requirePermission` / `requirePage` server-side | ✅ unchanged |
| Property access | `Actor` = {id, email, name, role}; no scope | ⚠ **G-07** |
| Service staff | `StaffMember.buildingId`; `StaffTask` has no building | ⚠ **G-17** |
| API routes | `/api/accounts/[id]/context`, `/api/billing-report`, `/api/documents`, `/api/documents/[id]`, report download/export routes check the role only | ⚠ **G-15** |
| Documents | Access by owner type and role (`OWNER_RULES`); no record-level property check | ⚠ **G-08** |

### 3.11 Reports and dashboard

| Point | Code today | Result |
|---|---|---|
| Single source | `runReport` feeds screen, PDF and Excel | ✅ add a scope parameter |
| Property scoping | Loader reads all rows; dashboard reads all | ⚠ G-02 |
| Currency | KES assumed in `formatMoney` (24 files) and `<Money>` (32 files) | ⚠ **G-06** |
| Audit | `AuditEvent` has no property | ⚠ **G-09** |

### 3.12 Settings

| Point | Code today | Result |
|---|---|---|
| Organization | Not a model; building settings page edits the one building | ✳ AP §13 |
| Property | name, address, totalUnits, currency, timezone columns (currency and timezone unused) | ⚠ G-05, G-06 |
| Agreement | Terms on the agreement; authoritative | ✅ |
| Precedence | Due day: agreement → approved building policy → review (already in billing) | ✅ the AP's precedence matches today's rule |

### 3.13 Prototype consistency

The prototype (`multi-property-prototype.html`) matches the architecture plan on hierarchy, switcher behaviour, the create-in-portfolio prompt, the same-property allocation rule, per-currency grouping, settings precedence, "view as" access and lifecycle pre-checks. **Prototype-only** elements that the implementation must not copy literally:

- browser-side access simulation (real access is server-side);
- generated figures;
- the "overdue" target days (D9, provisional);
- the head-office expense view (D10, pending);
- unit numbers like `A-101` in estates (D3 recommendation only).

---

## 4. Gaps found in the code (to be closed by the phases)

| ID | Gap | Where (verified) | Closed in |
|---|---|---|---|
| G-01 | Single-building resolution for every write | `getBuilding()` in 20 non-test files, e.g. finance.ts (manual invoice, payment), operations.ts (expense, staff), salaries.ts, billing.ts (policy), property.ts | P2, then per module |
| G-02 | Unscoped reads (lists, dashboard, report loader) | property.ts list functions, reports.ts `dashboard`, reports/data.ts | P2 (scope helper), P4–P10 |
| G-03 | Allocation lacks a same-property check | finance.ts `applyAllocations` | P7 (service + trigger) |
| G-04 | Manual invoice and payment building not derived from unit/agreement/context | finance.ts `createManualInvoice`, `recordPayment` | P6, P7 |
| G-05 | Fixed time zone | `BUILDING_TIME_ZONE`, `todayISO()` default in 46 files | P1 (property tz available), P6 (billing), P10 (reports) |
| G-06 | Fixed display currency | `formatMoney` default KES (24 files), `<Money>` (32 files) | P1, P10 |
| G-07 | No property scope on the actor | auth/actor.ts, session.ts | P2, P3 |
| G-08 | Document access by role only | documents.ts `canView`, `documentForDownload` | P3 (access), P9 |
| G-09 | Audit events not property-filterable | `AuditEvent` | P1 (column), P2 (written) |
| G-10 | Single-admin verification counts verifiers org-wide | finance.ts `otherHolders` | P7 (D18) |
| G-11 | Account balances across all properties | finance.ts `accountBalance`, property.ts `partyBalances` | P5 |
| G-12 | No property code, type, status or lifecycle | `Building` | P1, P4 |
| G-13 | No blocks | schema | P4 |
| G-14 | No account origin property | `Party` | P5 |
| G-15 | API routes check role only | `src/app/api/*`, report download/export | P3 |
| G-16 | Head-office expenses impossible | `Expense.buildingId` NOT NULL | P8 (D10) |
| G-17 | Tasks have no property | `StaffTask` | P4 |
| G-18 | Integrity checks have no cross-property rules | scripts/check-integrity.sql (23 rules) | P2, then each phase |

---

## 5. Risk register

Severity / probability: **C** critical · **H** high · **M** medium · **L** low. "Before impl." = must be resolved (designed or decided) before coding the affected phase. "Before 2nd" = must be closed before a second property holds real data.

| ID | Risk | Description | Sev | Prob | Business impact | Technical impact | Modules | Mitigation | Validation | Before impl. | Before 2nd |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R-01 | Cross-property data leakage | A query without a property scope shows another property's records | C | H | Privacy breach; wrong decisions | Every list/report | All | `propertyScope()` mandatory; scope-lint test; review checklist | T-ISO-*, T-AUTH-* | Yes | Yes |
| R-02 | Incorrect property filtering | Filter applied in UI but not in service | C | M | Wrong figures | Services, API | All | Enforce in services; UI never trusted | T-API-01..05 | Yes | Yes |
| R-03 | Incorrect financial aggregation | Totals add properties or double count | H | M | Wrong management reports | Reports, dashboard | Reports | Portfolio = Σ property results; reconciliation tests | T-REP-01..04 | No | Yes |
| R-04 | Mixed currencies | KES and USD summed | C | L (until D4) | Misleading totals | Reports, dashboard, formatting | Reports | Group by currency; currency locked per property; no conversion without policy | T-CUR-01..04 | No | Yes (if D4=yes) |
| R-05 | Incorrect payment allocation | Allocation to wrong invoice/party | C | L | Wrong balances | finance.ts | Payments | Existing party + balance checks kept; tests | T-PAY-01..06 | No | Yes |
| R-06 | Cross-property invoice allocation | Payment of A settles invoice of B (G-03) | C | M | Balances wrong in both properties | finance.ts, DB | Payments | Service check + trigger `PaymentAllocation` same property | T-PAY-02, T-DB-03 | Yes | Yes |
| R-07 | Duplicate billing | Same charge billed twice | C | L | Overcharging tenants | billing | Billing | `BilledCharge` unique (unchanged); per-property lock; recalculation | T-BIL-02, T-BIL-03 | No | Yes |
| R-08 | Incorrect billing dates | Month boundary in wrong time zone | H | L (same tz today) | Wrong month billed | dates.ts, billing | Billing | Property tz passed explicitly; boundary tests | T-TZ-01..03 | No | Yes (if tz differs) |
| R-09 | Agreement lifecycle errors | Agreement created on another property's unit | H | L | Wrong occupancy and billing | property.ts, DB | Agreements | Existing service check + new trigger | T-AGR-01..04 | No | Yes |
| R-10 | Occupancy date errors | End date inclusive rule broken by tz change | H | L | Wrong vacancy | occupancy.ts | Units | Keep `occupancyOn`; tests at end date and day after | T-OCC-01..03 | No | Yes |
| R-11 | Move-out errors | Move-out across properties, or rule change | H | L | Agreement ended wrongly | move-out.ts | Move-out | Inherit property from agreement; existing guards untouched | T-MO-01..05 | No | Yes |
| R-12 | Maintenance data isolation | Work order shown to wrong property; unit/WO mismatch | M | M | Confusion; wrong costs | operations.ts | Maintenance | Scope; trigger on unit/block property | T-MNT-01..04 | No | Yes |
| R-13 | Expense allocation | Expense booked to wrong property or head office | H | M | Wrong property P&L | operations.ts | Expenses | Property required (or D10 rule); linked WO/staff same property | T-EXP-01..05 | Yes (D10) | Yes |
| R-14 | Unauthorized staff access | User sees a property not granted | C | M | Breach | auth, all services | All | `requirePropertyAccess`; 404 on foreign records; access matrix tests | T-AUTH-01..08 | Yes | Yes |
| R-15 | Property context errors | Action applied in switcher's property instead of record's | H | M | Records in wrong property | UI, services | All | Property from parent record; context chip; "choose property" prompt | T-CTX-01..05 | No | Yes |
| R-16 | Archived property handling | New records on an archived property | M | L | Data in a closed property | property, billing | Properties | Pre-checks; trigger refusing new agreements/invoices/runs | T-LIFE-03..05 | No | Yes |
| R-17 | Property deactivation | Inactive property billed, or payments refused | M | L | Lost or wrong billing | billing, payments | Properties | Rules per D11; tests | T-LIFE-01..02 | Yes (D11) | Yes |
| R-18 | Time-zone differences | Different tz between properties | M | L | Off-by-one-day dates | dates, reports | All | Property tz everywhere; tests | T-TZ-* | No | If tz differs |
| R-19 | Historical data integrity | Migration or backfill alters history | C | L | Audit and legal exposure | migrations | All | Additive only; checksums; row counts | T-MIG-01..06 | Yes | Yes |
| R-20 | Migration failure | A migration fails in production | H | L | Downtime | Neon | DB | Rehearsal on prod copy; backup branch; one transaction per migration | T-MIG-* | Yes | Yes |
| R-21 | Rollback limitations | Migrations cannot be undone; old code incompatible | H | M | Long outage if forward fix needed | Deploy | All | Additive, old-code-compatible steps; backup branch; forward-fix plan | Rehearsal | Yes | Yes |
| R-22 | Production deployment | Release breaks single-property production | C | L | Operations stop | All | All | Phase releases behave identically with one property; full suites; staged rollout | T-REG-* | Yes | Yes |
| R-23 | Document storage | Local storage loses files; cross-property access | H | H (today) | Lost evidence | storage, documents | Documents | R2 before second property (D14); property-scoped access | Storage tests, T-DOC-* | Yes (D14) | Yes |
| R-24 | Audit trail | Events cannot be filtered or are missing property | M | M | Weak accountability | audit | All | `AuditEvent.propertyId` going forward; history untouched | T-AUD-01..02 | No | Yes |
| R-25 | Performance with many properties | Lists and reports slow | M | M | Slow app | DB | Lists, reports | `(propertyId, …)` indexes; scoped queries; paging plan | T-PERF-01..03 | No | Before ~10 properties |
| R-26 | Portfolio reports | Misleading consolidation or wrong scope | H | M | Wrong decisions | Reports | Reports | Explicit scope; per-currency subtotals; reconciliation | T-REP-* | No | Yes |
| R-27 | Single-property regression | Existing behaviour changes | C | M | Business disruption | All | All | Baseline suites per phase; identical-output checks | T-REG-01..06 | Yes | Yes |

**Critical risks:** R-01, R-02, R-04, R-05, R-06, R-07, R-14, R-19, R-22 and R-27.

---

## 6. Dependency map

```mermaid
flowchart TD
  P0[P0 Baseline & preservation] --> P1[P1 Organization & property foundation]
  P1 --> P2[P2 Property context & server-side isolation]
  P2 --> P3[P3 Property access & permissions]
  P3 --> P4[P4 Property management & units/blocks]
  P4 --> P5[P5 Accounts & agreements]
  P5 --> P6[P6 Billing isolation]
  P6 --> P7[P7 Payments & financial integrity]
  P4 --> P9[P9 Maintenance & move-out]
  P5 --> P9
  P7 --> P8[P8 Expenses & head office]
  P7 --> P10[P10 Reporting & portfolio dashboard]
  P8 --> P10
  P9 --> P10
  P1 --> P11[P11 Settings hierarchy]
  P6 --> P11
  P10 --> P12[P12 Production readiness]
  P11 --> P12
  D14[[R2 storage configured — D14]] --> P12
  P12 --> P13[P13 Migration completion & second-property onboarding]
  classDef crit fill:#fde2e2,stroke:#b91c1c;
  class P2,P3,P6,P7,P12 crit;
```

| Module | Depends on | Why |
|---|---|---|
| Foundation (P1) | Baseline (P0) | Needs the reference outputs to prove "no change" |
| Property context and data access (P2) | P1 | Context resolves a Property record |
| Authorization (P3) | P2 | Access is checked where the context is resolved |
| Property switching (UI, P2–P3) | P2, P3 | The switcher lists only accessible properties |
| Units and blocks (P4) | P3 | Unit lists and writes need scope and access |
| Accounts and agreements (P5) | P4 | Agreements reference units; balances per property |
| Billing (P6) | P5 | Bills from property-scoped agreements |
| Payments (P7) | P6 | Allocation against property invoices |
| Expenses (P8) | P7 (finance patterns), D10 | Head office needs the decision |
| Maintenance and move-out (P9) | P4, P5 | Units, agreements; move-out ends agreements |
| Reports and dashboard (P10) | P7, P8, P9 | Reports read every module |
| Settings (P11) | P1, P6 | Policies feed billing |
| Migration | Each phase's additive steps | M1–M4 split across P1–P10 (see the migration plan) |
| Testing | Every phase | The two-property fixture is created in P2 |
| Production rollout (P12–P13) | All, plus D14 (R2) | Second property only after sign-off |

- **Critical path:** P0 → P1 → P2 → P3 → P4 → P5 → P6 → P7 → P10 → P12 → P13.
- **Parallel work:**
  - P9 can start after P5, in parallel with P6–P7.
  - P11 policy work can follow P6.
  - Report scoping in P10 can be prepared after P2.
  - Test fixtures and the scope-lint test can be built during P1.
- **Must not be implemented before the safeguards (P2–P3) are complete:** property creation in the UI (P4), any second-property data, the portfolio dashboard showing more than one property, and property-scoped document access.
- **Regression testing after the isolation changes (P2)** is needed in all modules, with emphasis on billing, payments, balances, move-out, reports, dashboard and documents.

---

## 7. Implementation phases (summary)

Full detail: `MULTI_PROPERTY_IMPLEMENTATION_ROADMAP.md`; tasks: the checklist.

| Phase | Name | Main output | DB change |
|---|---|---|---|
| P0 | Baseline & preservation | Recorded outputs (reports, PDFs, balances), suites green, backup | none |
| P1 | Organization & property foundation | `Property` mapping, property attributes, Organization, nullable new columns | M1 (additive) |
| P2 | Property context & server-side isolation | `PropertyContext`, `propertyScope()`, `getBuilding()` replaced (still Property 1), audit propertyId written, two-property test fixture | M2 part (AuditEvent.propertyId) |
| P3 | Property access & permissions | `UserPropertyAccess`, `User.allProperties`, `requirePropertyAccess`, API route checks, document access via owner property, switcher | M1 tables used |
| P4 | Property management & units | Property register and lifecycle, blocks, unit scope, StaffTask property | M2 (blockId, StaffTask.propertyId), unit/block trigger |
| P5 | Accounts & agreements | Origin property, account visibility, per-property balances, agreement trigger | M2 (originPropertyId), trigger |
| P6 | Billing isolation | Explicit property in preview/issue; property tz; manual invoice building from unit | invoice consistency trigger |
| P7 | Payments & financial integrity | Payment property from context or invoice; same-property allocation (service + trigger); verifier rule (D18) | allocation trigger |
| P8 | Expenses & head office | Property expenses scoped; links same property; head office per D10 | per D10 (nullable or HQ property) |
| P9 | Maintenance & move-out | Scoped queues, block location, optional assignee/due (D9); move-out scoped | optional WO columns, WO trigger |
| P10 | Reporting & portfolio dashboard | Report scope, currency grouping, portfolio dashboard and comparison | indexes |
| P11 | Settings hierarchy | Organization settings, property policies (grace default), precedence UI | policy keys |
| P12 | Production readiness | Full regression, rehearsal on prod copy, performance, security review, sign-off | — |
| P13 | Migration completion & second-property onboarding | Final consistency verification; second property created inactive → configured → active | none new |

**Sequence adjustments relative to the brief and the architecture plan, and why:**

1. **Access (P3) comes before property management (P4).** Property creation and multi-property lists must never exist without server-side access. This matches AP §22's recommendation (its Phase 8 moved early).
2. **Production readiness (P12) comes before second-property onboarding (P13), reversing the brief's 12 and 13.** Real second-property data must not be entered before the full readiness sign-off.
3. **"Migration" is not one phase.** The additive schema steps M1–M4 ship inside P1–P10, each released with one property and verified. P13 only verifies the final state and onboards the property.
4. **Settings (P11) after billing.** Property currency and time zone are foundation fields (P1) used from P6; P11 adds the organization model, the policy hierarchy and the settings screens, which no earlier phase needs.

---

## 8. Testing strategy (summary)

Full matrix: `MULTI_PROPERTY_TEST_STRATEGY.md`.

- The existing suites stay green in every phase (regression gate).
- A two-property fixture (A in KES, Africa/Nairobi; B in KES; C in USD for currency tests; a shared account) is used by new integration tests in every module.
- Property isolation: every list, get, report, dashboard and API function is tested as a user with A only, with all properties, and with none.
- Database guards: a direct SQL insert of each forbidden cross-property link must fail.
- Migration rehearsal on a restored copy of a production dump, with row counts and financial checksums compared.
- Browser workflow test extended with switcher, context, prompts and phone layout.

---

## 9. Migration strategy (summary)

Full plan: `MULTI_PROPERTY_MIGRATION_AND_ONBOARDING_PLAN.md`.

- The existing `Building` row becomes **Property 1** with the same id. No `buildingId` value changes.
- All steps are additive: new tables, nullable columns, back-fills, then triggers and indexes.
- Every existing user gets `allProperties = true`, so behaviour is unchanged.
- History is untouched: audit events keep `propertyId = null`; invoices, payments, credit notes and billing runs are never rewritten.
- Each step requires a Neon backup branch, a rehearsal on a production copy, `db:check` before and after, and row-count and checksum comparisons.

---

## 10. Management decisions (summary)

Full register: `MULTI_PROPERTY_DECISION_REGISTER.md`. **All D1–D18 are Pending.**

- **Gating Phase 0–1:** D1 (Property 1 code and type), D2 (numbering), D3 (unit uniqueness), D7 (role model), D16 (property code rules), D17 (release approach).
- **Gating later phases:** D5 (P5), D6 and D18 (P7), D10 (P8), D9 (P9), D4 and D15 (P10), D11 and D12 (P4).
- **Gating the second property:** D13 (which property and when), D14 (R2 storage).

---

## 11. Readiness assessment

| Area | Status | Notes |
|---|---|---|
| Architecture design | **Ready** | AP validated against code; 18 gaps identified with owning phases |
| UX design | **Ready** | Prototype covers all modules; prototype-only items listed |
| Data model | **Ready (design)** | Additive; existing `buildingId` columns reduce migration risk |
| Security model | **Ready (design)** | Server-side access defined; API routes listed (G-15) |
| Test strategy | **Ready** | Matrix with 114 test scenarios; regression gate defined |
| Migration plan | **Ready (design)** | Requires rehearsal in P12 |
| Decisions | **Not ready** | 18 pending; 6 gate the start |
| Infrastructure | **Not ready** | R2 not configured (blocks documents for a second property) |
| Implementation | **Not started** | By instruction |

**Overall:** *ready to start Phase 0 after approval; not ready for a second property.*

---

## 12. Recommended next step

1. Management reads `MULTI_PROPERTY_IMPLEMENTATION_READINESS_SUMMARY.md` and the decision register.
2. Decide **D1, D2, D3, D7, D16, D17**; record them in `Docs/DECISIONS.md`.
3. Authorize **Phase 0 only** (baseline capture: no application change).
4. In parallel, the owner configures **R2** (`Docs/DEPLOYMENT.md` §1b) and confirms the Neon password rotation. Both are already open release items.

---

## 13. Verification of this preparation

- **Sources read:** the architecture plan, the prototype and its guide, the business presentation (Markdown; the PDF is rendered from the same HTML), `DEPLOYMENT.md`, `DECISIONS.md`, `prisma/schema.prisma`, all 13 migrations, and the services for property, billing, finance, operations, salaries, move-out, documents, reports and admin, plus the auth and permission code and the API routes.
- **No application file, schema, migration, database, environment file, Git state or process was changed.** The only actions were reading files and running read-only `grep`/`sed` commands. Only the seven documents of this package were created.
- **Limitations:**
  - Production was not inspected for this task. The production figures are from the 2026-11-25 deployment.
  - Performance figures for many properties are estimates until P12 load tests are run.
