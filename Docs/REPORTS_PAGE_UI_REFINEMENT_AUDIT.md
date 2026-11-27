# Reports Page UI Refinement Audit

**Date:** 2026-11-26 · **Branch:** `audit-fixes-2026-10-29` (working tree only; nothing committed, pushed or deployed)
**Scope:** the presentation of `/reports`. No report, calculation, filter rule, permission or property-context rule was changed.

*Note:* the request mentioned an attached screenshot of the current page. None reached me (only text), so the refinement is based on the page's code and the issues you described: the page is too narrow and leaves unused space, and its navigation, workspace and forms need clearer hierarchy.

## 1. Existing layout (before)

- **Header:** "Reports" and a one-line description. **Nothing said whose data** (a property or the portfolio).
- **Overview:** up to four figures (Billed this month, Received this month, Outstanding now, Occupancy today) in one strip. The explanation of the period sat at the very bottom of the page.
- **Navigation:** a 14rem plain list of report links by category, shown only on large screens (≥ 1024 px). Below that, one select box.
- **Workspace:** a card with the category, title, description, filters, Generate Report, Export PDF and Export Excel, then the results.
- **Width:** all pages share a 1440 px maximum, so on wide monitors the reports and their tables could not use the space.

## 2. Changes made

| Area | Change |
|---|---|
| Width | The Reports page opts in to a **1760 px** workspace (`data-wide-page`, with a `main:has([data-wide-page])` rule in `globals.css`). Every other page keeps 1440 px |
| Header and context | Unchanged title and description. A **context strip** under the header: in All properties the portfolio mark and "Portfolio reporting: **All properties (n)**: every property you can access; rows show their property where a row belongs to one". In a property: its image or mark and "Reporting for **CODE · name**". Read from the database |
| Overview | The same four figures with the same calculations, in larger, evenly spaced tiles (2 per row on phones and tablets, 4 on desktop). Its period and context ("Portfolio · 1 Nov – 26 Nov 2026 (month to date) and today…") are now at the top of the strip instead of the page bottom |
| Navigation | A white **sidebar card** shown from **tablet width (≥ 768 px)** instead of only desktop, sticky while scrolling. Categories have clear headings and separators. The active report has a blue left bar and tint; items have hover states; links to record pages keep their ↗ icon and say "opens its page". Phones keep the grouped select, now labelled "Report" |
| Workspace header | Category (in blue), a larger report title, the description, and a **context badge** (the property's code and name, or "All properties") |
| Filters | Up to three fields per row on laptops and four on wide screens. Generate Report and the exports sit on a separate row with an **Export** label. Exports stay disabled until a report is generated and while filters are changed (existing behaviour) |
| States | **Empty:** an icon with "Choose the filters and Generate Report." **Needs an input** (Tenant / Property statement): a blue info box with the existing message. **Error:** the red notice (unchanged). **Loading:** the existing "Generating…" spinner on the button |
| Results | Unchanged content. "Portfolio:" instead of "Property:" in All properties; applied filters as small chips; the report summary in a light panel |
| Occupancy figure | Shown with one decimal (e.g. 66.7%), as on the dashboard (it was rounded to a whole percent here). **Display only:** the calculation is unchanged |

## 3. Reports preserved

**All 12 catalog reports** are unchanged and in their existing categories:
- **Financial:** Tenant Statement, Property Statement, Collections Report, Arrears Report, Balances Owed Check, Rent Roll and Owner Charges;
- **Property:** Occupancy Report, Vacant Units Report, Property Grouping Report;
- **Management:** Month on Month Report, Year on Year Report;
- **Transactions and expenses:** Expenses Report.

**The record-page links are preserved as links:**
- Amounts Owed Ledger (Financial);
- Salary Payments (Transactions and expenses);
- Documents (Documents).

Each appears according to the user's permissions, exactly as before. No report was added, removed or renamed.

**Also unchanged:**
- filters and their required markers (Tenant Statement needs an account; Property Statement needs a unit; the dates);
- Generate Report, done as a bookmarkable link;
- PDF and Excel exports from the same calculation;
- the CSV exports on the older report pages;
- permissions;
- the 200-row screen limit with "Show all";
- the portfolio Property column;
- "All properties" being read-only (viewing and exporting still work).

## 4. Components modified

| File | Change |
|---|---|
| `src/app/(app)/reports/page.tsx` | Context strip, overview layout, sidebar card, workspace header with context badge, empty and needs states, filter chips, wide-page marker |
| `src/app/(app)/reports/report-filters.tsx` | Field grid; a separate action row with the Export label |
| `src/app/(app)/reports/report-picker.tsx` | Shown below 768 px only (the sidebar now starts at tablet width); visible label |
| `src/app/globals.css` | `main:has([data-wide-page]) { max-width: 1760px }` (opt-in, Reports only) |
| `scripts/workflow-test.mts` | +2 HTTP checks (§5) |

No server code, report calculation or export generator was changed.

## 5. Tests performed

**HTTP (workflow test, real production build, `bakaal_test`):**
- The Reports page shows its context: "portfolio" in All properties, the property's code in a property. It has the wide-page marker, the overview, the sidebar and the phone picker.
- **Every one of the 12 reports was opened and generated, both in All properties and in one property:**
  - each workspace renders;
  - 10 reports produce results;
  - Tenant Statement and Property Statement correctly ask for their account or unit instead of running without one.
- Earlier checks still pass:
  - the active report is marked;
  - all report titles are listed;
  - Generate Report and the empty-state wording;
  - the documents and ledger links;
  - the overview figures by role (a manager sees Occupancy but not the financial figures);
  - PDF and Excel downloads and their file names (property or All-Properties);
  - CSV exports with the property header;
  - collections CSV totals;
  - All-properties downloads.

**Suites:** typecheck, lint, unit, integration, build, workflow, smoke, storage restart, `db:check`.

## 6. Results (2026-11-26)

| Suite | Result |
|---|---|
| Typecheck / lint | Pass / Pass (0 problems) |
| Unit | **151 / 151** |
| Integration | **422 / 422** (44 files); fixed-date baseline unchanged |
| Build | Pass |
| Workflow (HTTP) | **Pass**, 349 checks |
| Smoke / storage restart | Pass / Pass |
| `db:check` on `bakaal_test` | All checks passed |
| `db:check` on `bakaal_dev` | 1 finding, **not caused by this work**: the manual-invoice rule reported in `ALL_PROPERTIES_DASHBOARD_SIMPLIFICATION_AUDIT.md` §9.1 (awaiting your decision) |

## 7. Known issues

1. **No screenshot was received;** if a specific part of your screenshot still looks wrong, send it again and I will compare.
2. The wide layout relies on the CSS `:has()` selector (current Chrome, Edge, Safari and Firefox). In an older browser the page simply keeps the standard 1440 px width.
3. The dev integrity finding above is open (separate decision).

## 8. Browser verification status

**Not performed:** this session has no browser tool. None of the layout was seen in a browser; the checks above use real HTTP responses, not rendering.

**Please check:**
1. Restart the dev server (`npm run dev:restart`), select **All properties** and open **Reports**:
   - the context strip says "Portfolio reporting";
   - the overview tiles;
   - the sidebar card on the left, with Tenant Statement highlighted by a blue bar;
   - the workspace uses the wide screen.
2. Choose an account and dates on **Tenant Statement**, press **Generate Report**, then **Export PDF** and **Export Excel**.
3. Open **Occupancy Report** in All properties: rows show the Property column.
4. Select one property: the strip and the badge show its code and name, and its figures change.
5. Resize to a tablet (the sidebar stays) and to a phone (the "Report" select replaces it; tiles show two per row).

## 9. Data integrity

- **Dev data:** no record was created, changed or deleted in `bakaal_dev` (read-only checks only).
- **Test data:** `bakaal_test` was used by the suites; the 5 manual users were restored (byte-identical).
- **Not changed:** no schema change, no calculation or business-rule change.
- **Not accessed:** production and Neon. Nothing was committed, pushed, merged or deployed, and no branch was switched.
