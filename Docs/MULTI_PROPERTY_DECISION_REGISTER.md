# BAKAAL — Multi-Property Decision Register

**Date:** 2026-11-25 · **Owner of the register:** project lead · **Decision owner (default):** the business owner (management), unless stated
**Status of every decision: PENDING.** Recommendations are the architects' advice. Nothing here is approved until it is recorded in `Docs/DECISIONS.md` with a date. The prototype's "provisional" behaviour follows these recommendations but does not approve them.

D1–D12 come from `MULTI_PROPERTY_ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md` §26. **D13–D18 are new**, identified during the readiness review.

## Summary

| ID | Question | Recommended | Needed before | Status |
|---|---|---|---|---|
| D1 | Code and type of today's building as Property 1 | `BKL-01`, Residential (owner to confirm) | P1 | Pending |
| D2 | Document numbering: global or per property | Keep global | P1 | Pending |
| D3 | Unit numbers unique per property or per block | Per property | P1 / P4 | Pending |
| D4 | Will any property use another currency or time zone? | Support it; no conversion yet | P10 (and P1 field locking) | Pending |
| D5 | Account visibility across properties | Visible; figures only for accessible properties | P5 | Pending |
| D6 | One receipt covering two properties | Two payments | P7 | Pending |
| D7 | Same role in all assigned properties, or a role per property | Same role | P3 | Pending |
| D8 | Service staff shared across properties | One home property | P4 | Pending |
| D9 | Maintenance "overdue" definition | Target days per priority, per property | P9 | Pending |
| D10 | Head-office costs | Organization-level expenses (no property), or an "HQ" property | P8 | Pending |
| D11 | Inactive property accepts payments? | Yes; no billing | P4 | Pending |
| D12 | Who creates, archives and restores properties | Portfolio administrators only | P4 | Pending |
| D13 | Which property is onboarded second, and when | Owner to choose; not before P12 sign-off | P13 | Pending |
| D14 | R2 document storage before the second property | Yes, mandatory | P12 | Pending |
| D15 | Audit-log visibility per property | Property-scoped for scoped users; full for admins and all-property auditors | P3 / P10 | Pending |
| D16 | Property code format and immutability | `AAA-NN`, immutable once used | P1 | Pending |
| D17 | Release approach | Progressive phase releases with one property | P0 | Pending |
| D18 | Single-admin verification exception in multi-property | Count verifiers with access to the payment's property | P7 | Pending |

## Detail

### D1 — Property 1 code and type
- **Question:** How is today's building identified as the first property?
- **Recommended:** Code `BKL-01`, type Residential, name unchanged.
- **Alternatives:** Any code meeting D16; type Mixed use if shops exist.
- **Business impact:** Appears on screens, reports and the switcher.
- **Technical impact:** One back-fill value in M1. If D2 chooses per-property numbering, the code also appears in document numbers.
- **Risk:** Low. Renaming later is possible until the code is used in numbers (D16).
- **Dependency:** Phase 1 migration M1.

### D2 — Document numbering
- **Question:** Do invoices, payments, expenses and work orders keep one organization-wide sequence (`INV-2026-000123`) or get per-property sequences (`BKL01-INV-2026-000045`)?
- **Recommended:** Global sequences, with the property code shown beside the number.
- **Alternatives:** Per-property sequences (new format, new unique keys, a second `DocumentSequence` key per property).
- **Business impact:** Per-property numbering is familiar to accountants, but numbers change format from a date onward.
- **Technical impact:** Global: no change. Per property: `nextNumber` keys, uniqueness, PDFs and search change; history stays in the old format.
- **Risk:** Medium if per property (mixed formats, migration of searches).
- **Dependency:** P1 (numbering stays), P6 and P7 (if changed).

### D3 — Unit number uniqueness
- **Question:** Must unit numbers be unique within a property or only within a block?
- **Recommended:** Within a property (today's constraint `@@unique([buildingId, unitNumber])`).
- **Alternatives:** Per block (requires a new constraint, and the block in every statement and receipt).
- **Business impact:** Estates with "101" in every block must use `A-101`, `B-101`.
- **Technical impact:** None if per property.
- **Risk:** Low.
- **Dependency:** P4.

### D4 — Other currencies or time zones
- **Question:** Will any property bill in a currency other than KES, or sit in another time zone?
- **Recommended:** The design supports both. Portfolio figures are grouped by currency. Conversion only after an approved exchange-rate policy (owner and source decided then).
- **Alternatives:** KES only (simplest; the currency field stays locked to KES).
- **Business impact:** Determines whether portfolio totals need a currency selector and rates.
- **Technical impact:** `formatMoney` and `<Money>` take the property currency (56 files); `todayISO` takes the property time zone (46 files).
- **Risk:** High if mixed currencies are introduced without the grouping (R-04).
- **Dependency:** P1 (fields locked), P6 (time zone in billing), P10 (reporting).

### D5 — Account visibility
- **Question:** May a property manager see an account that also has agreements in a property they cannot access?
- **Recommended:** Yes. They see the account and only the figures and records of their accessible properties, with a notice that other properties exist.
- **Alternatives:** Hide such accounts entirely (risks duplicate accounts being created); or a per-property account profile (more tables).
- **Business impact:** Prevents duplicates while protecting other properties' figures.
- **Technical impact:** A visibility rule in the account services; balances per property.
- **Risk:** Medium (privacy of contact details, which are global).
- **Dependency:** P5.

### D6 — One receipt for two properties
- **Recommended:** Record two payments, one in each property.
- **Alternatives:** A "split receipt" helper that creates two linked payments.
- **Business impact:** Staff split the amount manually.
- **Technical impact:** None for "two payments"; new UI and records for "split".
- **Risk:** Low.
- **Dependency:** P7.

### D7 — Role per property
- **Recommended:** One role per user, applied in all assigned properties.
- **Alternatives:** A role per assignment (`UserPropertyAccess.role`).
- **Business impact:** Someone who is a manager in A and finance in B needs two accounts, or a broader role.
- **Technical impact:** Per-assignment roles complicate every permission check.
- **Risk:** Medium if changed later (the access model must allow adding it: keep the column optional).
- **Dependency:** P3.

### D8 — Shared service staff
- **Recommended:** One home property per staff member; salary recorded there.
- **Alternatives:** Multi-property assignment with cost split.
- **Business impact:** Rotating staff costs sit in one property.
- **Technical impact:** None for one home property.
- **Risk:** Low.
- **Dependency:** P4, P8.

### D9 — Maintenance overdue
- **Recommended:** Target days per priority (e.g. Urgent 1, High 3, Medium 7, Low 14), configurable per property.
- **Alternatives:** A due date entered on each work order.
- **Business impact:** Enables an "overdue" figure on dashboards.
- **Technical impact:** A property policy key, or an optional `WorkOrder.dueDate`.
- **Risk:** Low.
- **Dependency:** P9.

### D10 — Head-office costs
- **Question:** Where are costs recorded that belong to no property (head-office rent, portfolio audit)?
- **Recommended options:**
  - **(a)** organization-level expenses with no property (make `Expense.buildingId` nullable, visible only to portfolio roles); or
  - **(b)** a dedicated "Head office" property with no units.
- **Alternatives:** Allocate every cost to a property (no head-office view).
- **Business impact:** Affects the portfolio P&L and property comparisons.
- **Technical impact:**
  - (a) Requires care in every expense query, with no `NOT NULL` assumption.
  - (b) Needs no schema change but adds a "fake" property to switchers and reports.
- **Risk:** Medium (R-13).
- **Dependency:** P8. Must be decided before P8 starts.

### D11 — Inactive property and payments
- **Recommended:** Inactive properties accept payment recording, verification and allocation against existing invoices; no new agreements or billing runs.
- **Alternatives:** Freeze everything.
- **Business impact:** Money that arrives can still be recorded.
- **Technical impact:** Status checks in services and triggers.
- **Risk:** Low.
- **Dependency:** P4, P6, P7.

### D12 — Property administration rights
- **Recommended:** Only portfolio administrators (ADMIN with all properties) create, deactivate, archive and restore properties.
- **Alternatives:** Property managers may edit their own property's descriptive fields (recommended addition).
- **Risk:** Low.
- **Dependency:** P4.

### D13 — First additional property
- **Question:** Which property is onboarded first, and when?
- **Recommended:** A property with a single currency (KES) and the same time zone, onboarded only after P12 sign-off. It starts **Inactive**, is configured, then activated with a supervised first billing run.
- **Business impact:** Sets the go-live date and training.
- **Technical impact:** None until P13.
- **Risk:** Medium if chosen with a new currency (adds R-04).
- **Dependency:** P13.

### D14 — R2 before the second property
- **Recommended:** Mandatory. Production must use R2 (`storageKind: s3`), verified by `storage:check` and the restart test, before any second-property document is uploaded.
- **Alternatives:** None advisable. Local storage loses files on every deploy or restart.
- **Business impact:** Protects evidence such as agreements, IDs and receipts.
- **Technical impact:** Configuration only (`Docs/DEPLOYMENT.md` §1b–1c).
- **Risk:** High (R-23) until done.
- **Dependency:** P12.

### D15 — Audit-log visibility
- **Recommended:**
  - Portfolio admins and all-property auditors see everything.
  - Property-scoped users see events of their properties.
  - Historical events, which have no property, are visible only to portfolio roles.
- **Alternatives:** The audit log stays admin-only (today's permission `audit.view`: ADMIN, AUDITOR).
- **Technical impact:** `AuditEvent.propertyId` going forward; a filter.
- **Risk:** Low.
- **Dependency:** P3, P10.

### D16 — Property code rules
- **Recommended:**
  - Three letters, a dash and two digits (e.g. `EST-02`).
  - Unique; immutable once used in any record or report.
  - Name and description editable.
- **Alternatives:** Free-form code.
- **Risk:** Low.
- **Dependency:** P1.

### D17 — Release approach
- **Question:** Release each phase to production as it is completed (always with one property), or hold everything for one large release?
- **Recommended:** Progressive releases. Each phase is additive and identical in behaviour with one property; each is verified in production before the next.
- **Alternatives:** One release at the end (larger risk, harder rollback).
- **Business impact:** Small, frequent, low-risk changes, versus one large change.
- **Technical impact:** Each phase needs its own deploy checklist (DEPLOYMENT.md §2).
- **Risk:** Lower with progressive releases (R-21, R-22).
- **Dependency:** P0.

### D18 — Single-administrator verification exception
- **Question:** Today a System Administrator may verify their own payment only if **no other active user in the organization** can verify payments. With several properties, should this count verifiers with access to the payment's property?
- **Recommended:** Yes. Count other active verifiers **with access to that property**. The exception stays audited exactly as today.
- **Alternatives:** Keep counting organization-wide (stricter; may block small properties).
- **Business impact:** Affects small properties with one administrator.
- **Technical impact:** `otherHolders()` takes a property.
- **Risk:** Medium (separation of duties).
- **Dependency:** P7.

## Implementation status (2026-11-25)

The multi-property implementation (migration `20261125200000_multi_property_foundation`) needed an answer to every
decision to be built. Each was implemented with the **most conservative default** below. **None of these is an
approval:** the status of every decision stays *Pending owner approval* until it is recorded in `Docs/DECISIONS.md`.
Changing a default later is noted in the last column.

| ID | Implemented default | Where | If the owner decides otherwise |
|---|---|---|---|
| D1 | The existing building is kept as it is and becomes property 1, code **`BKL-01`**, type Residential, status Active. Name, address and every id unchanged | migration back-fill | Code can be set differently before any production migration (edit the back-fill); afterwards it is immutable (D16) |
| D2 | Numbering stays **global** (INV-/RCT-/CN-/EXP-/WO-… one sequence for the organization). Historical numbers unchanged, no collisions possible | `nextNumber` unchanged | Per-property prefixes would be a new, additive numbering change; past numbers must stay as they are |
| D3 | Unit numbers unique **per property** (existing unique key `buildingId + unitNumber`). Optional **blocks** group units but do not change uniqueness | schema, `Block` | Per-block uniqueness would need a new unique key |
| D4 | **KES only, East Africa Time only.** The currency and time-zone fields exist per property, but only `KES` and UTC+3 zones are offered. The currency is locked once a property has money. No conversion, no invented rates | `SUPPORTED_CURRENCIES`, `SUPPORTED_TIME_ZONES` | Another currency needs the currency-display pass (many screens still print "KES") and per-currency totals everywhere; another time zone needs per-property "today" |
| D5 | Accounts are **global** (one per person/company), with an origin property. An account is visible only where it has an agreement, invoice or payment, or its origin; figures are limited to accessible properties | `accountWhere`, `accountVisible` | — |
| D6 | **One payment per property.** A payment is recorded in the selected property and settles invoices of that property only (service check + database trigger) | `recordPayment`, `applyAllocations`, trigger | A cross-property receipt would be a new receipt document over several payments |
| D7 | **Same role in every assigned property.** Administrators were made organization-wide by the migration; every other existing user was granted property 1 only. New users get **no** property automatically (except the one the creating administrator is working in) | `User.allProperties`, `UserPropertyAccess` | A role per property would add a role column to `UserPropertyAccess` |
| D8 | A staff member has **one home property**; tasks and salary expenses follow it | `StaffMember.buildingId`, `StaffTask.buildingId` | — |
| D9 | **Not implemented** (no overdue rule for work orders is computed). Pending | — | Needs target days per priority |
| D10 | **Organization (head-office) expenses** with no property, recorded only by organization-wide staff (since 2026-11-26 from a selected property, with an explicit "organization expense" choice, because "All properties" is read-only); optionally **shared** across properties with explicit amounts that must add up exactly (no automatic split). Salary expenses always have a property | `Expense.buildingId` nullable, `ExpenseAllocation`, CHECK + triggers | An "HQ property" instead would be data only |
| D11 | **Inactive** property: units, accounts and staff can be prepared and payments recorded; no new agreements or billing runs (service + trigger). **Archived**: read-only, after pre-checks | `setPropertyStatus`, triggers | — |
| D12 | Only administrators with access to **every** property create, activate, deactivate, archive and restore properties | `requireOrganizationAdmin` | — |
| D13 | **No real property was added.** Only the existing building exists in dev; tests use fictional properties in `bakaal_test` | — | Onboard with the owner's real data, after the production plan |
| D14 | **Storage unchanged.** The storage abstraction already supports S3-compatible storage; production R2 was not configured and no documents were moved | `src/server/storage.ts` | R2 before a second production property remains recommended |
| D15 | Audit events now record their property. Property-limited users see their properties' events; the history written before the migration (no property) stays visible to anyone who can reach property 1, where it happened; organization-wide users see everything | `auditScope` | — |
| D16 | Code: capital letters, digits and dashes, 2–12 characters (`^[A-Z0-9][A-Z0-9-]{1,11}$`), unique, **immutable once set** (database trigger). `BKL-01` fits the recommended `AAA-NN` | CHECK + trigger | Tightening to exactly `AAA-NN` is a stricter CHECK |
| D17 | **Backwards-compatible.** With one property everything behaves as before (the switcher shows the name only); no production cutover, no deploy | — | — |
| D18 | The single-administrator self-verification exception counts only other verifiers who can reach **the payment's property** | `otherHolders` | — |
