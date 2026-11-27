# BAKAAL Multi-Property — Phase 0: System Baseline

**Date:** 2026-11-25 · **Phase:** P0 (Baseline and preservation) · **Baseline commit:** `c36b02c` (`main` = `audit-fixes-2026-10-29`; deployed to production 2026-11-25)

Evidence labels used throughout:

| Label | Meaning |
|---|---|
| **[Run]** | Executed during Phase 0 and the result observed |
| **[Source]** | Read in the source code or schema during Phase 0 |
| **[Prior run]** | Executed earlier on 2026-11-25 on identical application code (not re-run in Phase 0; see the regression baseline) |
| **[Assumption]** | Believed true but not proven in Phase 0 |
| **[Unverified]** | Not checked |

---

## 1. Environment snapshot [Run]

| Item | Value |
|---|---|
| Git | HEAD `c36b02c`; nothing staged; working tree has only untracked documentation in `Docs/` (14 entries before this phase's 4 documents) |
| Runtime | Node v24.16.0 (`.node-version` = 24) |
| Stack | Next.js 16.4.6 (App Router, server actions), React 19.3, Prisma 7.10.1 with `@prisma/adapter-pg`, PostgreSQL 18 (local, port 5432) |
| Dev server | Running on port 3001 (PID 6098), untouched; `/api/health` → `{"status":"ok","database":"ok","storage":"ok","storageKind":"local","latestMigration":"20261123140400_move_out_lifecycle_guards"}` |
| Databases (local) | `bakaal_dev` and `bakaal_test`: 13 migrations each, "Database schema is up to date" (`prisma migrate status`, read-only) |
| Production | Not accessed in Phase 0. At the 2026-11-25 deploy it had 13 migrations, 2 users, 2 units, 0 agreements and 0 documents, with storage `local` |

## 2. Architecture [Source]

```
Browser ── Next.js pages (src/app/(app)/…, server components)
        └─ Server actions (src/app/(app)/*/actions.ts) ─┐
        └─ Route handlers (src/app/api/*, reports/*) ───┤
                                                        ▼
            Services (src/server/services/*.ts, src/server/reports/*)
              requirePermission(actor, …) · BusinessError · db.$transaction
                                                        ▼
            Prisma client (src/server/db.ts, pg adapter) ─► PostgreSQL
              + hand-written guards: triggers, exclusion and check constraints
```

- **Auth:** staff-only sessions (`User`, `Session`). The `src/proxy.ts` proxy sends signed-out page requests to `/login` and sets a nonce CSP. `requireActor` / `requirePage` resolve the actor; `requirePermission` enforces the role matrix in `src/server/auth/permissions.ts`.
- **Audit:** `audit(tx, actor, …)` writes `AuditEvent` inside the same transaction. The table is append-only (triggers block update, delete and truncate).
- **Storage:** `src/server/storage.ts`: local disk or S3/R2. Files are private and served through `/api/documents/[id]`.
- **Building resolution:** `getBuilding()` in `src/server/services/common.ts` returns the oldest `Building`. It is used in 20 non-test files.

## 3. Database schema [Source]

- **Property records:** `Building`, `Unit`, `UnitType`.
- **People:** `Party` (accounts), `User`, `Session`, `StaffMember`, `StaffTask`.
- **Contracts:** `Agreement`, `AgreementCharge`, `BuildingPolicy`.
- **Billing:** `BillingRun`, `Invoice`, `InvoiceLine`, `BilledCharge`, `CreditNote`.
- **Money in:** `Payment`, `PaymentAllocation`.
- **Money out:** `Expense` (salaries included).
- **Operations:** `WorkOrder`, `MoveOut`, `MeterReading`.
- **Other:** `Document`, `AuditEvent`, `DocumentSequence`.

`buildingId` (required) on Unit, Agreement, BuildingPolicy, BillingRun, Invoice, Payment, Expense, StaffMember and WorkOrder.

**Uniques:**
- `Unit(buildingId, unitNumber)`;
- `Payment(method, reference)`;
- `BilledCharge(agreementId, periodStart, sourceType, sourceId)`;
- document numbers (`Invoice.number`, `CreditNote.number`, `Expense.number`, `WorkOrder.number`, `Payment.receiptNumber`);
- `User.email`, `UnitType.key`, `Document.storageKey`.

**Database guards (hand-written in migrations):**

| Guard | Purpose |
|---|---|
| `Agreement_no_overlap` (exclusion) | One non-cancelled agreement of each type per unit over overlapping dates |
| Agreement checks | Dates; due day 1–28; grace ≥ 0; rent only on RENTAL (required there); management fee only on MANAGEMENT |
| `Agreement_rental_end_via_move_out` (trigger) | An active rental agreement can be ended only while its move-out is in progress |
| `AgreementCharge` checks | Amount > 0; never RENT or MANAGEMENT_FEE |
| `Invoice_protect`, `CreditNote_no_change`, `BillingRun_no_change`, `Payment_no_delete`, `PaymentAllocation_no_delete` | Financial history protected |
| `AuditEvent_append_only`, `AuditEvent_no_truncate` | Audit history protected |
| `Document_protect` | Attached documents never deleted or moved; file details fixed |
| `Expense_one_salary_per_staff_month` (exclusion) | One salary per staff member per month (unless rejected) |
| `MoveOut_one_open_per_agreement` (exclusion), `MoveOut_guard`, `MoveOut_completed_check`, `MoveOut_cancelled_check` | Move-out lifecycle |
| `MeterReading_append_only`, reading ≥ 0, meter type check | Readings are history |
| `UnitType` name and key checks | Case- and space-insensitive unique types |
| Amount checks | Amounts > 0 on invoices lines, credits, payments, allocations, expenses; totals ≥ 0 |

## 4. Migration status [Run]

13 migrations, all applied on `bakaal_dev` and `bakaal_test` (read-only status check):

| Migration |
|---|
| 20261021064316_init |
| 20261021190000_building_capacity |
| 20261022090000_documents |
| 20261022130000_salary_payments |
| 20261022150000_expense_protection |
| 20261023120000_agreement_deposit |
| 20261023200000_remove_is_demo |
| 20261029120000_billed_charges |
| 20261120095119_unit_types |
| 20261120152751_move_out |
| 20261120152755_move_out_safeguards |
| 20261123140359_move_out_cancel |
| 20261123140400_move_out_lifecycle_guards |

The migration files' checksums matched those recorded in dev and test on 2026-11-25 **[Prior run]**.

## 5. Module baselines [Source unless marked]

| # | Area | Current behaviour |
|---|---|---|
| 4 | **Units and lifecycle** | Register a unit alone or with an account (one transaction). The number is unique per building, case-insensitive. Floor and type are attributes; types are built-in plus staff-added. Status (Rented, Purchased owner, Purchased managed, Vacant) is derived from agreements. Retire with a reason (blocked if an agreement is in force or later) and return to use; both audited |
| 5 | **Accounts and balances** | One account per person or company, with an organization-wide duplicate check. Types: tenant, owner, managed owner (derived from agreements). Archive (never deleted if used). Permanent delete only for never-used accounts (admin). Balance = issued invoices − credit notes − verified payments; also shown as invoice balances and unallocated payments |
| 6 | **Agreements and lifecycle** | RENTAL (rent required, deposit recorded only), OWNERSHIP (evidence required, never rent), MANAGEMENT (fee optional, flagged if missing). Recurring charges with effective dates. Statuses Active / Ended / Cancelled, shown as "Scheduled to end" when an end date is set. A rental ends only by finalizing a move-out. Cancel only for agreements entered in error. Terms are not editable after saving. Ending filters: today, 7 days, 30 days, ended in the last 30 |
| 7 | **Billing** | Monthly *What to bill → Preview → Confirm*. Whole months covered only; a part month becomes `PARTIAL_PERIOD` (held for review). Never billed before the start or after the end. Ended agreements are listed and not billed. The server recalculates on confirm under the per-building advisory lock. `BilledCharge` makes double billing impossible. Due day: agreement, else the approved building policy, else held for review |
| 8 | **Invoices** | Monthly (from runs) and manual (draft → issued by an authorised person; the admin exception is audited). Manual rent needs a billing month that the agreement covers. Credit notes need a reason, apply to issued invoices, and are ≤ outstanding. Issued invoices are protected |
| 9 | **Payments and allocation** | M-Pesa, bank or cash, with a reference unique per method organization-wide. Recorded PENDING; verified by another person (single-admin exception audited). Allocation: verified payment only; issued invoice locked; same account; ≤ unallocated; ≤ invoice balance. Partial allocations allowed; overpayment stays unallocated. Reversal of a verified payment needs a reason. Receipts for verified payments |
| 10 | **Expenses** | Ten categories (salaries only through Staff → Salary payments). Draft → submitted → approved or rejected (reason) → paid (date, method, reference). Approver ≠ submitter, except roles that may also submit (audited as own). Draft delete only without documents. Linked to a work order or staff member. Never bills a tenant |
| 11 | **Maintenance** | Work orders with a number, a unit or common-area location, priority and reported-via. Forward-only statuses Open → Assigned → In progress → Completed, or Cancelled; closed is final; row-locked updates. A quote is decided once by `workorders.approve_quote`; a revised quote asks again. Completion needs an outcome and a cost treatment. Cost recorded as a linked expense. Never changes occupancy, billing or readiness |
| 12 | **Move-out** | Started from an active rental agreement; one open per agreement. Single form: notice and reason, inspection checklist, damage (recorded only), meter readings (append-only, no utility charge), keys and handover, readiness. Finalize ends the agreement on the actual date (billed months block an earlier date unless fully credited). Cancel with a reason. Finalized or cancelled records are read-only. Work orders can be opened from it (refused once finalized or cancelled) |
| 13 | **Occupancy** | `occupancyOn`: an agreement is in force when start ≤ date ≤ end (end inclusive) and not cancelled; vacant from the day after the end. Uses the building time zone (`Africa/Nairobi`) through `todayISO()` |
| 14 | **Readiness** | `Unit.readiness` (Ready, Inspection pending, Maintenance required, Cleaning required, or null). Independent of occupancy and billing. Set on move-out finalize or on the unit. A readiness notice is shown when an agreement is created for a unit that is not ready |
| 15 | **Staff, roles, permissions** | Five roles: ADMIN (all permissions), MANAGER, FINANCE, OPERATIONS, AUDITOR (read-only plus audit). 41 permissions. Server-side `requirePermission`/`requirePage`. Lockout after 5 failed sign-ins for 15 minutes. Service staff are records with salaries restricted to `salary.view` / `salary.manage`. Tasks are assigned to current staff only |
| 16 | **Reporting** | 12 catalogue reports (Tenant, Property, Collections, Arrears, Balances Owed Check, Rent Roll, Occupancy, Vacant, Property Grouping, Month on Month, Year on Year, Expenses) plus Amounts Owed Ledger, Salary Payments and Documents. One `runReport` feeds screen, PDF and Excel; calculated from source records on every request; exports audited |
| 17 | **Documents** | PDF, JPG or PNG (checked by content), ≤ 10 MB by default. Staged uploads are attached in the record's transaction. Access by owner type and role (`OWNER_RULES`). Removal is kept for the audit trail; attached files are never deleted. Storage is local or S3/R2; production is **local** today |
| 18 | **APIs** | `/api/health` (public); `/api/documents` POST (same-origin plus session); `/api/documents/[id]` GET/DELETE; `/api/accounts/[id]/context`; `/api/billing-report`; `/reports/download`; `/reports/export/[report]`. All require a session and delegate permissions to the services |
| 19 | **Dashboard** | Period filter. Building summary, unpaid balance (brought forward, this month, total, unallocated), monthly payments and collection rate, occupancy, arrears ageing and most past due, needs attention (overdue accounts, payments to verify, expenses to approve, work orders, agreements ending ≤ 30 days, overdue tasks, billing held, draft invoices, unallocated), monthly expenses, quick actions |
| 20 | **Single-property workflows** | Every workflow above assumes the one building returned by `getBuilding()`; lists and reports read every row |

### 5.1 API behaviour observed on the dev server, signed out [Run]

| Request | Result |
|---|---|
| `GET /api/health` | 200, status ok |
| `GET /api/documents/x` | 401 |
| `GET /api/accounts/x/context`, `/api/billing-report`, `/reports/download?…`, `/reports/export/arrears`, `/units`, unknown page | 307 → `/login` |
| `POST /api/documents` (no origin, signed out) | 403 |

## 6. Data snapshot (local databases, read-only) [Run]

| Table | bakaal_dev | bakaal_test |
|---|---|---|
| Building | 1 | 1 |
| Unit | 4 | 12 |
| Party | 3 | 10 |
| Agreement | 4 | 11 |
| Invoice | 5 | 59 |
| Payment / Allocation | 1 / 1 | 53 / 52 |
| CreditNote | 0 | 0 |
| Expense | 2 | 18 |
| WorkOrder / MoveOut / MeterReading | 1 / 1 / 0 | 5 / 2 / 3 |
| StaffMember | 3 | 3 |
| Document | 1 | 0 |
| AuditEvent | 228 | 230,538 |
| User | 2 | 9 |

`bakaal_test` currently holds the fictional presentation sample data ("Bakaal Residences (sample)"), the workflow users and the 5 `@manual.test` users. It is reset by the integration, workflow and smoke suites.

## 7. Multi-property-relevant facts (input for Phase 1+)

All are confirmed in the source:
- **G-01:** 20 files use `getBuilding()`.
- **G-03:** allocation lacks a same-building check.
- **G-04:** manual invoices and payments take their building from `getBuilding()`.
- **G-05:** 46 files call `todayISO()` with the fixed time zone.
- **G-06:** 24 files use `formatMoney` and 32 use `<Money>`, defaulting to KES.
- **G-08:** document access is by role.
- **G-10:** the single-admin exception counts verifiers organization-wide.

See `MULTI_PROPERTY_IMPLEMENTATION_READINESS_REPORT.md` §4.
