# Full System Defect Register

**Audit date:** 2026-11-26 · Companion to `FULL_SYSTEM_END_TO_END_AUDIT_REPORT.md`.

**Severity:** Critical / High / Medium / Low, as defined in the audit brief. **Status:** Fixed (with test), Open (needs a decision), or Not a defect.

| ID | Module | Severity | Status |
|---|---|---|---|
| FSA-01 | Staff accounts and security | **Critical** | **Fixed** |
| FSA-02 | Database integrity check | Medium | **Fixed** |
| FSA-03 | Property lifecycle (archive pre-check) | Low | **Fixed** |
| FSA-04 | Reports and exports (error handling) | Low | **Fixed** |
| FSA-05 | Property data (dev) | Low (data) | **Open:** owner decision |
| FSA-06 | Performance | Medium (scaling risk) | **Open:** architectural, needs approval |
| FSA-07 | Documents and images storage (production) | High (operational) | **Open:** needs infrastructure authorization (D14) |
| FSA-08 | Browser verification | — (verification gap) | **Open:** needs a person with a browser |
| FSA-09 | Move-out | — | **Not a defect** (probe expectation corrected) |

---

### FSA-01: a property-limited administrator could manage every staff account, including resetting an organization-wide administrator's password (Critical, Fixed)

- **Module:** Settings → Staff accounts (`src/server/services/admin.ts`).
- **Description:** an administrator restricted to one property (possible since property access can be limited per user) could still do all of the following, for every account in the organization:
  - list every staff account (names, e-mails, roles, access);
  - create accounts;
  - change any account's role or deactivate it;
  - **reset any account's password**, including an organization-wide administrator's.

  Taking over that account escapes the property restriction entirely: this is a privilege escalation and a cross-property access path.
- **Root cause:** `listUsers`, `createUser`, `updateUser` and `resetUserPassword` checked only the role permission `users.manage`. Changing property access (`setUserPropertyAccess`) already required organization-wide access, but the rest of staff-account management did not.
- **Reproduction (before the fix):**
  1. An organization-wide administrator limits administrator X to property A.
  2. X opens Settings → Staff accounts: every account is listed.
  3. X presses Reset password on an organization-wide administrator: a new temporary password is shown to X.
- **Fix:** `requireStaffAdministration` requires `users.manage` **and** organization-wide access for listing, creating, changing and resetting. The Staff accounts page shows a limited administrator *"Only administrators with access to every property can manage staff accounts."* instead of the list.
  - Organization-wide administrators are unaffected, in a property or in All properties (organization administration).
  - Changing your own password is unaffected.
- **Files:** `src/server/services/admin.ts`, `src/app/(app)/settings/users/page.tsx`.
- **Tests:**
  - `src/server/staff-administration.int.test.ts` (2 tests): every operation is refused for a limited administrator with nothing changed (password hash, role and status of the target unchanged; no account created); every operation is allowed for an organization-wide administrator.
  - Workflow over HTTP with a real sign-in as a limited administrator: no staff list and no other account's e-mail on the page; a forged reset leaves the target's password unchanged.
  - **All pass.**
- **Remaining risk / decision:**
  - A limited administrator can no longer add staff for their own property; an organization-wide administrator does it.
  - If you want limited administrators to manage *their own property's* staff only, that is a narrower rule to design (they must not touch any account that can reach other properties). It needs your approval.

### FSA-02: the integrity check flagged every manual invoice with a Rent line (Medium, Fixed)

- **Module:** Database integrity check (`scripts/check-integrity.sql`).
- **Description:** `npm run db:check` on dev reported *"billed-charge record without its invoice line (1)"* for `INV-2026-000006`, a correctly issued manual invoice (tayo plaza, October rent plus a shared charge).
- **Root cause:** a manual invoice's Rent line records its month as *agreement rent* (approved feature fe4a99c: a manual Rent line needs a billing month and can never be billed twice), while the invoice line itself is a *manual* line. The integrity rule predates that feature and required the line's source to match.
- **Fix:** the rule also accepts a manual invoice with exactly one Rent line of the same amount, for the same agreement and month as its billed-month record. Any other mismatch still counts.
- **Data:** no data was changed: dev now passes with the same data.
- **Test:** `src/server/integrity-manual-rent.int.test.ts`. The designed case is accepted, and a billed-month record for a different month on the same invoice is still flagged. **Pass.** Dev `db:check`: **all checks passed**.
- **Remaining risk:** none known.

### FSA-03: the archive pre-check compared money as floating-point numbers (Low, Fixed)

- **Module:** Properties → status (`archiveChecks`, `src/server/services/properties.ts`).
- **Description:** "verified payments not fully allocated" summed decimal amounts as JavaScript numbers. Rounding (e.g. 0.1 + 0.2) could report unallocated money that does not exist and block archiving.
- **Fix:** whole cents (`cents`, `sumCents`), as everywhere else in the money code.
- **Test:** the property lifecycle tests pass (archive pre-checks). **Remaining risk:** none.

### FSA-04: export routes returned a server error for a property refusal (Low, Fixed: hardening)

- **Module:** `/reports/download`, `/reports/export/[report]`, `/api/billing-report`.
- **Description:** a `PropertyAccessError` reaching these routes would have produced HTTP 500 instead of "not found". No current service raises one there (they scope their reads), so this was not reachable today.
- **Fix:** mapped to 404, like the other routes.
- **Test:** the workflow and smoke suites pass. **Remaining risk:** none.

### FSA-05: a second property named "tayo plaza" in dev (Low, data, Open)

- **Module:** Property data (`bakaal_dev`).
- **Description:** two properties are named "tayo plaza":
  - `22426272`, active, with an address;
  - `EA-3224`, inactive, no address, registered 2026-11-26 15:53.

  It passed the duplicate check because the addresses differ (similar names in different places are allowed by design).
- **Decision needed:** if `EA-3224` was registered by mistake, select it and archive it (Properties → EA-3224 → status, with a reason). Nothing was changed by the audit.

### FSA-06: some pages load whole lists and paginate in memory; the portfolio comparison computes each property's dashboard (Medium, scaling risk, Open)

- **Module:** Performance (lists, dashboard).
- **Description:**
  - `listInvoices` and `listPayments` load every matching row and page through them in memory.
  - `portfolioComparison` computes a full dashboard per property.

  This is fine at today's volume (a few properties, hundreds of invoices); it will slow down with years of data or many properties.
- **Decision needed:** database-side pagination and grouped queries are a planned change, not a safe audit fix (they touch every list and figure). Recommended before onboarding many properties.

### FSA-07: production stores documents and property images on local disk (High, operational, Open)

- **Module:** Storage.
- **Description:** with `DOCUMENT_STORAGE=local` on Render, uploaded documents and images are lost on every redeploy. The app shows initials instead of a missing image and says a document file is missing, but the files are gone.
- **Decision needed:** configure R2 (decision D14). This needs your authorization; it is infrastructure.

### FSA-08: no browser verification was possible (verification gap, Open)

- This session has no browser tool. Every "verified" item in the checklist was verified by unit, integration or HTTP tests against a real production build, **not** in a browser.
- The exact manual steps are in the audit report §16.

### FSA-09: move-out start "accepted twice" (Not a defect)

- An audit probe expected a second simultaneous *start move-out* to be refused. The code deliberately returns the **same** open move-out (row lock plus an exclusion constraint), so there is never a second one.
- The probe was corrected to check that rule; it passes.

---

## Revenue stream audit (2026-11-26)

Added by `REVENUE_STREAM_REPORTING_AND_SOURCE_OF_TRUTH_AUDIT.md`. No financial defect was found; two design gaps need decisions.

| ID | Module | Severity | Status |
|---|---|---|---|
| REV-01 | Charges | Medium (design gap) | **Open: decision** |
| REV-02 | Payment allocation | Medium (design gap) | **Open: decision** |
| REV-03 | Billing (dev data) | — | **Not a defect** |

### REV-01: water and garbage have no category of their own

- **Finding:** they are recorded as Service, Shared or Other charges with a free-text description. The new reports recognise them by the words "water" and "garbage" (also "refuse" and "waste") in the description. A charge described differently, for example "Utilities", is counted under "Other service and shared charges", and a line naming both is never guessed.
- **Decision needed:** dedicated charge categories (WATER, GARBAGE) would make this exact. That is a schema and data decision (existing charges and invoice lines would keep their current category unless you approve re-labelling).

### REV-02: no rule splits a part-payment between an invoice's charges

- **Finding:** payments are allocated to whole invoices. For an invoice that mixes streams (for example rent plus water) and is part-paid or credited, the collected share of each stream is not defined. The reports show such invoices in a "not attributable" line instead of inventing a split, so totals still reconcile.
- **Decision needed:** a business rule (for example "service charges first", "oldest charge first" or "pro rata") would let every collected shilling be attributed. It is a financial policy; it needs your approval.

### REV-03: the dev management agreement shows no fee billed (Not a defect)

- **Finding:** the BKL-01 management agreement (10,000 a month since 1 Sep 2026) has no Management fee line. The November billing runs were issued with charge types "Rent" and "Service charge" only, so the fee has not been billed yet.
- **What to do:** run Generate Bills for "Management fee" for the months due. Months already billed are never billed twice.

---

## Revenue reports browser verification (2026-11-26)

Found by the browser run in `REVENUE_STREAM_REPORTING_AND_SOURCE_OF_TRUTH_AUDIT.md` §19 (test server, port 3300, `bakaal_test`, fictional data). **No figure was wrong**; all three are presentation findings. **None fixed** (verification only). Evidence: `~/Bakaal-browser-verification/2026-11-26-revenue-reports/`.

| ID | Module | Severity | Status |
|---|---|---|---|
| BBR-001 | Revenue reports (collection status) | Low | **Fixed** 2026-11-27 (with tests; browser-verified) |
| BBR-002 | Revenue reports (table layout) | Low | **Fixed** 2026-11-27 (browser-verified) |
| BBR-003 | Revenue reports (link column, totals row, export notes) | Cosmetic | **Fixed** 2026-11-27 (with tests; browser-verified) |
| BBR-004 | PDF summary block (all reports) | Cosmetic | **Open** (found 2026-11-27; not fixed) |

### BBR-001: an invoice with only a credit note is labelled "Part-paid"

- **Where:** Management Fee Revenue (and the Water and Garbage reports, which share the logic). Seen on INV-2026-000007 (Chege Owner, GVA-01, November fee 3,000; credit note 500; nothing collected).
- **Seen:** status **"Part-paid"**; collected 0.00, credited 500.00, still owed 2,500.00. The figures are right, but the word suggests money was received. The "Part-paid" collection-status filter also returns the row.
- **Expected:** a status that does not imply a payment, for example "Unpaid (credited)" or "Part-credited".
- **Cause:** `src/server/reports/revenue.ts:89` treats a credit like a payment when choosing "Part-paid" (`collected > 0 || credited > 0`).
- **Decision needed:** which word to show, and whether the "Part-paid" filter should include credit-only rows.
- **Evidence:** `shots/40-fees-all.png`; check RV-41 / RV-51.

### BBR-002: revenue detail tables are wider than their card

- **Where:** the Revenue Breakdown not-attributable table, and the detail tables of the Water, Garbage and Management Fee reports.
- **Seen:**
  - At 1440 px, the Status, Last payment and Payment reference columns need a sideways scroll inside the table.
  - Invoice numbers wrap over three lines ("INV-/2026-/000003").
  - The not-attributable table's last heading is cut ("Still owed (KE…").
  - At 390 px, only the first four columns show without swiping.
- **Not affected:** the page itself never overflows at 1440, 1100, 800 or 390 px, and the summary figures and exports are complete.
- **Evidence:** `shots/90-*-water.png`, `shots/10-revenue-all.png`, `shots/90-mobile-*.png`.

### BBR-003: smaller presentation points

1. In the stream tables, the link to the invoice is on the **billing-period date** rather than the invoice number (`src/app/(app)/reports/page.tsx:267`: the link goes on the first column after Property).
2. The totals row shows "—" in the Account, Unit, Status and Payment reference cells; blank would read more cleanly.
3. **PDF:**
   - the long section note is cut with "…";
   - long payment references are truncated ("RCT-2026-0000…").
4. **Excel:** the long note row runs past the last column.

- **Evidence:** `files/All-Properties_Water-Revenue_2026-11-26.pdf.png`, `files/Sunrise-Residency_Revenue-Breakdown_2026-11-26.xlsx.png`, `shots/20-water-all.png`.

---

## BBR fixes (2026-11-27)

Controlled fixing phase for BBR-001 to BBR-003 only. The descriptions above are kept as found.
- **Unchanged:** no invoice, payment, allocation, credit note, balance, billing rule or financial policy; REV-01 and REV-02 are unchanged.
- **Evidence:** `~/Bakaal-browser-verification/2026-11-27-bbr-fixes/` (`shots/`, `files/`, `renders/`, `variants/`, `results-bbr.json`).
- **Browser verification:** test server (port 3300, `bakaal_test`, fictional data), headless Chrome: **36 of 36 PASS**.

### BBR-001 fix: payments and credit notes kept apart

- **Cause:** the revenue status (`src/server/reports/revenue.ts`) chose "Part-paid" when *collected or credited* was above zero, so a credit note alone read as a payment. A payment plus a credit that settled the invoice read as "Credited".
- **Fix:**
  - One shared rule, `invoiceSettlement` in `src/server/ledger.ts`, from the invoice's verified allocations in force (reversed ones excluded), credit notes and balance:

    | Status | Meaning |
    |---|---|
    | **Paid** | settled by payments |
    | **Settled** | settled by payments and credit notes |
    | **Credited** | settled by credit notes, nothing paid |
    | **Part-paid** | money received, still owed |
    | **Partially credited** | credit note only, still owed |
    | **Unpaid** | nothing received or credited |
  - The revenue reports use it, and the Collection status filter offers all six plus Not attributable.
  - The existing three-way status (invoice list, filters, badges, billing CSV) is now *derived* from the same rule, so there is one source and **its results are unchanged** (a test compares it with the old formula over every combination).
- **Tests:**
  - `src/server/ledger.test.ts`: six statuses; old three-way status identical.
  - `src/server/revenue-reports.int.test.ts` (4 new, test database):
    - credit only gives Partially credited, or Credited when the credit covers the whole invoice;
    - the Part-paid filter no longer returns a credit-only invoice;
    - payment plus credit gives Settled, or Part-paid while something is still owed;
    - paid in full gives Paid; after a reversal the invoice is Unpaid again; a later part-payment gives Part-paid;
    - billed = collected + credited + owed in every case.
- **Browser:** BV-10 to BV-16 PASS. The original case (credit 500 on a 3,000 fee, nothing paid) now shows "Partially credited", collected 0.00, owed 2,500.00.
- **Remaining:** none. "Settled" and "Partially credited" are new labels in the revenue reports only.

### BBR-002 fix: tables usable at every width

- **Fix** (`src/app/(app)/reports/page.tsx`, `src/app/globals.css`, `src/lib/report-doc.ts`):
  - each table scrolls sideways inside its own frame (never the page), with a soft shadow at the edge where columns are hidden;
  - below 1024 px, a line says how many columns there are and that the table scrolls;
  - the frame is keyboard-focusable and labelled for screen readers;
  - invoice numbers, payment references, property codes, dates and amounts stay on one line;
  - the **invoice number stays pinned at the left** while the table scrolls, so every amount can be read against its invoice on a phone;
  - slightly tighter cell padding on phones.
- **Unchanged:** no column was removed or hidden, and every figure is the same.
- **Browser:** at 1440, 1100, 800 and 390 px, for Management Fee Revenue and Revenue Breakdown (BV-3*, BV-35*, BV-36*), all PASS:
  - no page-level overflow; tables stay inside the card; the last column can be reached;
  - invoice numbers and amounts are on one line; the invoice number stays visible after scrolling to the end;
  - totals, filters, exports and the property context are visible.
- **Remaining:** on a phone, three columns show before scrolling (pinned invoice included). That is the limit without removing columns.

### BBR-003 fix: link, totals row, PDF and Excel text

- **Link:** on the **invoice number** in the stream tables and the not-attributable table (a column hint, `link`); the date is plain text.
  - The link opens the invoice (BV-20, BV-21, BV-23).
  - Permissions and property checks are the invoice page's own, unchanged.
- **Totals row:** "Total" with the billed, collected and owed totals. Text cells are blank instead of "—" (BV-22).
- **PDF** (`src/server/reports/pdf.ts`):
  - text cells, column headings and notes **wrap onto more lines**, and the row grows, instead of being cut with "…";
  - amounts and dates never wrap (their columns are sized for them);
  - table headings still repeat on each page.
- **Excel** (`src/server/reports/xlsx.ts`):
  - a text column whose values are longer than the default width is widened to fit (up to 48 characters; longer values wrap in their cell);
  - a note longer than the table is merged across the table and wrapped;
  - a totals row always starts in column A. Apple's preview stopped showing a sheet at a totals row that started further right; the same files made before this phase showed it too (`variants/g-before-fix.xlsx.png`).
- **Unchanged output when the text fits:** a cell or note that fits is written exactly as before.
- **Proof (fixed-date baseline):**
  - every report was re-rendered with the new wrapping, widening and column-A cell switched off; that reproduces **every previous PDF and Excel fingerprint exactly** (16 of 16 reports);
  - so the only export change is text that used to be cut or overflow, now kept whole.
  - The baseline was re-recorded for that reason (previous file: `~/Bakaal-db-backups/2026-11-27_baseline-before-BBR-fixes/`).
- **Tests:**
  - `src/server/reports/export-wrap.test.ts` (5):
    - a long note and long references are kept whole, with no "…";
    - a long amount heading wraps;
    - text that fits is unchanged;
    - Excel merges and wraps a long note, and widens the reference column;
    - a sheet that fits is unchanged;
    - the totals row starts in column A.
  - The integration test checks the link column and the blank totals cells.
- **Browser:** BV-40 to BV-43 PASS. In all four revenue PDFs, no cell, heading or note is cut, the payment references are complete, and the figures are as on screen. In all four Excel files, notes are merged and wrapped and references fit.
- **Remaining:** the exports of the other reports changed in the same way (long text no longer cut); their figures are unchanged.

### BBR-004: the PDF summary value and its note can run into the next column (Cosmetic, Open)

- **Where:** the summary block at the top of every report PDF, three figures per line.
- **Seen:** Revenue Breakdown PDF (All properties): "KES 41,800.00 (Verified payments allocated, less reversals)" runs into "KES 50,600.00" beside it.
- **Cause:** existing code, not changed in this phase. The value is measured as regular text but drawn in bold, so a long value-plus-note is wider than measured.
- **Not fixed:** outside BBR-001 to BBR-003. A good fix wraps the note under the value (it should not be cut).
- **Evidence:** `renders/All-Properties_Revenue-Breakdown_2026-11-27.pdf.png`.

