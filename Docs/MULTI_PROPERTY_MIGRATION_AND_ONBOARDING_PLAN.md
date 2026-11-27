# BAKAAL — Multi-Property Migration and Second-Property Onboarding Plan

**Date:** 2026-11-25 · **Status:** Proposed. No migration has been written or applied.
**Related:** architecture plan §19 and §21, `MULTI_PROPERTY_IMPLEMENTATION_ROADMAP.md`, `MULTI_PROPERTY_TEST_STRATEGY.md` (T-MIG-*), `Docs/DEPLOYMENT.md` (backup and deploy procedure).

---

## Part A — Migration strategy

### A1. Principles

1. **The existing building stays the original property.** The `Building` row keeps its id. In code it is mapped as `Property` (`@@map("Building")`, `propertyId @map("buildingId")`). No table or column is renamed.
2. **Additive only.** New tables, nullable columns, back-fills, then constraints and triggers. Nothing is dropped, renamed, rewritten or deleted.
3. **History is never rewritten.** Invoices, invoice lines, credit notes, payments, allocations, billing runs, expenses, move-outs, meter readings and audit events keep every existing value. Their protection triggers stay in place, and back-fills never touch these tables, apart from `Document.propertyId` and new nullable columns on non-protected tables.
4. **Each step ships with its phase** and is released with one property. Behaviour stays identical (decision D17, progressive releases).
5. **Each step is rehearsed** on a restored copy of a production dump before production, with a Neon backup branch taken immediately before (`DEPLOYMENT.md` §2 step 1).
6. **Old code must run against each new schema** (rollback compatibility). This is why columns start nullable and triggers only refuse cross-property links, which cannot exist with one property.

### A2. Steps, by phase

| Step | Phase | Change | Back-fill | Old-code compatible |
|---|---|---|---|---|
| **M1a** | P1 | `Building` + `code` (unique, nullable first), `type`, `status` (default ACTIVE), `city`, `country`, `locationNote`, `description`, `ownershipNote`, `managerUserId`, `contactPhone`, `contactEmail`, deactivation and archive fields | Property 1: `code` = D1 value, `type` = D1 value; then `code` NOT NULL | Yes (unused columns) |
| **M1b** | P1 | New `Organization` (single row) | Name from today's settings; default currency KES; time zone Africa/Nairobi | Yes |
| **M1c** | P1 | New `UserPropertyAccess` (userId, propertyId, grantedById, grantedAt, unique pair); `User.allProperties` boolean default false | **Every existing user: `allProperties = true`** | Yes |
| **M2a** | P2 | `AuditEvent.propertyId` nullable | None: history stays null ("before multi-property") | Yes (the append-only trigger allows inserts) |
| **M2b** | P4 | New `Block` (propertyId, name, code, sortOrder, isActive; unique per property); `Unit.blockId` nullable; `StaffTask.propertyId` nullable | `StaffTask.propertyId` = staff member's property, or Property 1 if unassigned; then NOT NULL (**M4**) | Yes |
| **M2c** | P5 | `Party.originPropertyId` nullable | All existing parties → Property 1 | Yes |
| **M2d** | P9 | `Document.propertyId` nullable; owner types `PROPERTY`, `BLOCK`, `ORGANIZATION`; optional `WorkOrder.blockId`, `assigneeStaffId`, `dueDate` (per D9) | `Document.propertyId` from the owner record (account documents → Property 1). Verified: `Document_protect` (`bakaal_protect_document`) blocks only changes to owner, file, uploader and removal fields, so setting a new column is allowed; re-confirm in rehearsal (T-MIG-01) | Yes |
| **M3a** | P4 | Triggers: unit block belongs to the same property; archived property refuses new agreements, invoices and billing runs | — | Yes (no violations possible) |
| **M3b** | P5 | Trigger: `Agreement.buildingId = Unit.buildingId` | Pre-check returns 0 rows | Yes |
| **M3c** | P6 | Trigger: invoice property = unit property (and = agreement property when set) | Pre-check 0 rows | Yes |
| **M3d** | P7 | Trigger: allocation payment property = invoice property | Pre-check 0 rows | Yes |
| **M3e** | P8 | Trigger: expense's work order and staff member in the same property. If D10 = option (a): `Expense.buildingId` becomes nullable, with a check that salaries always have a property | Pre-check 0 rows | Yes (old code always sets it) |
| **M3f** | P9 | Trigger: work order unit/block in the same property; move-out work orders in the move-out's property | Pre-check 0 rows | Yes |
| **M3g** | P10 | Indexes `(buildingId, …)` on Invoice, Payment, Agreement, Expense, WorkOrder, Unit | — | Yes |

Each step is a separate Prisma migration folder, reviewed and kept in history exactly like the existing 13.

### A3. Existing data mapping

| Existing data | After migration |
|---|---|
| Building record | Property 1 (same id), with code and type from D1 |
| Units | Unchanged (`buildingId` already Property 1); `blockId` null (no blocks) |
| Accounts (Party) | Global, unchanged; `originPropertyId` = Property 1 |
| Agreements, charges | Unchanged (already Property 1) |
| Invoices, lines, billed charges, credit notes | Unchanged |
| Payments, allocations | Unchanged |
| Expenses, salary payments | Unchanged (Property 1) |
| Work orders | Unchanged; new optional columns null |
| Move-outs, meter readings | Unchanged (property derived through agreement and unit) |
| Staff members | Unchanged (Property 1) |
| Staff tasks | `propertyId` = staff member's property, or Property 1 |
| Documents | `propertyId` from owner, or derived (see M2d) |
| Billing policies | Unchanged (already per building) |
| Settings | Building settings → Property 1; organization row created |
| Users | `allProperties = true`; roles unchanged |
| Audit log | Unchanged; new events carry the property |

### A4. Default access

All existing users keep access to everything (`allProperties = true`). Narrower grants are made only after P3 is live, by a portfolio administrator, and each grant is audited.

### A5. Verification (every step, every environment)

1. `npm run db:check` before and after (23 existing rules plus the new cross-property rules).
2. **Row counts** of every table before and after: equal, except new tables and rows.
3. **Financial checksums** before and after, all equal:
   - Σ `Invoice.total` by status;
   - Σ `Payment.amount` by status;
   - Σ `PaymentAllocation.amount`;
   - Σ `CreditNote.amount`;
   - Σ `Expense.amount` by status.
4. **Identity:** Property 1 id unchanged; `SELECT count(*) WHERE buildingId <> <Property 1 id>` = 0 on every scoped table.
5. **Application:** `/api/health` reports the expected latest migration; the signed-in smoke test passes; the Phase 0 baseline outputs are reproduced.

### A6. Backup strategy

| When | Backup |
|---|---|
| Before every production step | Neon backup branch (instant, copy-on-write), named `backup-<date>-before-<step>` |
| Before every dev step | `pg_dump` of `bakaal_dev` to `~/Bakaal-db-backups/` and a restore test (as already practised) |
| Rehearsal | A production dump restored to a local throw-away database (never Neon), then the steps applied |
| Documents | R2 objects are immutable and never overwritten (keys do not change in this plan) |

### A7. Rollback

| Situation | Action |
|---|---|
| A migration fails | It runs in one transaction, so it changes nothing; earlier steps stay. Fix and re-run |
| New code misbehaves | Redeploy the previous commit. Every schema step is compatible with old code (A1.6) |
| Data damaged (should not happen: nothing is rewritten) | Restore the Neon backup branch. Data entered after the backup is lost, so prefer a forward fix |
| A trigger blocks a legitimate operation | Forward-fix the trigger in a new migration (never edit an applied migration) |

Prisma migrations are not reversed. Rollback is "old code on new schema" or a backup restore.

---

## Part B — Second-property onboarding plan

**Preconditions (all required):**
- P0–P12 completed and signed off.
- All P0 and P1 tests green (test strategy §5).
- R2 live in production (D14).
- D13 decided, plus any decisions affecting the chosen property (D4 if another currency, D8, D9, D10, D11).

### B1. Before onboarding

- [ ] **Approval:** management approves the property (D13), go-live date and responsible manager.
  *Done when* recorded in `DECISIONS.md`.
- [ ] **Property data collected:** legal name, address, city, country, type, ownership note, manager, contact, currency, time zone, total units.
  *Done when* the onboarding sheet is signed by the manager.
- [ ] **Property code** chosen per D16 and unique.
  *Done when* there is no conflict in the register.
- [ ] **Currency and time zone confirmed.** If they differ from KES / Africa/Nairobi, D4 is approved and T-CUR and T-TZ have passed.
  *Done when* written on the sheet.
- [ ] **Unit list prepared:** blocks (if any), unit numbers unique within the property (D3), floors, types, current occupancy, readiness.
  *Done when* the spreadsheet is reviewed and has no duplicates.
- [ ] **Accounts prepared:** tenants and owners, checked against existing accounts to avoid duplicates (one account per person or company).
  *Done when* the duplicate check is done.
- [ ] **Agreements prepared:** type, unit, dates, rent or fee, due day, grace, deposit, recurring charges, signed copies.
  *Done when* reviewed by the manager and finance.
- [ ] **Opening balances policy agreed:** how amounts owed before go-live are entered. The usual route is manual invoices issued by an authorised person, never edited history.
  *Done when* finance has approved it.
- [ ] **Billing settings:** due-day policy (if any) proposed and approved for the property; billing start month agreed.
  *Done when* the policy shows "Approved — in effect".
- [ ] **Staff and access:** service staff (home property, D8); system users granted access to the property; the manager assigned.
  *Done when* the access matrix is reviewed.
- [ ] **Training:** staff walked through the switcher, context and "creating in" prompts, using the prototype and staging.
  *Done when* attendance is recorded.
- [ ] **Backup:** Neon backup branch taken.
  *Done when* its name is recorded.

### B2. During onboarding (property Inactive)

1. A portfolio administrator **creates the property** (status *Inactive*) with the code, currency and time zone. ☐ *Done when* the property appears in the register with the correct settings.
2. **Blocks and units** are registered, or imported if an import tool is approved. ☐ *Done when* the unit count equals the sheet and the occupancy report matches.
3. **Readiness** is set for vacant units. ☐ *Done when* the vacant-units report matches the site survey.
4. **Accounts** are created, or existing ones linked through agreements. ☐ *Done when* there are no duplicates and the origin property is set.
5. **Agreements** are entered, with documents uploaded to R2. ☐ *Done when* the rent roll matches the signed agreements.
6. **Opening balances** are entered per the approved policy. ☐ *Done when* finance reconciles them to the source.
7. **Access verification:** a user with access only to the new property cannot see Property 1, and the reverse. ☐ *Done when* T-AUTH-01 has been repeated manually.
8. **Billing dry run:** Generate Bills preview for the first month, reviewed by two people. Nothing is issued while the property is Inactive. ☐ *Done when* the preview matches the rent roll.

### B3. Go-live

- [ ] Management go-live approval.
  *Done when* recorded.
- [ ] Property set to **Active**.
  *Done when* the status shows Active in the register.
- [ ] First billing run issued for the property only, then reviewed.
  *Done when* the invoices count equals the preview and Property 1 is untouched.
- [ ] Payments recorded and verified in the new property.
  *Done when* allocation works and the cross-property block is confirmed.

### B4. After onboarding (first 30 days)

- [ ] Daily `db:check` (dev procedure on a production copy, or the read-only production check as approved) for the first week.
  *Done when* it is clean for 7 days.
- [ ] Portfolio dashboard and reports reviewed.
  *Done when* the per-property totals equal the property reports, per currency.
- [ ] Property 1 operations unaffected.
  *Done when* its month-end figures match its own reports.
- [ ] Issues log reviewed with management; lessons recorded for the next property.
  *Done when* the review meeting is held.
