# BAKAAL Multi-Property Prototype — Guide

**File:** `Docs/multi-property-prototype.html`. Open it in any modern browser (double-click); it needs no server, no install and no internet connection.
**Design source:** `Docs/MULTI_PROPERTY_ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md` (section numbers such as §12 below refer to it).
**Status:** design prototype for review (2026-11-25). It is **not** the BAKAAL application and does not change it.

## What it is

The prototype shows how the proposed multi-property BAKAAL could look and behave. It is a single self-contained HTML file: plain HTML, CSS and JavaScript, with no libraries, no network calls and no database. All data is **fictional and generated inside the page**. Nothing is saved, apart from two conveniences in your own browser: the last property you selected and the "view as" user.

A striped banner at the top of every screen says it is a prototype. **About this prototype** explains the data and the limits.

## Sample portfolio (fictional)

| Code | Property | Type | Structure | Currency | Status |
|---|---|---|---|---|---|
| BKL-01 | Bakaal Residences | Residential | Single building, no blocks (today's building as Property 1) | KES | Active |
| EST-02 | Riverside Estate | Residential | Blocks A, B and C | KES | Active |
| PLZ-03 | Kilimani Plaza | Mixed use | Shops, Offices, Apartments | KES | Active |
| NBO-04 | Westlands Offices | Commercial | Single building | **USD** | **Inactive** |

The sample also includes about 66 units, accounts and agreements, payments, expenses (including head-office expenses), work orders, move-outs, six system users with different property access, and service staff. **All amounts are illustrative**; they are not produced by BAKAAL's billing logic.

Three accounts deliberately span properties, to show the **global account** concept (§9):

- **Abdullahi Omar** owns units in BKL-01 and EST-02.
- **Daniel Otieno** moved from BKL-01 (ended agreement) to EST-02.
- **Sahal Traders** rents in BKL-01 and PLZ-03.

## Screens

| Screen | What it demonstrates |
|---|---|
| **Dashboard** | *All properties*: the portfolio dashboard (§7). Key figures, a financial overview **grouped by currency** (KES and USD never added together), vacant units by readiness, a property comparison chart and table, Needs attention prefixed by property code, and an operational overview. *One property*: today's dashboard scoped to that property. Period filter. |
| **Property switcher** (top bar) | All properties or one property, with search; inactive status shown; "Show archived"; persistence. Rows and chips throughout the app also switch context. |
| **Properties** | Register with status filters and search; "Add property" form (§5). |
| **Property page** | Tabs: Overview, Configuration (currency locked, time zone, policies as defaults), Blocks & units, Documents (new owner type), Lifecycle (deactivate and archive with pre-checks; archiving never deletes). |
| **Comparison** | Properties side by side on several metrics; monthly billed, collected and expenses-paid charts per property in native currency. |
| **Units & blocks** | Units grouped by property and block, with floor, type, occupancy, readiness, rent and outstanding. Filters (occupied, vacant, ready, needs work), block filter, search. |
| **Accounts** | Global accounts with the properties they appear in and their origin property. The account page shows **per-property balances**, an agreement history across properties, and payments. A notice appears when some linked properties are not accessible to the viewer (D5). |
| **Agreements** | Scoped list with type and ending filters. The agreement page shows its own property; if the context differs, a notice offers to switch (never silent). |
| **Billing** | *All properties*: "Choose a property to bill" (there is no portfolio-wide billing action) and read-only run history. *One property*: the unchanged *What to bill → Preview → Confirm* flow; confirming creates nothing in the prototype. |
| **Payments** | Scoped list with status, method and search filters. **Allocate…** shows the same-property rule: an invoice of another property is blocked (§9.4, §19.5). |
| **Expenses** | Property expenses with status filters, plus a separate **Head office (organization)** view marked *Proposed · D10*. |
| **Maintenance** | Status counts, a workload-by-property chart (portfolio mode), active, overdue and completed filters. Overdue uses target days per priority (*provisional · D9*). |
| **Move-outs** | Scoped list. The detail page shows the unchanged six-part single form, the record's own property, and what stays the same. |
| **Staff & access** | Users × properties access matrix (all, or assigned) with the five unchanged roles. **View as** lets you see the prototype as another user: the switcher, lists, dashboards and record pages follow that user's access, and records outside it show "Not available". Also service staff with a home property (D8). |
| **Reports** | Portfolio reports (Comparison and P&L cash view, marked *Proposed*; collections; readiness board) and property reports (tenant statement, property statement, occupancy, arrears, expenses, month on month), each with an explicit scope. Per-currency subtotals only. |
| **Settings** | Interactive **precedence**: pick an agreement and see which level supplies its due day (Agreement ▶ Property ▶ Organization ▶ review). Also Organization, Property and Agreement tabs. |
| **Architecture & plan** | Hierarchy (Organization → Property → optional Block → Unit, floors as an attribute), a relationship diagram, the database guards (proposed and unchanged), workflow diagrams, migration steps M1–M4, the phased roadmap, and the open decisions D1–D12 with the assumptions used here. |

## Things to try in a review

1. In the switcher, choose **All properties**, then search "river" and pick **EST-02**: every screen re-scopes and the context bar and breadcrumbs change.
2. In All properties, press **+ New agreement**: you are asked *In which property?* first. In the form, press **Try unit …** to see the cross-property refusal.
3. On **Payments**, press **Allocate…** on a payment by an account with invoices in two properties.
4. Open **Accounts → Abdullahi Omar** from different contexts.
5. In **Staff & access**, press **View as** for *Joy Mwangi* (EST-02 and NBO-04 only), then open the switcher, Dashboard and Reports. Try `#/property/BKL-01` to see "Not available".
6. In **Settings → Precedence**, change the agreement and watch which level applies.
7. Narrow the browser window, or open the file on a phone: the sidebar becomes a drawer and tables scroll inside their cards.

## Provisional assumptions (not approved decisions)

The prototype follows the plan's recommendations for the open decisions in §26. They are marked *Provisional* or *Proposed* in the screens:

| # | Assumption used in the prototype |
|---|---|
| D1 | Today's building appears as **BKL-01**, Residential |
| D2 | Global document numbers (INV-2026-…), property code shown beside them |
| D3 | Unit numbers unique per property |
| D4 | One USD property (NBO-04) shows currency grouping; no conversion |
| D5 | Accounts visible across properties; figures only for accessible ones |
| D6 | One payment per property (allocation across properties blocked) |
| D7 | Same role in every assigned property |
| D8 | One home property per service staff member (one shared example flagged) |
| D9 | Overdue = open longer than 1 / 3 / 7 / 14 days for Urgent / High / Medium / Low |
| D10 | Head-office costs shown as organization-level expenses |
| D11 | Inactive property still accepts payments; no billing runs |
| D12 | Only portfolio administrators create, archive and restore properties |

## Limitations

- Nothing is saved or calculated by real business logic: forms show "Prototype: nothing is saved", exports and uploads are not available, and figures are generated.
- Access control is simulated in the browser ("View as"). The real design enforces it on the server (§12.2).
- Blocks and floors are shown; creating them is a form only.
- Currency conversion, a global search box, per-property document numbering and per-property roles are not shown (they are future or undecided items in the plan).
- Dark mode follows the system setting; the design was reviewed mainly in light mode.

## Validation performed (2026-11-25)

The file was opened in headless Chrome. Every screen was visited in All-properties mode and in each property, as three different users (all properties, two properties, one property), at desktop (1440 px) and phone (390 px) width. That is 306 screen checks, with no JavaScript errors. A phone-width sweep (360 px) of every screen and tab found no horizontal page scrolling. The switcher search, context switching, create-in-portfolio prompt, cross-property guard, billing preview, allocation block, precedence resolver, "view as" access and "not available" behaviour were exercised by script and reviewed in screenshots.
