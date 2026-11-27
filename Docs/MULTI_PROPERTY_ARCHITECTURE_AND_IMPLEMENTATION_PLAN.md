# BAKAAL — Multi-Property Architecture and Implementation Plan

**Status:** design proposal for review (2026-11-25). Nothing in this document is implemented.
**Scope:** architecture, data design, UX design, migration strategy and phased roadmap for moving BAKAAL from one building to a portfolio of properties.
**Basis:** an inspection of the current code and schema (branch `audit-fixes-2026-10-29`, commit `c36b02c`, the release now live) and of the approved decisions in `Docs/DECISIONS.md` (A1 and C1: *"Release 1 covers one building; the architecture should allow future expansion"*).

> **Reading guide.** Sections 1–2 say what exists. Sections 3–17 are the target design. Sections 18–20 are the data design and migration. Sections 21–25 are the roadmap, risks, tests and acceptance criteria. Section 26 lists the **decisions the owner must take** before implementation starts.

---

## 1. Executive summary

BAKAAL today manages one building end to end: units, accounts (tenants and owners), rental, ownership and management agreements, monthly billing with preview, confirmation and duplicate protection, payments with independent verification, expenses with approval, maintenance, move-outs, readiness, staff, reports, documents and an audit log that cannot be edited.

**The most important finding is that the data model is already property-aware.** A `Building` table exists, and nine operational tables already store a `buildingId`: units, agreements, invoices, payments, expenses, work orders, staff, billing policies and billing runs. Unit numbers are already unique per building, and billing already runs per building under a per-building lock. What is single-building is mostly the **application layer**. A helper, `getBuilding()`, always returns the oldest building; it is used in 20 files (pages and services). Most list, report and dashboard queries do not filter by building.

Recommended approach, in one paragraph:

> Treat the existing `Building` record as the **Property** (renamed in code with a Prisma `@@map`, so no table is renamed and no data moves), add the property attributes and lifecycle, add an optional **Block** level for properties with several buildings (floors stay a unit attribute), keep **accounts global** (one record per person or company, linked to properties through their agreements), give users **property access grants** on top of today's five roles, and introduce a **property context** (switcher: one property or "All properties") that every service enforces on the server. Billing, payments, move-out and all financial safeguards stay as they are; they gain an explicit property argument instead of "the first building". Currency is per property and is never silently mixed: portfolio totals are grouped by currency until a conversion policy is approved.

The migration is **additive and low-risk** because existing rows already point at the one building. That building becomes Property 1, and every existing user keeps access to all properties, so behaviour is unchanged on day one.

Suggested delivery: **11 phases (0–10)**, with the first visible value (a property register, the switcher and a portfolio dashboard over one property) after Phases 0–2, and a second property safe to add after Phase 5.

---

## 2. Existing architecture assessment

### 2.1 Stack and structure

| Layer | Today |
|---|---|
| App | Next.js 16 App Router, server components and server actions (`src/app/(app)/…`), React 19 |
| Services | `src/server/services/*.ts`: property, billing, finance, operations, move-out, salaries, reports, admin, documents, common |
| Data | PostgreSQL 18 through Prisma 7 (pg adapter); 13 migrations; hand-written guards (triggers, exclusion and check constraints) |
| Auth | Staff-only sessions (`User`, `Session`); five roles (`ADMIN`, `MANAGER`, `FINANCE`, `OPERATIONS`, `AUDITOR`); permission matrix in `src/server/auth/permissions.ts`; `requirePermission()` / `requirePage()` on the server |
| Audit | `AuditEvent`, append-only by trigger (no update, delete or truncate) |
| Storage | Documents on local disk or in an S3-compatible bucket (R2 planned; not yet configured in production) |
| Tests | 24 unit files, 38 integration files (355 tests, `bakaal_test`), a browser workflow suite (314 checks), a smoke test, a storage-restart test, `db:check` (23 integrity rules) |

### 2.2 Data model: who already knows about the building

```
Building (id, name, address, currency='KES', timezone='Africa/Nairobi', totalUnits)
 ├─ Unit            buildingId ✔  @@unique([buildingId, unitNumber]) ✔  floor (text), unitType (text), isActive, readiness
 ├─ Agreement       buildingId ✔  (also unitId → Unit.buildingId; must agree; checked in insertAgreement)
 ├─ BuildingPolicy  buildingId ✔  (approved DEFAULT_DUE_DAY policy)
 ├─ BillingRun      buildingId ✔
 ├─ Invoice         buildingId ✔
 ├─ Payment         buildingId ✔
 ├─ Expense         buildingId ✔
 ├─ StaffMember     buildingId ✔
 └─ WorkOrder       buildingId ✔

No building column (property derived through a parent):
   AgreementCharge → Agreement      InvoiceLine, BilledCharge, CreditNote → Invoice
   PaymentAllocation → Payment + Invoice                MoveOut → Agreement / Unit
   MeterReading → Unit              StaffTask → StaffMember (or none)

Global by nature:
   Party (accounts)  User  Session  AuditEvent  DocumentSequence  UnitType  Document (polymorphic owner)
```

### 2.3 Business rules and safeguards the design must preserve

| Area | Rule (current) | Enforced by |
|---|---|---|
| Agreements | One agreement of each type per unit at a time (non-cancelled, overlapping dates) | `Agreement_no_overlap` exclusion constraint (unit-based, so it works across properties unchanged) |
| Agreements | Rental agreements end **only** by finalising a move-out | Service + trigger `Agreement_rental_end_via_move_out` |
| Agreements | Rent only on RENTAL; management fee only on MANAGEMENT; charges never RENT or MANAGEMENT_FEE | Check constraints |
| Agreements | Insert takes `FOR SHARE` on the unit (race-proof against retirement) | `insertAgreement` |
| Billing | Preview, then confirm; the server recalculates on confirm; nothing billed twice | `billMonth` under `pg_advisory_xact_lock('billing:'+buildingId)`; `BilledCharge @@unique([agreementId, periodStart, sourceType, sourceId])` |
| Billing | Whole months only; part months held for review; never before start or after end; ended agreements listed, not billed | `computeBillingPreview` |
| Billing | Billed months block an earlier end date unless fully credited | `billedThroughProblem` |
| Payments | Recorded PENDING; balance changes only when VERIFIED; recorder ≠ verifier (audited single-admin exception) | Service + `Payment_no_delete` trigger |
| Payments | Each (method, reference) once in the whole system | `Payment @@unique([method, reference])` |
| Finance | Invoices, credit notes, billing runs and allocations protected from change or delete | Triggers |
| Expenses | Approval ≠ payment; separation of duties; one salary per staff member per month | Service + `Expense_one_salary_per_staff_month` exclusion |
| Maintenance | Forward-only statuses; closed is final; never changes occupancy, billing or readiness | Service (row lock) |
| Move-out | One open per agreement; finalised or cancelled is read-only; meter readings append-only | Exclusion, `MoveOut_guard`, `MeterReading_append_only` |
| Occupancy | Derived from agreements in force on a date, never stored | `occupancyOn()` |
| Readiness | Separate from occupancy; never changes billing | `Unit.readiness` |
| Numbering | `INV/PAY/EXP/WO-YYYY-NNNNNN`, global sequence per year | `nextNumber()` + `DocumentSequence` |
| Audit | Append-only, including for admins | Triggers |

### 2.4 Single-building assumptions in the application layer (the real work)

1. **`getBuilding()` / `findBuilding()`** return the oldest building. They are used in 20 non-test files: the dashboard, settings, expenses, notices, units, register, new account, finance, layout, reports and occupancy pages, and the property, billing, finance, operations, move-out, salaries, reports, admin and catalog services. Every create path stamps `buildingId` from it.
2. **Reads are unscoped.** `listUnits`, `listParties`, `listAgreements`, `listInvoices`, `listPayments`, `listExpenses`, `listWorkOrders`, `listMoveOuts`, `listStaff`, the dashboard and the report data loader (`src/server/reports/data.ts`) read **all rows**. With one building this is correct; with two it silently mixes properties.
3. **Account balance is per party, not per property.** `accountBalance` and `partyBalances` sum every invoice and payment of the party.
4. **Payment allocation does not check that the payment and the invoice belong to the same building.**
5. **Time zone and currency are constants** (`BUILDING_TIME_ZONE = "Africa/Nairobi"`, `formatMoney(…, "KES")`), although `Building` already has `currency` and `timezone` columns.
6. **Permissions are role-only.** An `Actor` has a role and no property scope.
7. **Documents** have no property link (polymorphic `ownerType` / `ownerId`).
8. **The audit log** has no property link (filtering by property is impossible).
9. **Navigation and dashboard** say "Building" and assume one.

---

## 3. Multi-property vision

One BAKAAL installation manages **an organization's portfolio**: one or many properties of any type (residential, commercial, mixed-use; single building, multi-block estate, row of shops). Each property is run day to day as today's building is, with the same safeguards. Management additionally gets a **portfolio view**: consolidated and comparative dashboards and reports, never mixing currencies or leaking records across properties a user may not see.

Design principles:

1. **Evolve, do not rebuild.** Every module keeps its workflow; it gains a property dimension.
2. **The property is explicit in every write.** Every write path receives it, and the server checks it against the user's access and against the parent records (unit, agreement, invoice).
3. **Reads are scoped by default.** A query without a property scope is a bug, except for clearly global pages.
4. **Portfolio is a read-only lens.** Operational actions (billing, recording payments, move-outs) always happen inside one property.
5. **The database guards consistency**, as today: cross-property links are refused by constraints and triggers, not only by the UI.
6. **Day-one compatibility.** After migration, with one property, the system behaves exactly as now.

---

## 4. System hierarchy

### 4.1 Recommended hierarchy

```
Organization (one per installation; settings only)
 └─ Property            ← today's Building record (name, code, type, status, currency, timezone, …)
     ├─ Block (optional) ← "Block A", "Tower 2", "Shops row"; zero or more per property
     │    └─ Unit
     └─ Unit (directly, when the property has no blocks)
          · floor: text attribute on the unit (as today), e.g. "Ground", "1st", "Mezzanine"
```

**Why this shape, and not Property → Building → Floor → Unit for everyone:**

- **Floors as a table add little.** A floor has no business rules (no billing, no agreements, no readiness). As a unit attribute it already filters and groups well, and the register already shows it. A `Floor` table would force every property to define floors first and complicate registration. Keep `Unit.floor`. Order floors with an optional `floorOrder` number later if needed.
- **Blocks are optional and flat.** Estates and multi-tower sites need a grouping between property and unit for navigation, reporting and maintenance location. A single optional `blockId` on the unit covers this without forcing a hierarchy on single buildings.
- **"Building" stays the physical word in the UI only where the user names blocks.** The record today's code calls `Building` becomes the **Property** in the UI and in new code.

### 4.2 Configurable structure per property

| Property kind | Blocks | Example unit label |
|---|---|---|
| Single building (today) | none | `A-101` (floor "1st") |
| Estate / multi-tower | Block A, Block B, … | `Block A · A-101` |
| Commercial row / plaza | optional "Shops", "Offices" | `Shops · S-04` |

Unit numbers stay **unique per property** (today's `@@unique([buildingId, unitNumber])`). Uniqueness per block is not proposed: two "101"s in one property cause confusion in payments and statements. If an estate really uses "101" in every block, the unit number becomes `A-101`, `B-101`. This needs a decision (see §26, D3).

---

## 5. Property management architecture

### 5.1 Property record

| Field | Exists today | Notes |
|---|---|---|
| `name` | ✔ | |
| `code` | new | Short, unique, uppercase (e.g. `BKL-01`, `EST-02`); shown in switcher, numbers and reports |
| `type` | new | `RESIDENTIAL` · `COMMERCIAL` · `MIXED_USE` |
| `status` | new | `ACTIVE` · `INACTIVE` · `ARCHIVED` (lifecycle below) |
| `address`, `city`, `country` | address ✔; others new | Country as ISO code (`KE`) |
| `locationNote` / coordinates | new, optional | Free text first; coordinates later if needed |
| `description` | new | |
| `ownershipNote` | new | Who owns the property (BKL, a client, a partnership): descriptive, not an account |
| `managerUserId` | new | The responsible property manager (a `User`) |
| `contactPhone`, `contactEmail` | new | Property office contact |
| `currency` | ✔ (`KES`) | **Locked** once the property has any invoice, payment or expense |
| `timezone` | ✔ (`Africa/Nairobi`) | Used for "today", due dates and month boundaries for that property |
| `totalUnits` | ✔ | Capacity, as today |
| operating settings | via `BuildingPolicy` ✔ | Due-day policy today; more keys later (§13) |
| documents | via `Document` (new owner type `PROPERTY`) | Title deeds, permits, insurance |

### 5.2 Lifecycle

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: created (admin)
    ACTIVE --> INACTIVE: deactivate (reason)
    INACTIVE --> ACTIVE: reactivate
    INACTIVE --> ARCHIVED: archive (reason; checks pass)
    ARCHIVED --> INACTIVE: restore (portfolio admin)
```

| State | Meaning | Allowed |
|---|---|---|
| **Active** | Operating | Everything |
| **Inactive** | Temporarily not operating (e.g. under renovation, management paused) | Read everything; payments can still be recorded, verified and allocated against existing invoices (money still arrives); **no new agreements, no billing runs**; maintenance allowed |
| **Archived** | No longer managed | Read-only everywhere; hidden from the switcher by default ("Show archived"); included in historical and portfolio reports for past periods |

Archive pre-checks (server-side, like today's unit retirement): no agreement in force or starting later, no open move-out, no open work order, no unallocated verified payment, no draft invoice. **Archiving never deletes anything.** Invoices, payments, expenses, documents and audit entries remain, and the property's numbers stay reserved.

Create, edit, activate, deactivate, archive and restore: portfolio administrators only, each audited with a reason (deactivate, archive, restore).

---

## 6. Property switcher design

### 6.1 Behaviour

| Element | Design |
|---|---|
| Location | Top bar, left of the user menu, on every page. On mobile, at the top of the navigation drawer |
| Options | **All properties** (portfolio mode), then each accessible property (code · name · city · status dot), with search |
| Default | The user's last choice. On first sign-in: their only property if they have exactly one; otherwise **All properties** |
| Persistence | Stored per user in a cookie (`bakaal_property = <id> | ALL`), validated on **every request** against the user's access; an invalid or revoked value falls back to the default |
| Deep links | A record page (`/units/[id]`, `/invoices/[id]`, …) shows the **record's own property** in its header. If it differs from the switcher, a notice offers "Switch to {property}". It is never switched silently |
| Search | Type-ahead over code, name and city; keyboard accessible |
| Archived | Hidden unless "Show archived" is ticked |

### 6.2 Which pages respect the selected property

| Page | Property mode | All properties mode |
|---|---|---|
| Dashboard | Today's dashboard for that property | **Portfolio dashboard** (§7) |
| Units, Agreements, Move-outs, Maintenance, Expenses, Invoices, Payments, Billing runs, Notices, Staff & Tasks | Filtered to the property | Combined list with a **Property column and filter**; **create actions ask for a property first** |
| Generate Bills | The property | **Not available**: "Choose a property to bill" |
| Accounts | Accounts with agreements, invoices or payments in the property (plus those created there) | All accessible accounts; account page shows **per-property balances** |
| Reports | Property reports | Portfolio reports, with property breakdown and currency grouping |
| Documents | The property's records | All accessible |
| Settings → Properties, Users, Organization, Audit log | Global (admin) | Global |

### 6.3 Preventing cross-property mistakes (UX layer; the server enforces regardless)

- A coloured **property chip** (code and name) in every page header and on every form. Forms show "Creating in **EST-02 Riverside Estate**".
- Pickers (unit, account, agreement, invoice) only list records of the form's property.
- In All-properties mode, every "New …" button first asks "In which property?".
- Opening an invoice's "Record payment" carries the invoice's property, not the switcher's.

---

## 7. Portfolio dashboard

Shown in **All properties** mode. Each figure is computed per property, then aggregated **per currency** (§11.3). Date filter: This month (default) · Last month · Quarter to date · Year to date · Custom range. "As at today" figures (occupancy, outstanding, readiness) ignore the range and say so, like today's dashboard.

| Block | Figures |
|---|---|
| **Portfolio overview** | Properties (active / inactive), blocks, units in use, occupied, vacant, occupancy %, vacant by readiness (ready · inspection pending · cleaning required · maintenance required · not recorded) |
| **Financial overview** (per currency) | Billed in period, collected (verified, less reversals), collection %, outstanding today (and past due), expenses approved and paid out, **net operating position** = collected − expenses paid (cash view, labelled as such), unallocated payments |
| **Operational overview** | Agreements in force, ending ≤ 30 days, move-outs in progress, work orders open / in progress / urgent / overdue, expenses awaiting approval, payments awaiting verification, draft invoices, billing held for review |
| **Property comparison** | Table and bar charts: occupancy %, billed, collected, collection %, outstanding, expenses, open work orders, vacant-ready units, one row per property; sortable; each row opens that property |
| **Needs attention** | Today's attention list, prefixed by property code |

"Overdue" work orders need a definition; today there is no due date on a work order (§26, D9).

---

## 8. Property-specific workflows (cross-property safety)

The same rule applies everywhere: **the property of a new record is taken from its parent, never from the switcher, and the database refuses a mismatch.**

| Module | Property comes from | Guard (server + database) |
|---|---|---|
| Unit | Chosen property (and optional block of that property) | `Unit.blockId` block must belong to the same property (trigger) |
| Agreement | `unit.propertyId` | Exists in `insertAgreement` today; add trigger `Agreement.propertyId = Unit.propertyId` |
| Billing run | Explicit property | `billMonth(tx, actor, propertyId, …)` already per property and locked per property |
| Invoice (monthly or manual) | `agreement.propertyId` (or unit's) | Trigger: invoice property = unit property = agreement property |
| Credit note | Its invoice | Derived (no column) |
| Payment | The property it is recorded in (from the invoice or account context) | Allocation trigger: `Payment.propertyId = Invoice.propertyId` (**new; today not checked**) |
| Expense | Explicit property | If linked: work order's property and staff member's property must match (trigger) |
| Work order | Unit's property, or the chosen property for common areas | Trigger: if `unitId`, property must match; move-out link must match |
| Move-out | Agreement's property | Derived through agreement/unit (consistency already guaranteed by those) |
| Meter reading | Unit | Derived |
| Staff member / task | Explicit property (staff); task to staff of the same property | Trigger on task: staff property = task property (add `propertyId` to task, or derive) |
| Document | The owner record's property, stamped at attach time | Access check uses owner's property (§14) |
| Reports | Explicit scope (one property, several, or all accessible) | Report loader receives a property list; never reads unscoped |

Concrete answers to the brief's examples:

- *Agreement for a unit in A must not pick a unit in B:* the unit picker lists only A's units; the server re-reads the unit and refuses a mismatch; the database trigger refuses it too.
- *Billing must respect the property:* Generate Bills requires one property; preview and issue filter agreements by property; the lock is per property.
- *Payments linked to the right account and property:* the payment carries the property; allocation to an invoice of another property is refused. An account with balances in two properties records two payments, or (§9.4) staff split one receipt.
- *Maintenance on the right unit and property:* the work order's property is the unit's; common-area work orders carry the chosen property.
- *Move-out in the right property:* started from an agreement; inherits its property.
- *Property reports never include others:* the report scope is a property list checked against access; the default is the switcher's property.

---

## 9. Accounts and agreements architecture

### 9.1 Recommendation: accounts stay global

| Option | Pros | Cons |
|---|---|---|
| **A. Global account (recommended)** | Matches today (`Party` has no building) and the rule "each person or company has only one account". A tenant who moves from Property 1 to Property 2, or an owner of units in three properties, is one record with one history. No duplicate accounts. Zero data migration | Visibility of an account across properties must be rule-based; contact details are shared |
| B. Account per property | Simple isolation | Duplicates the same person; breaks the one-account rule and the duplicate checks; cross-property history and statements need merging |
| C. Global identity + per-property "account profile" | Isolation and single identity | More tables and screens; premature now |

**Recommended: A**, with an option to grow into C if property-specific contact details become necessary.

### 9.2 How an account relates to properties

- **Derived link:** an account "is in" a property if it has an agreement (any status), invoice or payment there. This needs no new table and is always correct.
- **Origin property:** a new nullable `Party.originPropertyId` records where the account was created, so that an account without agreements yet is visible to that property's staff.
- **Visibility rule:** a user sees an account if it is linked to at least one property they can access. **Its financial figures are shown only for properties they can access.** The account page shows a per-property balance table (and a combined total only per currency).
- **Contact details** (phone, e-mail, ID) are part of the global record. If a property manager must not see the contact details of a person who belongs to another property only, this is moot: such a person is not visible to them at all.

### 9.3 Agreements

- Agreements stay attached to a unit, hence to a property (and already store `buildingId`). Nothing about types, terms, overlaps or the move-out rule changes.
- A tenant's agreements across properties form one history on the account page, grouped by property.
- Agreement types and the "one account per person or company" duplicate check remain global.

### 9.4 Balances and statements

- **Balance per (account, property):** issued invoices − credit notes − verified payments, each filtered by property. This is the figure used for arrears, reminders and the property's statement.
- **Combined balance per account:** the sum per currency, shown only to users who can see all the properties involved.
- **Payment allocation stays within one property** (new trigger). A single physical receipt covering two properties is recorded as two payments, or with a future "split receipt" helper (§26, D6). The `(method, reference)` uniqueness stays **global**; this is correct, because an M-Pesa or bank reference is unique in the world.

---

## 10. Billing architecture

### 10.1 What stays exactly as it is

`computeBillingPreview` (pure calculation), the preview → confirm flow, server recalculation on confirm, `BilledCharge` uniqueness, whole-month eligibility, part-month review, ended-agreement listing, `billedThroughProblem`, move-out protections, manual invoice draft → issue by another person, credit notes and the per-billing-run audit.

### 10.2 What changes

| Today | Multi-property |
|---|---|
| `previewBilling(actor, month, scope)` uses `getBuilding()` | `previewBilling(actor, propertyId, month, scope)`; access checked; agreements filtered by property |
| `issueBilling` → `billMonth(tx, actor, building.id, …)` | Same call with the explicit property (signature already takes `buildingId`) |
| Lock `billing:{buildingId}` | Unchanged; already per property. Two properties can bill at the same time |
| Month boundaries and "today" in `Africa/Nairobi` | The property's `timezone` |
| Amounts in KES | The property's `currency` (an invoice never mixes currencies; all its lines come from one agreement in one property) |
| Approved `DEFAULT_DUE_DAY` policy per building | Unchanged (already per building) |

### 10.3 Settings precedence for billing

```
Agreement term (contract)  ▶  Property policy (approved)  ▶  Organization default (approved)  ▶  none (flag / review)
```

| Setting | Organization | Property | Agreement | Rule |
|---|---|---|---|---|
| Currency | default for new properties | **authoritative** (locked after first money record) | inherits property; cannot differ | One currency per property |
| Billing cycle | monthly (only cycle supported) | — | — | Unchanged; other cycles out of scope |
| Rent, management fee, charges | — | — | **authoritative** | Contract terms never overridden |
| Due day | default policy (optional) | approved policy | agreement value wins if set | As today: agreement > approved policy > review |
| Grace days | — | optional default (new key) | agreement wins if set | Display and arrears only |
| Late-fee terms | — | — | recorded only | No calculation (deferred decision C10) |
| Shared-charge rules | — | approved list of standard shared charges (later) | charges added to agreement | A property list never bills by itself; charges are always on the agreement |
| Payment allocation | — | — | recorded only | Allocation is by staff, as today |

**Guarantee:** a property or organization setting is only a *default* where the agreement is silent, exactly like today's due-day policy, and policies need approval before they take effect. Changing a policy never rewrites an issued invoice.

### 10.4 Consolidated billing reporting

Portfolio billing views (billing runs, billed vs collected) list one line per property per month and total per currency. There is no portfolio-wide billing **action**.

---

## 11. Financial reporting architecture

### 11.1 Report scope

Every report gains a **scope**: one property (default: the switcher's), a selection of properties, or all accessible properties. The report loader (`src/server/reports/data.ts`) receives the scope and filters each table by `propertyId`; `runReport` stays the single source for screen, PDF and Excel.

### 11.2 Reports

| Report | Property | Portfolio |
|---|---|---|
| Tenant Statement | per (account, property) | per account across accessible properties (sections per property, totals per currency) |
| Property Statement | as today | — (one property by definition) |
| Collections, Arrears, Balances Owed Check, Rent Roll, Ledger | as today, scoped | with a Property column and subtotals |
| Occupancy, Vacant Units (readiness), Property Grouping | as today | per property, plus blocks |
| Month on Month, Year on Year | as today | per property and consolidated (per currency) |
| Expenses | as today | by property × category |
| **New: Portfolio Comparison** | — | properties side by side: occupancy, billed, collected, collection %, outstanding, expenses, net operating position, open work orders, vacant-ready units |
| **New: Property P&L (cash view)** | collected − expenses paid, by month | per property and consolidated |

### 11.3 Currency

1. **Native first.** Every property report is in the property's currency.
2. **Never sum across currencies silently.** Portfolio figures are grouped by currency ("KES 4.2M · USD 18,400"). The comparison table shows each property in its own currency with a currency column.
3. **Conversion later, as a reporting overlay only** (not implemented now):
   - `ExchangeRate(base, quote, rate, rateDate, source, enteredById, approvedById)`, entered or imported and **approved** like policies.
   - A converted report states the target currency, the method (period-average or closing rate), the source and the rate date on every page.
   - Converted figures are **never stored** on invoices, payments or expenses; transactions remain in native currency forever.
4. **Until there is a second currency, nothing changes:** all KES.

---

## 12. Staff and permission model

### 12.1 Keep roles; add property access

Today's five roles and the permission matrix stay as they are; they answer **what** a user may do. A new **property access** layer answers **where**.

```
User ── role (ADMIN | MANAGER | FINANCE | OPERATIONS | AUDITOR)          ← what
     └─ propertyAccess: ALL  or  [UserPropertyAccess(propertyId)…]        ← where
```

| Brief's role | Mapping |
|---|---|
| Portfolio Administrator | `ADMIN` + ALL properties |
| Property Manager | `MANAGER` + assigned properties |
| Property Staff | `OPERATIONS` + assigned properties |
| Finance Staff | `FINANCE` + assigned or ALL properties |
| Maintenance Staff | `OPERATIONS` (or a later `MAINTENANCE` role with only work orders and tasks) + assigned properties |
| Auditor | `AUDITOR` + assigned or ALL (read-only) |

A **different role per property** (e.g. manager in A, finance in B) is not recommended for the first version. It is possible later by adding `role` to `UserPropertyAccess` (§26, D7).

### 12.2 Enforcement (server-side)

- `Actor` gains `propertyIds: string[] | "ALL"` (loaded with the session).
- New guards next to `requirePermission`:
  - `requirePropertyAccess(actor, propertyId)` for every write and every record read (the record's property, not the switcher's).
  - `propertyScope(actor, selection)` returns the `where` fragment for lists and reports: the intersection of the user's access and the selection.
- Every service function takes or derives the property and calls one of these. **A lint or test rule:** no service may call `findMany` on a property-scoped model without a scope (enforced by tests in §24).
- Global pages (users, organization settings, properties list, audit log) are limited to ADMIN (and AUDITOR read-only), as today.
- Separation-of-duty rules (recorder ≠ verifier, submitter ≠ approver, single-admin exception) stay **global per user** and also hold within each property. The "no other active verifier" check for the single-administrator exception must consider verifiers **with access to that property**.

### 12.3 Service staff records

`StaffMember` (cleaners, guards) already belongs to a building and keeps one **home property**. Shared staff (one guard rotating across sites) is a decision (§26, D8); the simplest model keeps one home property and records the salary there.

---

## 13. Settings hierarchy

| Level | Examples | Who edits | Effect |
|---|---|---|---|
| **Organization** | Organization name and logo; default currency and time zone for new properties; numbering format; password policy; default due-day policy (approved); exchange-rate policy (future) | Portfolio admin | Defaults only |
| **Property** | Name, code, type, status, address, manager, contacts, currency (locked after first money record), time zone, total units, approved due-day policy, optional grace-day default, standard shared-charge list (future), blocks | Portfolio admin; property manager for contacts and description | Defaults for that property |
| **Agreement** | Rent, fees, charges, dates, due day, grace days, deposit, recorded terms | Users with `agreements.manage` in that property | **Contract: authoritative** |

Precedence: **Agreement ▶ Property (approved) ▶ Organization (approved) ▶ none**.

Conflict rules:

- A property or organization value **only fills an empty agreement term at the moment of use** (as the due-day policy does today). It is never copied into the agreement and never changes an issued invoice.
- Policy changes use today's *propose → approve* model, with effective dates.
- Locked settings (currency, code once used in numbers) show why they are locked.

---

## 14. Document management architecture

### 14.1 Ownership

| Owner type | Exists | Property derived from |
|---|---|---|
| PARTY | ✔ | — (account is global; see access rule) |
| AGREEMENT, UNIT, PAYMENT, EXPENSE, WORK_ORDER, STAFF_MEMBER, MOVE_OUT | ✔ | the owner record |
| **PROPERTY**, **BLOCK**, **ORGANIZATION** | new | itself / its property / none |

Add a nullable `Document.propertyId`, stamped at attach time from the owner and back-filled in the migration. This allows fast "documents of this property" lists and simple access checks.

### 14.2 Access

- A document opens only if the user may read its **owner record**: property access for property-scoped owners; for account documents, the account must be visible to them (§9.2); organization documents for admins only.
- Downloads keep going through the app (as today; files are private). The check uses the owner's property, never the switcher.

### 14.3 Storage

Object keys stay opaque random keys (today: `documents/<random>.<ext>`). **Do not put the property in the key**: keys never change, and moving a document between owners or properties must not move objects. R2 configuration, the copy tool and SHA-256 verification are unchanged; R2 is still to be set up (see `Docs/DEPLOYMENT.md`).

---

## 15. Maintenance architecture

- `WorkOrder` already has `buildingId`. Add optional `blockId` (location within an estate), keep `unitId` and `location`.
- Property queue (today's page, scoped) and **portfolio maintenance dashboard**: open, assigned, in progress, urgent and overdue by property; average days open; cost (linked expenses) by property and month; work orders per unit (history on the unit page, as today).
- Assignee: today free text (a staff member or a contractor). For workload comparison, add an optional `assigneeStaffId` (same property) alongside the text, as a non-breaking addition.
- **Overdue** needs a target date: add an optional `dueDate` (or derive from priority, e.g. Urgent 1 day, High 3 days). This is a business decision (§26, D9).
- Unchanged: forward-only statuses, quote decision, completion requirements, linked-expense cost, the move-out link, row lock, and the rule that maintenance never changes occupancy, agreements, billing or readiness.

---

## 16. Occupancy and readiness

Unchanged rules: occupancy is derived from agreements in force; readiness (Ready, Inspection pending, Maintenance required, Cleaning required, or not recorded) is separate and never affects billing; move-out sets readiness on finalisation.

Additions are reporting only:

- **Property vacancy overview:** occupied / vacant, with vacant split by readiness, per property and per block.
- **Portfolio readiness board:** ready-to-rent units (with type and last rent), vacant units needing work (linked open work orders), awaiting inspection, cleaning required, under maintenance.
- The Vacant Units and Occupancy reports gain property and block columns.

---

## 17. Navigation design

### 17.1 Sidebar (evolution of today's seven groups)

```
┌──────────────────────────────┐
│ [BKL] BAKAAL                 │
│ ┌──────────────────────────┐ │
│ │ ● BKL-01 Bakaal Residen… ▾│ │  ← property switcher (also in the top bar on desktop)
│ └──────────────────────────┘ │
│ ▣ Dashboard                  │  ← portfolio or property dashboard by mode
│ ▦ Portfolio            ▾     │  ← shown to users with 2+ properties
│     Overview                 │
│     Properties               │
│     Comparison               │
│ ⌂ Units & Accounts           │  (Units · Blocks · Accounts · Agreements · Move-outs as tabs)
│ $ Financials           ▾     │
│     Billing & Payments       │
│     Expenses                 │
│ 🔧 Maintenance               │
│ 👥 Staff & Tasks             │
│ 📊 Reports             ▾     │
│     All reports · Documents  │
│ 💬 Communication       ▾     │
│ ⚙ Settings             ▾     │
│     Organization · Properties│
│     Users & access · Audit   │
└──────────────────────────────┘
```

- **No duplicated menus per property.** The same menu works in both modes; content follows the context.
- Users with exactly one property never see the Portfolio group, and the switcher shows the property name without a dropdown. **For today's single-property installation the UI looks as it does now**, plus the property name.

### 17.2 Header, breadcrumbs and search

- **Context header:** a property chip `● EST-02 · Riverside Estate` (status colour) or `◎ All properties (4)`.
- **Breadcrumbs** start with the property: `EST-02 › Units & Accounts › A-101`. In portfolio mode: `All properties › Invoices`.
- **Global search** (future): units, accounts, invoices and payments across accessible properties, each result labelled with its property code.
- **Mobile:** the switcher is at the top of the drawer; the context chip is under the page title.

---

## 18. Visual mockups

Low-fidelity wireframes using today's visual language (navy sidebar, white cards, blue primary, status chips). Figures are illustrative only.

### 18.1 Portfolio dashboard (All properties mode)

```
┌ BAKAAL ─────────────── [◎ All properties (4) ▾] ───────────────────── SA Sample Admin ┐
│ Dashboard › Portfolio                                     [This month ▾] 01–25 Nov 2026 │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ ┌ Properties ┐ ┌ Units in use ┐ ┌ Occupied ┐ ┌ Vacant ┐ ┌ Occupancy ┐ ┌ Ready to let ┐     │
│ │ 4 (3 act.) │ │     186      │ │   161    │ │   25   │ │   86.6%   │ │      9       │     │
│ └────────────┘ └──────────────┘ └──────────┘ └────────┘ └───────────┘ └──────────────┘     │
│ Vacant by readiness:  ■ Ready 9  ■ Cleaning 6  ■ Maintenance 5  ■ Inspection 3  □ — 2      │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ FINANCIAL (KES)                                   │ OPERATIONS                            │
│ Billed        KES 8,940,000   Collected 7,820,500 │ Agreements in force ........... 158   │
│ Collection    87.5%  ███████████████████░░░       │ Ending ≤ 30 days .............. 11 ▸  │
│ Outstanding   KES 1,412,000 (past due 1,120,000)  │ Move-outs in progress ......... 4  ▸  │
│ Expenses paid KES 2,310,400   Approved 2,402,000  │ Work orders open/in prog./urg.  23/9/3│
│ Net operating (cash) KES 5,510,100                │ Expenses awaiting approval .... 7  ▸  │
│ USD properties: Billed USD 18,400 · Coll. 16,900  │ Payments to verify ............ 12 ▸  │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ PROPERTY COMPARISON                                       sort: [Outstanding ▾]          │
│ Code    Property            Cur  Units Occ%  Billed     Collected  Coll% Outstanding  WO │
│ BKL-01  Bakaal Residences   KES   12   75%   435,500    206,500    47%   357,000      2 │
│ EST-02  Riverside Estate    KES   96   91%  5,120,000  4,700,000   92%   610,000     11 │
│ PLZ-03  Kilimani Plaza      KES   48   85%  3,384,500  2,914,000   86%   445,000      7 │
│ NBO-04  Westlands Offices   USD   30   83%   18,400     16,900     92%    1,500       3 │
│                                   (no cross-currency total)                              │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

### 18.2 Property switcher

```
                      ┌──────────────────────────────────────────┐
 [● BKL-01 Bakaal ▾]→ │ 🔍 Search properties…                    │
                      ├──────────────────────────────────────────┤
                      │ ◎ All properties                    4    │
                      ├──────────────────────────────────────────┤
                      │ ● BKL-01  Bakaal Residences · Nairobi  ✓ │
                      │ ● EST-02  Riverside Estate · Nairobi     │
                      │ ● PLZ-03  Kilimani Plaza · Nairobi       │
                      │ ◐ NBO-04  Westlands Offices · Nairobi    │ (inactive)
                      ├──────────────────────────────────────────┤
                      │ ☐ Show archived      Manage properties → │
                      └──────────────────────────────────────────┘
```

### 18.3 Properties list (Settings › Properties, or Portfolio › Properties)

```
Properties                                                        [+ Add property]
[All 5] [Active 3] [Inactive 1] [Archived 1]       🔍 Code, name or city     [Type ▾]
┌────────┬─────────────────────┬────────────┬──────────┬───────┬──────┬─────┬──────────┐
│ Code   │ Property            │ Type       │ City     │ Units │ Occ% │ Cur │ Status   │
├────────┼─────────────────────┼────────────┼──────────┼───────┼──────┼─────┼──────────┤
│ BKL-01 │ Bakaal Residences   │ Residential│ Nairobi  │  12   │ 75%  │ KES │ ● Active │
│ EST-02 │ Riverside Estate    │ Residential│ Nairobi  │  96   │ 91%  │ KES │ ● Active │
│ PLZ-03 │ Kilimani Plaza      │ Mixed use  │ Nairobi  │  48   │ 85%  │ KES │ ● Active │
│ NBO-04 │ Westlands Offices   │ Commercial │ Nairobi  │  30   │ 83%  │ USD │ ◐ Inactive│
│ OLD-05 │ Old Town Shops      │ Commercial │ Mombasa  │   8   │  —   │ KES │ ○ Archived│
└────────┴─────────────────────┴────────────┴──────────┴───────┴──────┴─────┴──────────┘
```

### 18.4 Property overview (Property mode dashboard)

```
┌ BAKAAL ─────────────── [● EST-02 Riverside Estate ▾] ─────────────── SA Sample Admin ┐
│ EST-02 › Dashboard                                         [This month ▾]             │
│ ┌ Riverside Estate · Residential · Nairobi · KES · Manager: J. Mwangi ── [Details ▸] ┐│
│ │ 4 blocks · 96 units · 87 occupied · 9 vacant (Ready 3 · Cleaning 4 · Maint. 2)      ││
│ └──────────────────────────────────────────────────────────────────────────────────────┘│
│ (then today's dashboard cards, scoped to EST-02: Unpaid balance · Monthly payments ·   │
│  Occupancy · Arrears overview · Needs attention · Monthly expenses · Quick actions)    │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

### 18.5 Property details

```
EST-02 › Settings › Property                                   [Deactivate] [Archive]
┌ General ───────────────────────────┐ ┌ Operation ─────────────────────────────────┐
│ Name      Riverside Estate         │ │ Currency    KES  🔒 (has financial records) │
│ Code      EST-02  🔒 (in numbers)  │ │ Time zone   Africa/Nairobi                  │
│ Type      Residential ▾            │ │ Total units 96                              │
│ Status    ● Active                 │ │ Due day     5 (approved policy, from 01 Jan)│
│ Address   Riverside Dr, Nairobi    │ │ Grace days  3 (default; agreements win)     │
│ Manager   J. Mwangi ▾              │ └─────────────────────────────────────────────┘
│ Contacts  0700 000 000 · est@…     │ ┌ Documents ─────────────────────────────────┐
│ Ownership BKL Development Ltd      │ │ Title deed.pdf · Insurance 2026.pdf  [+ Add]│
└────────────────────────────────────┘ └─────────────────────────────────────────────┘
```

### 18.6 Block and unit hierarchy

```
EST-02 › Units & Accounts › Blocks                                   [+ Add block]
▾ Block A  (24 units · 22 occupied · 2 vacant)
    Floor   Unit    Type        Status                   Account            Rent
    Ground  A-001   2 Bedroom   ● Rented                 Amina Yusuf        45,000
    Ground  A-002   2 Bedroom   ● Vacant · Ready         —                  —
    1st     A-101   3 Bedroom   ● Rented                 Daniel Otieno      60,000
▸ Block B  (24 units · 23 occupied · 1 vacant)
▸ Block C  (24 units · 21 occupied · 3 vacant)
▸ Shops    (24 units · 21 occupied · 3 vacant)
▸ No block (0)
```

### 18.7 Property financial dashboard

```
EST-02 › Reports › Financial overview                  [Year to date ▾]   Currency: KES
 Billed  51.2M   Collected 47.9M   Collection 93.6%   Outstanding 0.61M   Expenses paid 12.4M
 ┌ Billed vs collected by month ────────────────────────────┐ ┌ Arrears ageing ─────────┐
 │ ▇▇ ▇▇ ▇▇ ▇▇ ▇▇ ▇▇ ▇▇ ▇▇ ▇▇ ▇▇ ▇▇   ■ billed □ collected  │ │ 1–30   ████████  0.38M  │
 │ J  F  M  A  M  J  J  A  S  O  N                          │ │ 31–60  ███       0.15M  │
 └──────────────────────────────────────────────────────────┘ │ 61–90  █         0.05M  │
 ┌ Expenses by category (paid) ┐ ┌ Net operating (cash) ┐   │ 90+    ▏         0.03M  │
 │ Security 31% Water 22% …    │ │ 35.5M  ▲ 4% vs LY     │   └─────────────────────────┘
 └─────────────────────────────┘ └───────────────────────┘
```

### 18.8 Property maintenance dashboard

```
EST-02 › Maintenance                                          [+ New work order]
 Open 11 · Assigned 4 · In progress 9 · Urgent 2 · Overdue 3 · Avg days open 4.2
 [Block ▾] [Priority ▾] [Assignee ▾]
 WO-2026-000412  Block B · B-204  Leaking pipe       Urgent  In progress  Plumber X  2d
 WO-2026-000409  Block A stairwell  Lights            High    Assigned     Caretaker  5d ⚠
 …
 Cost this month (linked expenses): KES 184,500 · by block: A 62k · B 71k · C 31k · Shops 20k
```

### 18.9 Portfolio comparison

```
Portfolio › Comparison            [Year to date ▾]  Metric: [Collection % ▾]
 BKL-01 ██████████░░░░░░░░░░  47%
 EST-02 ███████████████████░  94%
 PLZ-03 █████████████████░░░  86%
 NBO-04 ██████████████████░░  92% (USD)
 Table: Occupancy · Billed · Collected · Coll% · Outstanding · Expenses · Net · WO open · Ready units
 (each in native currency; KES subtotal for KES properties; no cross-currency total)
```

### 18.10 Property settings vs organization settings

```
Settings
 ├ Organization   name, logo, default currency/time zone, numbering, default due-day policy
 ├ Properties     list → property details (above) → Policies tab:
 │                 Policy             Value  Effective   Status
 │                 Default due day    5      01 Jan 2026 ✓ Approved — in effect
 │                 Grace days default 3      01 Feb 2027   Proposed — not in effect [Approve]
 ├ Users & access  user → role + property access: (●) All properties  ( ) Selected: [x] BKL-01 [x] EST-02
 └ Audit log      filter by property
```

---

## 19. Database design proposal

### 19.1 Principles

- **Rename in code, not in the database.** `model Property { … @@map("Building") }` and `propertyId String @map("buildingId")` on existing relations. No table or column is renamed, and no trigger, constraint or raw SQL that names `"Building"` / `"buildingId"` breaks. Raw SQL in services keeps the physical names; this is documented.
- Additive columns only; nullable first, back-filled, then made required where needed.
- Consistency between a child's property and its parent's property is guarded by **triggers** (the same style as today's guards).

### 19.2 New models

| Model | Purpose | Key fields |
|---|---|---|
| `Organization` (single row) | Organization settings | name, logo document, defaultCurrency, defaultTimezone, numbering format |
| `Block` | Optional grouping within a property | propertyId, name, code, sortOrder, isActive; `@@unique([propertyId, code])` |
| `UserPropertyAccess` | Where a user may work | userId, propertyId, grantedById, grantedAt; `@@unique([userId, propertyId])` |
| `ExchangeRate` (later, Phase 10) | Reporting conversion only | base, quote, rate, rateDate, source, approvedById |

### 19.3 Changes to existing models

| Model | Change |
|---|---|
| `Building` → **`Property`** (mapped) | + `code` (unique), `type`, `status`, `city`, `country`, `locationNote`, `description`, `ownershipNote`, `managerUserId`, `contactPhone`, `contactEmail`, `deactivatedAt/By/Reason`, `archivedAt/By/Reason` |
| `User` | + `allProperties Boolean @default(false)` (back-filled to **true** for existing users) |
| `Unit` | + `blockId String?` (block of the same property) |
| `Party` | + `originPropertyId String?` |
| `WorkOrder` | + `blockId String?`, optional `assigneeStaffId`, optional `dueDate` (decision D9) |
| `StaffTask` | + `propertyId` (back-fill from staff member, or the one property when unassigned) |
| `MoveOut`, `MeterReading` | No column; property derived via agreement/unit (add only if reporting performance needs it) |
| `Document` | + `propertyId String?` (stamped at attach; back-filled); owner types + `PROPERTY`, `BLOCK`, `ORGANIZATION` |
| `AuditEvent` | + `propertyId String?` (written going forward; history stays null, i.e. "property 1 / unknown") |
| `UnitType` | Stays global (organization list) |
| `DocumentSequence` | Stays global (see 19.4) |

### 19.4 Numbering

**Recommended: keep the global sequences** (`INV-2026-000123`). Numbers stay unique across the portfolio, the existing unique constraints remain valid, and nothing in history changes. Screens and PDFs show the property code next to the number. Per-property sequences (`EST02-INV-2026-000045`) are possible later but change the format and the unique keys; this is a business decision (§26, D2).

### 19.5 Constraints and indexes to add

| Guard | Type |
|---|---|
| `Agreement.propertyId = Unit.propertyId` | trigger (insert/update) |
| `Invoice.propertyId = Unit.propertyId` (and = agreement's when set) | trigger |
| `PaymentAllocation`: payment property = invoice property | trigger (**closes a gap that exists today in principle**) |
| `WorkOrder`: unit's property (if unit) = work order property; block of same property | trigger |
| `Expense`: work order and staff member of the same property | trigger |
| `Unit.blockId` block of same property | trigger |
| `StaffTask.propertyId` = staff member's property (if assigned) | trigger |
| Archived property: no new agreements, invoices or billing runs | trigger, plus a service check |
| Indexes `(propertyId, …)` on the hot lists | Invoice(propertyId, status, dueDate), Payment(propertyId, status, receivedDate), Agreement(propertyId, status), Expense(propertyId, status), WorkOrder(propertyId, status), Unit(propertyId, isActive) |

Unchanged and still correct across properties: `Agreement_no_overlap` (by unit), `BilledCharge` uniqueness (by agreement), `Payment(method, reference)` (global), `Unit(propertyId, unitNumber)`, all append-only and protection triggers, the move-out guards and the salary exclusion.

---

## 20. ER diagram (proposed)

```mermaid
erDiagram
    ORGANIZATION ||--o{ PROPERTY : "has (implicit, single org)"
    PROPERTY ||--o{ BLOCK : "optional"
    PROPERTY ||--o{ UNIT : has
    BLOCK ||--o{ UNIT : groups
    PROPERTY ||--o{ PROPERTY_POLICY : "BuildingPolicy"
    PROPERTY ||--o{ BILLING_RUN : runs
    PROPERTY ||--o{ STAFF_MEMBER : employs
    PROPERTY ||--o{ EXPENSE : incurs
    PROPERTY ||--o{ WORK_ORDER : "queue"
    UNIT ||--o{ AGREEMENT : "let/owned under"
    PARTY ||--o{ AGREEMENT : "holds (global account)"
    AGREEMENT ||--o{ AGREEMENT_CHARGE : has
    AGREEMENT ||--o{ INVOICE : bills
    INVOICE ||--o{ INVOICE_LINE : has
    INVOICE ||--o{ BILLED_CHARGE : "dedupe key"
    INVOICE ||--o{ CREDIT_NOTE : corrected_by
    PARTY ||--o{ PAYMENT : pays
    PROPERTY ||--o{ PAYMENT : "received in"
    PAYMENT ||--o{ PAYMENT_ALLOCATION : "applied via"
    INVOICE ||--o{ PAYMENT_ALLOCATION : "settled by (same property)"
    AGREEMENT ||--o{ MOVE_OUT : "ended by"
    UNIT ||--o{ METER_READING : has
    MOVE_OUT ||--o{ METER_READING : records
    UNIT ||--o{ WORK_ORDER : "repairs"
    WORK_ORDER ||--o{ EXPENSE : "costed by"
    STAFF_MEMBER ||--o{ STAFF_TASK : does
    STAFF_MEMBER ||--o{ EXPENSE : "salary"
    USER ||--o{ USER_PROPERTY_ACCESS : granted
    PROPERTY ||--o{ USER_PROPERTY_ACCESS : "accessible by"
    PROPERTY ||--o{ DOCUMENT : "scope (stamped)"
    PROPERTY ||--o{ AUDIT_EVENT : "scope (new events)"
```

---

## 21. Migration strategy

### 21.1 Starting point

Every existing operational row already references the single building. **That building becomes Property 1**. No `buildingId` value changes.

### 21.2 Steps (each a separate, reviewed migration; dev → test → backup → production)

| Step | Change | Data action | Risk |
|---|---|---|---|
| M1 | Add Property columns (code, type, status, …), `Organization`, `Block`, `UserPropertyAccess`, `User.allProperties` | Property 1: `code` = owner's choice (e.g. `BKL-01`), `type` = owner's choice, `status = ACTIVE`; Organization row from today's settings; **all existing users `allProperties = true`** | Low: additive |
| M2 | `Unit.blockId`, `Party.originPropertyId`, `StaffTask.propertyId`, `Document.propertyId`, `AuditEvent.propertyId`, WorkOrder optional columns | Back-fill: `originPropertyId` = Property 1 for all parties; `StaffTask.propertyId` = staff's property or Property 1; `Document.propertyId` from owner (accounts → Property 1); AuditEvent left null (history) | Low: additive, nullable |
| M3 | Consistency triggers (§19.5) and indexes | Pre-check queries must return 0 violations (they will: one property) | Low; indexes on small tables are fast |
| M4 | Make `StaffTask.propertyId` required | — | Low |

The code switch (services take a property context) ships **after** M1–M3 and behaves identically with one property, because every scope resolves to Property 1.

### 21.3 What happens to each data set

| Data | Assignment |
|---|---|
| Units, agreements, invoices, payments, expenses, work orders, staff, billing runs, policies | Already Property 1 (no change) |
| Accounts | Global; origin = Property 1 |
| Agreement charges, invoice lines, billed charges, credit notes, allocations | Through their parents (no change) |
| Move-outs, meter readings | Through agreement or unit (no change) |
| Documents | `propertyId` back-filled from the owner |
| Staff tasks | Staff member's property, or Property 1 if unassigned |
| Users | `allProperties = true`; roles unchanged |
| Settings | Building name, address, currency, timezone, total units: already on Property 1; due-day policy already per building |
| Audit log | Untouched (append-only); new events carry `propertyId` |

### 21.4 Safety

- Back up first (Neon backup branch, plus a local dump of dev), as in `Docs/DEPLOYMENT.md`.
- Rehearse on a copy of dev, then on `bakaal_test`, then on a restored copy of a production dump, before production.
- `db:check` gains the new consistency rules and must pass before and after.
- No migration deletes, rewrites or renames.
- Rollback before data is entered in a second property: code rollback is safe (new columns are ignored by old code; triggers only refuse cross-property links, which cannot exist yet).

---

## 22. Phased implementation roadmap

Each phase is deployable on its own and leaves a single-property installation behaving as today.

| Phase | Objective | Scope | Depends on | DB impact | Key risks | Testing | Acceptance |
|---|---|---|---|---|---|---|---|
| **0 — Foundation** | Property-aware core without visible change | Prisma `Property` mapping; M1–M3; `Actor.propertyIds`; `requirePropertyAccess` / `propertyScope`; replace `getBuilding()` with a resolved property context (still Property 1); timezone and currency read from the property | — | M1–M3 | Missing a call site (unscoped read) | Full regression (unit, integration, workflow, smoke); new scope tests on every list service | All existing tests pass; with one property every page and number is identical |
| **1 — Property management** | Register and manage properties | Properties list, details, create, edit, (de)activate, archive with pre-checks; property documents; Organization settings | 0 | none new | Archive misuse | Lifecycle tests; archive refusals | Admin can create Property 2 (inactive by default until Phase 5 is complete) |
| **2 — Context & navigation** | Switcher and contextual UI | Switcher, cookie persistence, context chip, breadcrumbs, "choose property" on create, record-property notice, Portfolio group, scoped lists | 0, 1 | none | Confusing context | Browser tests on desktop and mobile; switch, persist, deep link | Users only ever see accessible properties; create forms always show the property |
| **3 — Units & blocks** | Physical hierarchy | Blocks CRUD; unit register by property and block; registration form with property and block; unit-type list stays global | 2 | M2 (blockId) | Unit-number collisions in estates (D3) | Uniqueness per property; block-of-same-property trigger | Estates can be modelled; single buildings unaffected |
| **4 — Accounts & agreements** | Cross-property account history | Account visibility rule; per-property balances; account page grouped by property; agreement pickers scoped; origin property | 2, 3 | M2 (originPropertyId) | Balance confusion | Balances per property and combined; visibility tests | One person, two properties, one account, two correct balances |
| **5 — Billing & payments** | Safe property billing | Billing preview and issue per property; per-property timezone month boundaries; payment recorded in a property; **allocation same-property trigger**; receipts and ledger scoped; reminders scoped | 4 | M3 triggers | Wrong-property billing or allocation | Two-property billing (simultaneous runs, no cross-billing); allocation refusal; revalidation; move-out protection unchanged | **Second property can go live** |
| **6 — Expenses & financial reporting** | Property finance | Expenses per property (links same property); report scopes; Property Statement; portfolio subtotals per currency; P&L (cash) report | 5 | — | Mixed currencies | Report totals = sum of property reports; no cross-currency totals | Finance can report per property and per portfolio |
| **7 — Maintenance & operations** | Property operations dashboards | Scoped queues; block location; optional assignee staff and due date (D9); maintenance cost by property; portfolio maintenance view; readiness board | 3 | M2 optional columns | Defining "overdue" | Work-order rules unchanged; scoped lists | Managers see their queue; portfolio sees comparison |
| **8 — Staff & permissions** | Property access administration | Users & access screen (All or selected properties); manager of property; auditor scope; single-admin exception per property | 0 | `UserPropertyAccess` | Over- or under-granting | Access matrix tests: every service × (no access, access, all) | A user without access to B gets 404/403 on every B record and never sees B in lists, reports or search |
| **9 — Documents & storage** | Property document scope | `Document.propertyId` stamping; access by owner property; property, block and organization owners; R2 (prerequisite, separate) | 0, 8 | M2 | Leaks via document URLs | Download access tests across properties | Documents open only for authorised users |
| **10 — Portfolio analytics** | Consolidated insight | Portfolio dashboard; comparison report; Year on Year per property; currency overlay design (ExchangeRate) only if a second currency is approved | 5–7 | ExchangeRate (optional) | Misleading consolidation | Figures reconcile with property reports | Management can compare properties on one screen |

**Recommended order:** 0 → 1 → 2 → 8 (access early, before a second property holds real data) → 3 → 4 → 5 → 6 → 7 → 9 → 10. Do not put real data into a second property before Phases 5 and 8 are done.

---

## 23. Risks and safeguards

| Risk | Impact | Safeguard |
|---|---|---|
| An unscoped query leaks or mixes properties | Wrong figures; privacy | `propertyScope` everywhere; automated test that seeds two properties and asserts every list, report and dashboard service; code review checklist |
| Cross-property links (allocation, agreement, work order) | Corrupt balances | Database triggers (§19.5) plus service checks |
| Billing the wrong property | Wrong invoices | Explicit property on preview and issue; per-property lock; recalculation on confirm |
| Currency mixing | Misleading totals | Group by currency; currency locked per property; no conversion without an approved rate policy |
| Time-zone differences | Month boundaries off by a day | Property timezone used for "today" and periods; tests at boundaries |
| Permission gaps | Unauthorised access | Server-side guards; access matrix tests; audit `propertyId` |
| Migration error | Data loss | Additive migrations only; backups; rehearsals; `db:check` before and after |
| Performance as data grows | Slow lists | `(propertyId, …)` indexes; database-level paging (already noted in DEPLOYMENT.md beyond ~10,000 invoices) |
| UX confusion between modes | Actions in the wrong property | Context chip; create actions ask for a property; record-property notice; never silent switching |
| Scope creep | Delay | Phases deliverable independently; One-property behaviour as acceptance criterion for each |

---

## 24. Testing strategy

1. **Regression first.** All current suites (unit, integration 355, workflow 314, smoke, storage-restart, `db:check`) must pass unchanged after each phase with one property.
2. **Two-property fixtures.** A test seed with Property A (KES, Nairobi) and Property B (and later C in USD), each with units, accounts (including one shared account), agreements, invoices, payments, expenses, work orders and a move-out.
3. **Isolation tests per service.** For each list, get, report and dashboard function: user with A only sees A; user with ALL sees both; unknown property → refused.
4. **Write guards.** Agreement on B's unit from A context → refused; allocation of A's payment to B's invoice → refused (service and trigger); expense linking B's work order from A → refused; billing A leaves B untouched; simultaneous billing of A and B succeeds.
5. **Financial reconciliation.** Portfolio totals = sum of property totals, per currency; the account's combined balance = sum of per-property balances.
6. **Browser workflow.** Switcher, persistence, deep link to another property's record, create-in-all-mode prompts, mobile drawer.
7. **Migration rehearsal.** Run M1–M4 on a copy of dev and a restored production dump; compare row counts and checksums of financial tables before and after; `db:check` new rules.
8. **Permission matrix.** Every role × access (none / one / all) × module, generated tests.

---

## 25. Acceptance criteria (programme level)

- With one property, the system looks and behaves as today (apart from the property name and code) and all existing tests pass.
- A second property can be created, configured and operated with its own units, accounts, agreements, billing, payments, expenses, maintenance, move-outs, staff and documents, with **no record of one property ever appearing in the other's operational screens**.
- A user's access is enforced on the server for every read and write; UI filtering is not relied on.
- Billing, payment verification, expense approval, the move-out rules and every existing database guard behave identically within each property.
- Portfolio views show consolidated and comparative figures, grouped by currency, that reconcile with the property reports.
- No historical record is lost, rewritten or renumbered by the migration; archiving a property deletes nothing.

---

## 26. Decisions for the owner, and recommended implementation sequence

### 26.1 Business decisions needed before Phase 0

| # | Decision | Recommendation |
|---|---|---|
| D1 | Code and type of today's building as Property 1 (e.g. `BKL-01`, Residential) | Owner to choose |
| D2 | Document numbers: keep global (`INV-2026-000123`) or per property (`BKL01-INV-…`) | **Keep global**; show the property code beside it |
| D3 | Unit numbers unique per property (recommended) or per block | **Per property** |
| D4 | Will any property use another currency or time zone? When? | Design supports it; conversion only after an approved rate policy |
| D5 | Account visibility: may a property manager see an account that also has agreements in a property they cannot access (only their own property's data shown)? | **Yes**, financial data limited to accessible properties |
| D6 | One payment covering two properties: two payments, or a "split receipt" helper later | **Two payments** for now |
| D7 | Same role in every assigned property, or a role per property | **Same role** first; per-property role later if needed |
| D8 | Service staff shared across properties | **One home property** per staff member first |
| D9 | Maintenance "overdue": a due date per work order, or target days per priority | Target days per priority (configurable per property) |
| D10 | Organization-level costs (head office) that belong to no property | Either a dedicated "Head office" property, or `Expense.propertyId` nullable for organization costs; **needs a decision before Phase 6** |
| D11 | Should Inactive properties still accept payments against existing invoices | **Yes** (money still arrives); no new billing |
| D12 | Who may create, archive and restore properties | Portfolio administrators only |

### 26.2 Recommended implementation sequence

1. Approve this design and decisions D1–D12 (record them in `Docs/DECISIONS.md`).
2. **Phase 0** (foundation, no visible change) → release; verify identical behaviour.
3. **Phase 1** (property register) and **Phase 2** (switcher and context) → release; the portfolio dashboard can already show the single property.
4. **Phase 8** (access) → release, before any second property holds data.
5. **Phases 3–5** (blocks, accounts and agreements, billing and payments) → **go live with the second property**.
6. **Phases 6–7** (finance reporting, maintenance and operations dashboards).
7. **Phase 9** (documents; requires R2 to be configured first).
8. **Phase 10** (portfolio analytics, currency overlay if needed).

---

*Prepared from an inspection of the code and schema; no code, schema, migration or database was changed in preparing this plan.*
