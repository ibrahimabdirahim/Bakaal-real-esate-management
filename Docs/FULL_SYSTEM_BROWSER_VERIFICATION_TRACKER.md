# Full System Browser Verification Tracker

**Prepared:** 2026-11-26 · **Phase:** 1, browser verification preparation and documentation (no fixes, no implementation)
**Companion documents (unchanged):** `FULL_SYSTEM_END_TO_END_AUDIT_REPORT.md`, `FULL_SYSTEM_DEFECT_REGISTER.md`, `FULL_SYSTEM_AUDIT_CHECKLIST.md`.

> **Update 2026-11-26 (revenue reports):** the revenue items C9 and M7–M12 below were verified in a real browser (headless Chrome) on the **test server (port 3300, `bakaal_test`, fictional two-property data)**, not on dev 3001. Results: `REVENUE_STREAM_REPORTING_AND_SOURCE_OF_TRUTH_AUDIT.md` §19; evidence: `~/Bakaal-browser-verification/2026-11-26-revenue-reports/`. **All other items are still as described below.**
>
> **Status of this tracker (original preparation):** **no browser check has been performed yet.** This session has no browser tool: a search for one found none, the same as in the previous phases. Every item below is therefore **NOT TESTED** (or **BLOCKED** where it needs a decision or test data first). The "Automated evidence" column shows what the code audit already proved by unit, integration or HTTP tests. That is **not** browser evidence and does not make an item PASS.

## 1. Verification objectives

Compare the running application, as a person sees and uses it, against:
- the approved business rules;
- the multi-property context and isolation rules (the selected property is authoritative; **All properties is read-only**; property administration happens in its own context);
- the financial integrity rules;
- the audit report, defect register and checklist;
- the expected UI and workflow behaviour, including responsive layouts.

Record any difference as a BBR-xxx defect, **without fixing it in this phase**.

## 2. Environment (confirmed 2026-11-26, read only)

| Item | Value |
|---|---|
| Git | Branch `audit-fixes-2026-10-29`, head `c36b02c`; 89 modified and 68 untracked entries, nothing staged. Preserved |
| Running app (yours) | `npm run dev` on **port 3001**, using **`bakaal_dev`**: your working data. Not touched by me |
| Dev data | 4 properties: **BKL-01** Bakaal Tower (active, image, 5 units, 4 agreements, 5 invoices, 1 payment, 2 expenses, 1 work order); **22426272** tayo plaza (active, 1 unit, 1 agreement, 1 invoice); **EA-3224** tayo plaza (inactive, image, empty); **EA-4454** al haq plaza (active, image, empty) |
| Dev accounts | 2 staff accounts: an organization-wide **Administrator** (you) and an **Operations** user limited to BKL-01. **No property-limited administrator exists** |
| Safe test environment | `npm run build && npm run test:server` serves the production build on **port 3300** against **`bakaal_test`** (the script refuses any database not ending in `_test`). Accounts: the 5 `@manual.test` users (admin, auditor, finance, manager, operations; their password is the one you set when they were created). Currently **1 property** only |
| Production / Neon | Not accessed |
| Browser tool | **Not available in this session** |

## 3. Methodology

1. **Two environments, by risk:**
   - **Read-only checks: dev (3001)** with your own sign-in. Looking, filtering, switching property, generating reports, downloading PDF, Excel and CSV, opening print views. Switching property and downloading only add audit entries and a cookie; **no business record changes**.
   - **Checks that create or change records: the test server (3300)** on `bakaal_test` only. Registering units and accounts, agreements, billing, payments, allocation, reversal, expenses, work orders, move-out, uploads, staff accounts, property administration, and the All-properties refusals that need an attempted save. **Never on dev.**
2. **Before testing on 3300:**
   1. Run the automated suites first, because they empty the test database.
   2. Restore the 5 manual users.
   3. Prepare **fictional** multi-property fixtures: two properties (for example "Test Tower" TST-01 and "Test Plaza" TST-02), units, accounts, agreements and one month billed.
   4. Create a **property-limited test administrator** for FSA-01.

   These are test-database writes and **need your approval** (BLOCKED items below).
3. **Evidence per check:** a screenshot or the downloaded file, the URL, the property shown top-left, and the result. A check is **PASS** only with that evidence, **FAIL** gets a BBR id, and **NEEDS REVIEW** means it behaves as built but questionably.
4. **Order:** A → P as listed below. Stop and record a defect when something fails; do not fix it.

## 4. Module checklist

**Columns:**
- **Env:** `Dev-RO` (read-only on 3001) or `Test` (3300, test database).
- **Status:** NOT TESTED / PASS / FAIL / BLOCKED / NEEDS REVIEW.
- **Automated evidence:** prior non-browser proof; it does not count as PASS.

### A. Authentication and access

| # | Page | Verification item | Expected | Env | Status | Automated evidence | Defect | Notes |
|---|---|---|---|---|---|---|---|---|
| A1 | /login | Sign in, sign out | Dashboard after sign-in; sign-in page after sign-out; Back does not reopen private pages | Dev-RO | NOT TESTED | workflow | — | |
| A2 | Any private page | Unauthorized access | Without a session, redirected to sign-in | Dev-RO | NOT TESTED | workflow, smoke | — | Use a private window |
| A3 | /login | Lockout after failed attempts | Account or network blocked after the configured failures; the right password still refused while locked | Test | NOT TESTED | auth-lockout | — | Never on your own account |
| A4 | Role pages | Access denied by role | e.g. Operations cannot open financial reports or Users; /no-access page | Test | NOT TESTED | smoke (per role) | — | |
| A5 | /settings/users | **FSA-01:** property-limited administrator | Notice "Only administrators with access to every property can manage staff accounts."; no list, no reset | Test | **BLOCKED** | staff-administration tests, workflow | — | Needs a limited test administrator (approval) |
| A6 | /settings/users | Organization-wide administrator | List, create, change, reset available | Test | NOT TESTED | staff-administration tests | — | Do not reset real accounts on dev |
| A7 | Session | Session expiry, sign-in elsewhere | Expired session returns to sign-in with no data lost silently | Test | NOT TESTED | — | — | |

### B. Property selection and multi-property context

| # | Page | Verification item | Expected | Env | Status | Automated evidence | Defect | Notes |
|---|---|---|---|---|---|---|---|---|
| B1 | Top bar | Switcher lists the user's properties and All properties | 4 properties plus All for you; search works | Dev-RO | NOT TESTED | workflow | — | |
| B2 | Top-left | Identity of BKL-01, 22426272, EA-3224, EA-4454 | Each shows its own image or initials, name and code; "All properties · Portfolio" in All mode | Dev-RO | NOT TESTED | workflow (branding) | — | 22426272 has no image: initials "TP" |
| B3 | Any page | Switching changes the data, not only the label | Units, accounts, dashboard and reports change | Dev-RO | NOT TESTED | multi-property and context tests | — | |
| B4 | Any page | Refresh keeps the selection | Same property after F5 | Dev-RO | NOT TESTED | workflow | — | |
| B5 | Two tabs | Stale tab | Tab A shows the "selected property was changed in another tab" banner; saving from tab A refused | Test | NOT TESTED | workflow (server side) | — | Banner itself only visible in a browser |
| B6 | Record URL | Another property's record | Amber notice with "Switch to …"; edit refused until switched | Test | NOT TESTED | workflow | — | On dev: view only, do not edit |
| B7 | All mode | Read-only | Create pages show "Select a specific property to perform this action. All Properties mode is for viewing and reporting." with property buttons; record edits refused | Dev-RO (view) / Test (attempt) | NOT TESTED | context tests, workflow | — | |
| B8 | Lists, dropdowns | No cross-property leakage | Units, accounts and work-order choices show only the selected property's | Dev-RO | NOT TESTED | identity-exports, multi-property tests | — | |

### C. Dashboard

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| C1 | All properties: summary (Properties, Units, Occupied, Vacant) | Figures equal the comparison totals; retired units not counted | Dev-RO | NOT TESTED | portfolio-dashboard tests | — |
| C2 | Property comparison | One row per property with code and image; totals per currency; numbers right-aligned | Dev-RO | NOT TESTED | portfolio-dashboard tests | — |
| C3 | Outstanding balances | Total outstanding headline, past due in red, split and unallocated; links work | Dev-RO | NOT TESTED | portfolio-dashboard tests | — |
| C4 | Monthly collection | Verified less reversals; pending not counted; rate line shows billed | Dev-RO | NOT TESTED | probes, dashboard tests | — |
| C5 | Occupancy | % and make-up; per-property occupancy in the comparison | Dev-RO | NOT TESTED | dashboard tests | — |
| C6 | Period menu | Month, quarter, year and custom change the period cards only | Dev-RO | NOT TESTED | dashboard tests | — |
| C7 | Single property dashboard | Unchanged layout; property card with image | Dev-RO | NOT TESTED | workflow | — |
| C8 | All mode actions | Only View reports and Prepare reminders | Dev-RO | NOT TESTED | workflow | — |
| C9 | "By revenue stream" link on the collection card | Opens the Revenue Breakdown in the current context | Test | **PASS** (RV-02, `shots/02*.png`) | workflow | — |

### D. Units

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| D1 | List, search, filters, occupancy tabs | Only the selected property's units; property code shown in All mode | Dev-RO | NOT TESTED | workflow | — |
| D2 | Unit detail, history, readiness | Agreements, invoices, retirement record | Dev-RO | NOT TESTED | units tests | — |
| D3 | Register Unit & Account | "Recording in CODE · name"; Property field; block list of this property only; "Purchased Unit Managed by &lt;property&gt;" | Dev-RO (open only) / Test (save) | NOT TESTED | workflow | — |
| D4 | Same unit number in two properties | Allowed; refused twice in one property | Test | NOT TESTED | identity-exports tests | — |
| D5 | Vacancy from agreements | Occupied through the agreement end date; vacant from the next day; retired not counted | Test | NOT TESTED | occupancy tests | — |

### E. Accounts and tenants

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| E1 | List, search, filter tabs | "Purchased Units Managed by &lt;property&gt;" tab; only visible accounts | Dev-RO | NOT TESTED | workflow | — |
| E2 | Account detail, statement (print) | Statement header shows property or portfolio identity | Dev-RO | NOT TESTED | branding tests | — |
| E3 | Add Account | Property label; duplicate contact detection; saved in the selected property | Test | NOT TESTED | accounts tests | — |
| E4 | Edit and archive | Refused in All mode and for another property's account context | Test | NOT TESTED | context tests | — |

### F. Agreements

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| F1 | Detail: dates, rent, due day, grace, terms | As recorded; late fees are text terms only (not calculated) | Dev-RO | NOT TESTED | agreements tests | — |
| F2 | New agreement | Units and accounts of the selected property only; overlap refused | Test | NOT TESTED | agreements tests | — |
| F3 | End or cancel | A rental ends only through a move-out | Test | NOT TESTED | move-out tests | — |

### G. Move-out

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| G1 | Start, form, finalize | One form; finalizing ends the agreement on the date; the unit becomes vacant the next day | Test | NOT TESTED | move-out tests | — |
| G2 | Start twice | The same move-out opens; never a second | Test | NOT TESTED | probes | — |
| G3 | Readiness | Ready / Inspection pending / Maintenance required / Cleaning required | Test | NOT TESTED | move-out tests | — |
| G4 | Balances and history | Invoices kept; outstanding shown | Test | NOT TESTED | move-out tests | — |

### H. Billing and invoices

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| H1 | Generate Bills preview | "Recording in" banner; month, charge types, accounts; nothing billed twice | Dev-RO (preview only) | NOT TESTED | billing tests | — |
| H2 | Issue billing | Invoices for eligible agreements; repeating issues nothing new | Test | NOT TESTED | billing tests, probes | — |
| H3 | Manual invoice with Rent line | Billing month required; month then counts as billed | Test | NOT TESTED | integrity-manual-rent tests | — |
| H4 | Invoice view and print | Invoice's own property header; number, lines, balance | Dev-RO | NOT TESTED | branding tests | — |
| H5 | Carry-forward | Old invoices unchanged; balance includes unpaid months | Test | NOT TESTED | probes | — |

### I. Payments

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| I1 | List, detail, receipt (print) | Property shown; receipt header is the payment's property | Dev-RO | NOT TESTED | branding tests | — |
| I2 | Record payment | In the selected property; same reference refused; All mode refused | Test | NOT TESTED | probes, context tests | — |
| I3 | Verify, allocate, partial, over | Never above the payment or the invoice; the rest stays unallocated | Test | NOT TESTED | probes | — |
| I4 | Reverse | Allocations freed; balance returns | Test | NOT TESTED | probes | — |
| I5 | Double click on Save | Saved once | Test | NOT TESTED | form-guard tests, workflow | — |

### J. Expenses

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| J1 | List, detail | Property or "Organization"; shares shown | Dev-RO | NOT TESTED | multi-property tests | — |
| J2 | Property expense, submit, approve | Approval by another person; All mode refused | Test | NOT TESTED | expenses tests | — |
| J3 | Organization expense | Tick "Organization (head-office) expense" with a property selected; no property; shares must add up | Test | NOT TESTED | context tests | — |

### K. Maintenance

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| K1 | List, detail, filters | Selected property only | Dev-RO | NOT TESTED | maintenance tests | — |
| K2 | New work order, status, quote, expense link | Units of this property; status flow; costs | Test | NOT TESTED | maintenance tests | — |

### L. Staff and permissions

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| L1 | Staff directory, salaries, tasks | Selected property's staff only | Dev-RO | NOT TESTED | context tests | — |
| L2 | Add staff, task, salary payment | In the selected property; refused in All mode | Test | NOT TESTED | context tests | — |
| L3 | Users and property access | Organization-wide administrators only (FSA-01) | Test | **BLOCKED** | staff-administration tests | — |
| L4 | **FSA-01 side effect** (documented) | A property-limited administrator **cannot add staff even for their own property**; an organization-wide administrator must. Property-scoped staff management is **not** implemented in this phase | — | NEEDS REVIEW | — | — |

### M. Reports

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| M1 | Page layout and context strip | "Portfolio reporting" or "Reporting for CODE · name"; overview; sidebar card; wide layout | Dev-RO | NOT TESTED | workflow | — |
| M2 | Each of the 12 reports, both modes | Runs; statements ask for an account or unit | Dev-RO | NOT TESTED | workflow (all 12, both modes) | — |
| M3 | PDF | Header with image, name, code, address; running header; footer; file name `Property-Name_Report_date.pdf` | Dev-RO | NOT TESTED | identity and branding tests | — |
| M4 | Excel | Identity block and picture; data cells sortable | Dev-RO | NOT TESTED | branding tests | — |
| M5 | CSV (older report pages, billing CSV) | Identity lines then table; Property column in All mode | Dev-RO | NOT TESTED | workflow | — |
| M6 | Empty and error states | Clear messages; nothing generated without required inputs | Dev-RO | NOT TESTED | workflow | — |
| M7 | Revenue category and Revenue Breakdown (All and one property) | Four reports listed; streams, by property, not-attributable row; figures reconcile | Test | **PASS** (RV-03, RV-10–12, RV-62, `shots/03,10`) | revenue-reports tests | — |
| M8 | Management Fee, Water and Garbage Revenue reports | Figures and rows as expected; descriptions stated | Test | **PASS**: re-verified 2026-11-27 after the BBR fixes (BV-10–43, 36 of 36 PASS). *History: 2026-11-26 PASS for figures (RV-20–42), NEEDS REVIEW for the credit-only status wording and wide tables* | revenue-reports tests | BBR-001, BBR-002, BBR-003 (fixed) |
| M9 | Revenue filters, empty and error states | Account, status and period filters; value kept; empty and error messages | Test | **PASS** (RV-50–54, `shots/50,53,54`) | revenue-reports tests | — |
| M10 | Revenue reports after switching property | Only that property's rows; context strip | Test | **PASS** (RV-60–62, `shots/60,61`) | revenue-reports tests | — |
| M11 | Revenue PDF and Excel (4 reports) | File names; branded header; figures equal the screen; Property column in All | Test | **PASS** (RV-70–77, `files/`) | workflow, revenue-reports tests | BBR-003 (truncated note) |
| M12 | Revenue reconciliation with the dashboard; read-only in All mode | November billed = dashboard; no operational actions | Test | **PASS** (RV-80, RV-95, `shots/95`) | revenue-reports tests | — |

### N. Documents and downloads

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| N1 | Documents page, search | Only documents of records you can reach | Dev-RO | NOT TESTED | documents tests | — |
| N2 | Download | Opens; another property's document not reachable | Dev-RO | NOT TESTED | documents tests | — |
| N3 | Upload and remove | On records of the selected property only; refused in All mode | Test | NOT TESTED | documents and context tests | — |
| N4 | Missing file | Clear "file missing", never a broken page; images fall back to initials | Test | NOT TESTED | workflow | — |

### O. Property administration

| # | Verification item | Expected | Env | Status | Automated evidence | Defect |
|---|---|---|---|---|---|---|
| O1 | Properties list and page | Image, code, name; another property's page shows the mismatch notice and no edit forms | Dev-RO | NOT TESTED | workflow | — |
| O2 | Register property (sections, image) | Starts inactive; becomes selected | Test | NOT TESTED | workflow | — |
| O3 | Details, blocks, image (Save image), status | Only with that property selected; archive pre-checks | Test | NOT TESTED | context and logo tests | — |
| O4 | Possible duplicate EA-3224 (FSA-05) | Owner decides; **do not archive in this phase** | — | BLOCKED | — | — |

### P. Responsive layout

| # | Screen | Desktop (≥1280) | Laptop (1024–1279) | Tablet (768–1023) | Mobile (<768) | Status |
|---|---|---|---|---|---|---|
| P1 | Top bar, top-left identity, switcher | | | | | NOT TESTED |
| P2 | Navigation (sidebar or drawer) | | | | | NOT TESTED |
| P3 | Dashboard (property and All) | | | | | NOT TESTED |
| P4 | Units, Accounts, Agreements, Payments lists (tables) | | | | | NOT TESTED |
| P5 | Forms (Register Unit & Account, Payment, Expense) | | | | | NOT TESTED |
| P6 | Reports (sidebar from 768 px, picker below; tiles; export row) | Revenue and Water reports: no page overflow (Test) | same | same (sidebar) | picker shown (Test) | **PASS** for the revenue reports (RV-9*); other reports NOT TESTED; wide tables BBR-002 |

## 5. Verification status (counts)

| Status | Count |
|---|---|
| PASS | **8** (C9, M7, M8, M9, M10, M11, M12, P6 for the revenue reports), from 41 browser checks on 2026-11-26 and 36 on 2026-11-27. *2026-11-26: 7; M8 moved from NEEDS REVIEW to PASS after the BBR fixes* |
| FAIL | **0** |
| NEEDS REVIEW | 1 (L4, the documented FSA-01 side effect). *2026-11-26: 2, including M8* |
| BLOCKED | 3 (A5, L3: need a limited test administrator; O4: owner decision) |
| NOT TESTED | 69 original checklist items (C9 and M7–M12 were added for the revenue reports), plus 5 responsive screens × 4 widths and P6 for the non-revenue reports |

## 6. Defects found in this phase

- **Revenue reports run (2026-11-26):** BBR-001 (credit-only invoice shown as "Part-paid", Low), BBR-002 (detail tables wider than their card, Low), BBR-003 (link column, totals dashes, truncated notes in exports, Cosmetic). All are recorded in `FULL_SYSTEM_DEFECT_REGISTER.md`, none is fixed, and no figure was wrong.
- **BBR fixes (2026-11-27):** BBR-001, BBR-002 and BBR-003 are fixed and re-verified in the browser (36 of 36 PASS, test server). **BBR-004** was found during the re-verification (PDF summary value and note can run into the next column, Cosmetic) and is open.
- New defects continue from BBR-005. Existing defects (FSA-01 to FSA-09) stay in `FULL_SYSTEM_DEFECT_REGISTER.md`, unchanged.

## 7. Evidence

- **Revenue reports:** `~/Bakaal-browser-verification/2026-11-26-revenue-reports/`, containing `shots/`, `files/` and `results.json`.
- **BBR fixes re-verification (2026-11-27):** `~/Bakaal-browser-verification/2026-11-27-bbr-fixes/`, containing `shots/`, `files/`, `renders/`, `variants/` and `results-bbr.json`.
- For the remaining items: store screenshots and downloaded files under a folder of your choice (for example `~/Bakaal-browser-verification/2026-11-27/`, outside the repository) and reference them by file name in the Evidence column.

## 8. Blocked tests (and what unblocks them)

| Item | Needs |
|---|---|
| A5, L3 (FSA-01 in the browser) | Your approval to create a **property-limited test administrator in `bakaal_test`** (not dev), then sign in as it on port 3300 |
| All `Test` items involving two properties | Your approval to load **fictional two-property fixtures into `bakaal_test`** |
| O4 | Your decision on EA-3224 |

## 9. Tests not performed

All browser tests, because no browser tool was available. Nothing was attempted on dev that could change data.

## 10. Summary

- **Preparation is complete:** environment confirmed, safe split between dev (read-only) and the test server (anything that writes), 73 checklist items (plus the responsive matrix) with expected behaviour and the prior automated evidence, and blockers identified.
- **No browser verification has been performed yet.** No item is PASS, no defect has been found by browser, and the system is **not** claimed to be bug-free.
- **Next step:**
  1. Approve the test-database setup (§8).
  2. Then either connect a browser tool to a session, or follow this tracker yourself:
     - the `Dev-RO` items on port 3001;
     - the `Test` items on port 3300 (`npm run build && npm run test:server`).
