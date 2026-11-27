# Revenue Stream Reporting and Source-of-Truth Audit

**Date:** 2026-11-26 · **Branch:** `audit-fixes-2026-10-29` (working tree only; nothing committed, pushed or deployed)

## 1. Existing revenue architecture

**Billing:**
- **Agreements define what is billed** (`Agreement`, `AgreementCharge`):
  - rent on rental agreements;
  - a monthly **management fee** (`managementFeeAmount`) on management agreements;
  - approved charges (category Service charge, Shared charge or Other, each with a free-text description) on any agreement.
- **Generate Bills** (`issueBilling`) creates monthly invoices. The person issuing chooses the charge types to bill (Rent, Service, Shared, Management fee, Other). Each billed charge is recorded once per month in `BilledCharge` (unique), so nothing is billed twice.
- **Invoices** (`Invoice`, `InvoiceLine`) carry one line per charge, with its **category** (Rent, Management fee, Service charge, Shared charge, Other) and description.
- **Manual invoices** may also bill these categories; a Rent line needs a billing month.

**Collection and adjustments:**
- **Payments** (`Payment`) are recorded, then **verified**.
- **Verified payments are allocated to whole invoices** (`PaymentAllocation`), not to lines. Reversal ends the payment and its allocations. Money not yet allocated stays on the account.
- **Credit notes** reduce an invoice (adjustments).

**Balances:** an invoice's balance is its total less allocations in force less credit notes (`invoiceAsOf`). Every statement, balance, dashboard and report uses this rule.

## 2. Account categories investigated

These are from decision F29, unchanged:

| Account type (as shown) | Agreements | Billed |
|---|---|---|
| Rent-Paying Tenant | Rental | Rent; approved service, shared and other charges (e.g. water, garbage) |
| Purchased Unit Owner | Ownership record | Never rent; approved service, shared and other charges |
| Purchased Unit Managed by &lt;property&gt; | Ownership record **and** management agreement | **Management fee** (only if an agreed amount is entered; otherwise flagged, nothing billed); approved charges |

## 3. Management fee workflow

- **Defined:** a fixed monthly amount (`managementFeeAmount`) on the management agreement. It is not a percentage, and no other rule exists.
- **Billed:** by Generate Bills when "Management fee" is among the chosen charge types. Category **MANAGEMENT_FEE** lines, one per month.
- **Billed to the owner,** separately from any rent. **Not deducted from rent:** the system holds no owner funds or remittances.
- **Collected:** owner payments allocated to those invoices (partial payments supported; history kept).
- **Charged and earned:** the system invoices the fee monthly and has no separate "earned" (accrual) figure. The reports show **billed (charged), collected and still owed**, and say so; no earned figure is invented.

## 4. Water workflow

- **No category of its own** (REV-01). Water is an approved **Service, Shared or Other charge whose description names water** (in dev: "Water", "water"), billed monthly like any approved charge.
- **Meter readings** exist only in the move-out workflow; they do not drive billing.
- **Collected:** payments allocated to the invoices that carry water lines (see §9 for how the share is attributed).

## 5. Garbage workflow

The same as water: approved charges whose description names garbage ("Garbage", "Garbage collection"). The reports also recognise "refuse" and "waste". There are no fixed system-wide garbage rates: each agreement carries its own approved amount.

## 6. Where each revenue type was displayed before

| Revenue type | Dashboard | Account page and statement | Invoice | Payment | Reports |
|---|---|---|---|---|---|
| Management fees | In totals only | Agreement terms (fee); invoices in the statement (whole invoice) | **Line shown** (category) | Allocation to the whole invoice | Rent roll (agreed monthly fee, not billed or collected); no revenue report |
| Water | In totals only | Agreement charges; statement by invoice | **Line shown** | Whole invoice | **None** |
| Garbage | In totals only | Same as water | **Line shown** | Whole invoice | **None** |

## 7. Missing reporting identified

There was no report of billed, collected and still owed **by revenue stream** (rent, management fees, water, garbage), and no breakdown of revenue by stream and property.

## 8. Implementation

- **Engine (`src/server/reports/revenue.ts`):** `streamOf` gives the stream of each invoice line, and `streamLines` attributes each invoice's payments, credits and balance to its streams. Everything is computed from `loadReportData` (the same scoped records as every report), with no new tables and no stored totals.
- **Four new reports in the existing Reports workspace,** under a new **Revenue** category, with the existing filters, permissions (`reports.financial`), property context, portfolio Property column, and PDF and Excel exports:
  1. **Revenue Breakdown:**
     - total billed, collected, still owed, credited and collection rate;
     - **by revenue stream** (Rent, Management fees, Water, Garbage, Other service and shared charges);
     - **by property;**
     - the not-attributable invoices listed.
  2. **Management Fee Revenue:**
     - figures: fees billed, collected and still owed; credits; collection rate; accounts and units billed;
     - invoice by invoice: billing period, invoice, account, unit, fee, collected, still owed, status, last payment date, payment reference.
  3. **Water Revenue:** the same layout as management fees, plus the descriptions recognised.
  4. **Garbage Revenue:** the same as water.
- **Filters:** billing period (from and to), account, unit, and collection status (Paid, Part-paid, Unpaid, Credited, Not attributable); All properties or one property, as selected in the top bar.
- **Dashboard:** a **"By revenue stream"** link on the collection card (for roles with financial reports) opens the Revenue Breakdown. No new dashboard figures, to avoid clutter.

## 9. Source of truth for each figure

| Figure | Source | Rule |
|---|---|---|
| Billed (each stream) | Issued invoice lines (`InvoiceLine.category` + description) | Exact |
| Collected | `PaymentAllocation` in force (verified payments; reversals end them) | Attributed to a stream only where certain: the invoice has one stream; or it is **untouched** (nothing collected); or it is **paid in full without credits** (each line collected in full). Otherwise it is **not attributable** (REV-02) |
| Credited (adjustments) | `CreditNote` | Same attribution as collected |
| Still owed | Invoice balance (`invoiceAsOf`) | Same attribution |
| Period | Invoice billing month (`periodStart`, or issue date for manual invoices) | Collected and owed **as at today** |

**Never counted:**
- invoice amounts as collected;
- unverified (pending) payments;
- reversed payments;
- unallocated money (it is not revenue of any stream until applied);
- another property's records;
- expenses (the expense categories "Water" and "Garbage" are **costs**, and are not mixed in).

## 10. Changes to the Reports page

- A new **Revenue** category in the sidebar and the mobile picker, with the four reports.
- For revenue reports, the date filters read **"Billing period from / to"**.
- A new **"Collection status"** filter.
- Nothing else in the page changed.

## 11. Changes to dashboards and other pages

The only other change is the dashboard link ("By revenue stream"). Invoices already show their lines by category; statements already reconcile by invoice.

## 12. Exports

PDF and Excel come through the existing report download. Each carries:
- the property's (or portfolio's) branded header;
- the period and filters;
- the summary and detail tables;
- property-aware file names (e.g. `Bakaal-Tower_Water-Revenue_2026-11-26.pdf`, `All-Properties_Revenue-Breakdown_….xlsx`).

They match the screen because they come from the same calculation.

## 13. Performance

- The revenue reports reuse the single scoped load the other reports use (one pass in memory, no N+1 queries).
- The volume limitation is the existing one: lists and reports load all scoped records (FSA-06; database-side aggregation is recommended before many years of data).
- No caching was added: financial figures are always current.

## 14. Tests completed

- **`src/server/revenue-reports.int.test.ts` (9 tests, test database):**
  - stream recognition (water, garbage, both, other, management fee, rent);
  - before payment, everything billed is owed;
  - exact collection on a fully paid mixed invoice and on a part-paid single-stream (management fee) invoice; a part-paid mixed invoice reported as not attributable;
  - reversed, unverified and unallocated payments never count; a credit note is an adjustment;
  - property isolation and portfolio totals by property; the portfolio Property column;
  - filters (billing period, account, collection status);
  - **agrees with the dashboard** (billed this month, outstanding);
  - PDF and Excel exports;
  - refused to roles without financial reports.
- **Workflow (HTTP):**
  - the Revenue category lists the four reports;
  - every report, the new ones included, opens and generates in All properties and in one property;
  - revenue PDF and Excel downloads are named after the property or the portfolio.
- **Fixed-date baseline:** re-recorded **only to add the four new reports**. A comparison proves every existing report (including PDF and Excel bytes), the dashboard, balances, statements and billing previews are **identical**. The previous file (SHA-256 `cf9f68ef…cb40`) is kept in `~/Bakaal-db-backups/2026-11-26_phase0-baseline-before-revenue-reports/`.

## 15. Reconciliation results

- **On the fixed-date baseline data:** Revenue Breakdown billed 529,500 = collected 308,000 + still owed 211,500.
- **In the tests:**
  - stream totals plus the not-attributable line equal the invoices' payments, credits and balances;
  - billed for the month equals the dashboard's billed;
  - still owed across all periods equals the dashboard's outstanding;
  - the portfolio equals the sum of the properties.
- **On your dev data** (read only, all properties):

| Stream | Billed | Collected | Still owed |
|---|---|---|---|
| Rent | 50,000 | 0 | 50,000 |
| Water | 1,500 | 0 | 1,500 |
| Garbage | 1,000 | 0 | 1,000 |
| Other service and shared charges | 2,500 | 500 | 2,000 |
| Management fees | 0 | 0 | 0 |
| **Total** | **55,000** | **500** | **54,500** |

  Management fees are 0 because no management fee has been billed yet in dev (REV-03): the November runs billed Rent and Service charges only.

## 16. Remaining gaps

- **REV-01:** water and garbage are recognised by description; dedicated categories need your decision.
- **REV-02:** part-payments on invoices that mix streams cannot be split without an approved rule; they are shown as not attributable.
- **No "earned" management-fee figure:** the system does not keep accrual accounts.

## 17. Known limitations

- Collected and owed are **as at today** for the chosen billing period. Cash received in a period, by date, is the existing **Collections Report**.
- Volume and performance: FSA-06.
- **Browser verification:** done later the same day on the test server with fictional data; see §19. Your dev data on port 3001 was not checked in a browser.

## 18. Recommendations

1. Decide REV-01 (water and garbage categories) and REV-02 (a split rule for part-payments).
2. In dev, bill the management fee (Generate Bills → Management fee) for the months due.
3. ~~Verify the four reports in a browser~~: done on the test server (§19). Optionally look at them once on your own dev data (read only).

**Data safety:** no database schema or record was changed. Dev was only read; tests used `bakaal_test` (the 5 manual users were restored). Production and Neon were not accessed.

## 19. Browser Verification Results

**Date:** 2026-11-26 · **Type:** verification only; no code was changed and no defect was fixed.

### 19.1 Environment

| Item | Value |
|---|---|
| Application | Production build served by `npm run test:server` on **port 3300** |
| Database | **`bakaal_test`** only (the script refuses any other). Dev (`bakaal_dev`, port 3001) was **not used**; production and Neon were not accessed |
| Browser | Google Chrome (headless), driven by Playwright 1.63 from the npx cache; nothing was installed into the project |
| Sign-in | A test administrator with access to all properties, created in `bakaal_test` for this run |
| Data | Fictional, loaded into `bakaal_test` only. **Green Valley Apartments (GVA-01)** and **Sunrise Residency (SUN-02)**; three accounts (Amina Tenant and Chege Owner in GVA-01, Daudi Tenant in SUN-02); rent; a management fee (3,000 a month, Chege); water ("Water", "water") and garbage ("Garbage", "Garbage collection") charges; October and November billed. Payments: paid in full, part-paid, a part-paid mixed invoice, a credit note (500), a reversed payment (8,400) and unallocated money (500) |
| Evidence | `~/Bakaal-browser-verification/2026-11-26-revenue-reports/` (outside the repository): `shots/` (23 screenshots), `files/` (8 downloaded exports and 2 renders), `results.json` (every check with its actual values) |

The expected figures were worked out by hand from the fixture **before** reading the screen.

### 19.2 Results

| ID | Check | Result | Evidence |
|---|---|---|---|
| RV-00 | Sign in | PASS | `shots/00-dashboard-after-login.png` |
| RV-01 | Portfolio context after sign-in | PASS | — |
| RV-02 | Dashboard "By revenue stream" link opens the Revenue Breakdown and keeps the context (portfolio; GVA-01 after switching) | PASS (on re-check, see note) | `shots/02-dashboard-link-revenue.png`, `02b-dashboard-collection-card.png`, `02c-revenue-from-link-gva.png` |
| RV-03 | Revenue category lists the four reports; active report marked | PASS | `shots/03-reports-nav.png` |
| RV-10 | Revenue Breakdown, All properties, Oct–Nov: billed 86,400; collected 37,800; still owed 48,100; credited 500; rate 43.8% | PASS | `shots/10-revenue-all.png` |
| RV-11 | By stream: Rent 76,000 / 30,000 / 36,000; Management fees 6,000 / 1,000 / 4,500 (credited 500); Water 3,400 / 1,300 / 1,600; Garbage 1,000 / 500 / 300; not attributable: collected 5,000, owed 5,700 | PASS | same |
| RV-12 | By property: GVA-01 44,200 / 16,700 / 27,000 (credited 500); SUN-02 42,200 / 21,100 / 21,100 | PASS | same |
| RV-20 | Water Revenue, All: 3,400 / 1,300 / 1,600; rate 44.8%; 3 accounts; 500 on part-paid mixed invoices | PASS | `shots/20-water-all.png` |
| RV-21 | Water rows: 6 invoices with property code, status, last payment and reference | PASS | same |
| RV-22 | Water descriptions stated ("Water, water") | PASS | same |
| RV-30 | Garbage Revenue, All: 1,000 / 500 / 300; rate 62.5% | PASS | `shots/30-garbage-all.png` |
| RV-31 | Garbage descriptions stated ("Garbage, Garbage collection") | PASS | same |
| RV-40 | Management Fee Revenue, All: 6,000 / 1,000 / 4,500; credited 500 | PASS | `shots/40-fees-all.png` |
| RV-41 | Fee rows: October part-paid (1,000 collected, 2,000 owed); November credited (2,500 owed) | PASS (figures); status wording, see BBR-001 | same |
| RV-42 | Collection rate 1,000 ÷ 6,000 = 16.7% | PASS | same |
| RV-50 | Filter account Chege + status Unpaid → 0 rows; choice kept after Generate | PASS | `shots/50-filter-unpaid.png` |
| RV-51 | Filter status Part-paid → 2 fee rows | PASS | — |
| RV-52 | Billing period November only: water billed 1,700 | PASS | — |
| RV-53 | Empty state (no garbage billed in January) | PASS | `shots/53-empty.png` |
| RV-54 | Error state (start after end): "The start date is after the end date…" | PASS | `shots/54-error.png` |
| RV-60 | Switch to GVA-01: water 1,800 / 500 / 800; no Sunrise rows; context strip GVA-01 | PASS | `shots/60-water-gva.png` |
| RV-61 | Switch to SUN-02: water 1,600 / 800 / 800; Daudi only | PASS | `shots/61-water-sun.png` |
| RV-62 | SUN-02 Revenue Breakdown: 42,200 / 21,100 / 21,100 | PASS | — |
| RV-70 | Revenue Breakdown PDF (SUN-02): file name, branded header, period, figures as on screen | PASS | `files/Sunrise-Residency_Revenue-Breakdown_2026-11-26.pdf` |
| RV-71 | Revenue Breakdown Excel (SUN-02): identity block, figures stored as numbers | PASS | `files/…Revenue-Breakdown_2026-11-26.xlsx` (+ `.xlsx.png` render) |
| RV-72 | Water PDF (All): portfolio header, figures, Property column | PASS | `files/All-Properties_Water-Revenue_2026-11-26.pdf` (+ `.pdf.png` render) |
| RV-73 | Water Excel (All) | PASS | `files/All-Properties_Water-Revenue_2026-11-26.xlsx` |
| RV-74 | Garbage PDF (All) | PASS | `files/All-Properties_Garbage-Revenue_2026-11-26.pdf` |
| RV-75 | Garbage Excel (All) | PASS | `files/All-Properties_Garbage-Revenue_2026-11-26.xlsx` |
| RV-76 | Management Fee PDF (All) | PASS | `files/All-Properties_Management-Fee-Revenue_2026-11-26.pdf` |
| RV-77 | Management Fee Excel (All) | PASS | `files/All-Properties_Management-Fee-Revenue_2026-11-26.xlsx` |
| RV-80 | All properties: no operational actions on the reports page | PASS | — |
| RV-9dr, RV-9dw | Desktop 1440 px (revenue, water): no page overflow, sidebar, exports visible | PASS | `shots/90-desktop-*.png` |
| RV-9lr, RV-9lw | Laptop 1100 px | PASS | `shots/90-laptop-*.png` |
| RV-9tr, RV-9tw | Tablet 800 px (sidebar from 768 px) | PASS | `shots/90-tablet-*.png` |
| RV-9mr, RV-9mw | Mobile 390 px (report picker instead of sidebar) | PASS | `shots/90-mobile-*.png` |
| RV-95 | Reconciliation: November billed in the Revenue Breakdown (43,200) = dashboard comparison "Billed this month" total (43,200) | PASS | `shots/95-dashboard-all.png` |

**Note on RV-02:** the first run marked it FAIL because the check looked for the link before the streamed dashboard had finished loading (a timing problem in the check, not in the app). The re-check waited for the card: the link is visible, opens `/reports?report=revenue`, and keeps the context.

### 19.3 Counts

| Status | Count |
|---|---|
| PASS | **41** (all automated checks, RV-02 on re-check) |
| FAIL | **0** |
| NEEDS REVIEW | **3** visual findings, recorded as BBR-001 to BBR-003 (no wrong figure) |
| BLOCKED | **0** |
| NOT TESTED | Your dev data in a browser (by choice: the run used the test server); the reports signed in as a role without financial reports (covered by the integration test only) |

### 19.4 Reconciliation

- **Streams:** stream totals plus the not-attributable row equal the report totals. Collected: 30,000 + 1,000 + 1,300 + 500 + 5,000 = 37,800. Owed: 36,000 + 4,500 + 1,600 + 300 + 5,700 = 48,100. Billed is exact per stream: 76,000 + 6,000 + 3,400 + 1,000 = 86,400.
- **Properties:** GVA-01 + SUN-02 = the portfolio (44,200 + 42,200 = 86,400; 16,700 + 21,100 = 37,800). Each property's figures, shown after switching, equal its row in the portfolio report.
- **Billed vs collected vs owed:** billed 86,400 = collected 37,800 + credited 500 + owed 48,100.
- **Dashboard:** November billed equals the dashboard's comparison total (RV-95). The overview "Received this month" (38,300) is 37,800 allocated + 500 unallocated (Chege). The 8,400 reversed payment counts nowhere. This is consistent: the revenue reports count only allocated money, by design.
- **Exports:** every PDF and Excel figure checked equals the screen.

### 19.5 Findings (no wrong figures)

- **BBR-001 (Low):** a management-fee invoice with **only a credit note** and nothing collected shows the status **"Part-paid"** (Management Fee Revenue, November, INV-2026-000007). The figures are right (collected 0.00, credited 500, owed 2,500), but "Part-paid" suggests a payment. The "Part-paid" filter also returns it.
- **BBR-002 (Low, layout):** the detail tables are wider than their card at every width:
  - At 1440 px, the Status, Last payment and Payment reference columns need a sideways scroll inside the table.
  - Invoice numbers wrap over three lines.
  - The not-attributable table's last heading is cut ("Still owed (KE…").
  - On mobile only the first four columns show without swiping.

  The page itself never overflows.
- **BBR-003 (Cosmetic):**
  - In the stream tables, the link to the invoice sits on the billing-period date rather than the invoice number.
  - The totals row shows "—" in the text columns.
  - In the PDF, the long section note is cut with "…" and long payment references are truncated ("RCT-2026-0000…").
  - In Excel, the long note runs past the last column.

All three are in `FULL_SYSTEM_DEFECT_REGISTER.md`. **None was fixed in this phase.**

### 19.6 Remaining limitations

- REV-01 (water and garbage by description), REV-02 (part-paid mixed invoices not attributable), FSA-06 (volume) and FSA-07 (production file storage) are unchanged.
- This verification used fictional data on the test server. Your own dev data was not opened in a browser.
- The screen was read by an automated browser plus a visual review of screenshots and exports, not by a person clicking.
- Production was not checked.

## 20. Fixes to the browser findings (BBR-001 to BBR-003), 2026-11-27

Presentation fixes only. **No figure changed**: billed, collected, credited, still owed, allocations, balances, stream totals and property totals are the same, and REV-01 and REV-02 are untouched. The details are in `FULL_SYSTEM_DEFECT_REGISTER.md` ("BBR fixes").

| Defect | Fix |
|---|---|
| **BBR-001** status | One shared rule (`invoiceSettlement`, `src/server/ledger.ts`) separates money received from credit notes: **Paid, Settled** (payments and credits), **Credited** (credits only), **Part-paid** (money received), **Partially credited** (credit only, still owed), **Unpaid**. A credit note alone is never "Part-paid"; reversed payments are not money received. The Collection status filter lists the new statuses. The invoice list's three-way status is derived from the same rule and unchanged |
| **BBR-002** tables | Tables scroll sideways inside the card, never the page, with an edge shadow and, below 1024 px, a short hint. Identifiers, dates and amounts stay on one line. The invoice number stays pinned at the left while scrolling. No column removed |
| **BBR-003** presentation and exports | **Link:** on the invoice number. **Totals row:** blank text cells, no dashes. **PDF:** long cells, headings and notes wrap instead of being cut. **Excel:** long text columns widen; long notes are merged and wrapped inside the table; a totals row always starts in column A, so every viewer shows it |

**Verification:**
- **Tests:**
  - unit tests: 158 pass, including the six statuses and the export wrapping;
  - integration tests on the test database: 451 pass, including 4 new revenue tests for credit-only, partially credited, settled, reversed and part-paid invoices;
  - workflow test: 353 pass, 0 fail;
  - typecheck, lint and build pass.
- **Fixed-date baseline:** the dashboard, balances, statements, billing previews and every report's figures are identical.
  - The four revenue reports differ only by the link and no-wrap column hints and blank totals cells.
  - The export files changed only where text used to be cut or overflow. This is proven: with the new wrapping switched off, every previous file is reproduced byte for byte.
- **Browser (test server, fictional data):** 36 of 36 PASS, covering:
  - all six statuses and their filters;
  - the invoice link and totals row;
  - the four widths, with the pinned invoice column;
  - all four PDFs and Excel files.

**Remaining:** BBR-004 (Cosmetic, open): in the PDF summary block, a long value and note can run into the next column. It is existing code, not part of this phase. REV-01, REV-02, FSA-06 and FSA-07 are unchanged.
