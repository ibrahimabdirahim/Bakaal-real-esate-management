# All Properties Dashboard Simplification Audit

**Date:** 2026-11-26 · **Branch:** `audit-fixes-2026-10-29` (working tree only; nothing committed, pushed or deployed)
**Scope:** the dashboard in **All properties** mode only. The single-property dashboard is unchanged. No calculation, business rule or record was changed.

## 1. Original dashboard structure (All properties)

1. **Portfolio card:** the "ALL" mark, "Portfolio · N properties", plus registered / to let or hold / occupied / vacant / retired unit counts.
2. **Property comparison:** per property: units, occupied, occupancy, billed this month, collected this month, outstanding, open work orders, status; a total row per currency.
3. **Unpaid Tenant Balance:** four equal tiles: billed before this month, billed this month, total outstanding (with past due as a note), unallocated verified payments. Buttons: Reminders, View balances.
4. **Monthly Payments:** collection-rate ring; rows Billed, Verified payments (net), reversed, Pending verification, Collection rate; a **Record payment** button.
5. **Occupancy:** ring; rows Occupied, Vacant, Units available to let or hold, Retired, occupied make-up; an **Add account** button.
6. Arrears overview; **More actions** (nine create and record shortcuts); Recent activity; Needs attention; Monthly expenses.

## 2. Duplicated information identified

Before removing anything, I checked where each figure comes from. Only figures from the same source were treated as duplicates.

| Figure | Shown in | Same calculation? | Decision |
|---|---|---|---|
| Units, occupied, vacant | Portfolio card, comparison totals, Occupancy card (three times) | **Yes**: today's agreements in force, retired units excluded (proved by test: totals = dashboard) | Shown once in the new **summary**; the comparison keeps them per property; the Occupancy card keeps the % and its make-up |
| Total outstanding | Comparison total row, Unpaid Balance card | **Yes**: the sum of the properties' outstanding = portfolio outstanding (test) | Kept in both, deliberately: the table's total row is part of the table. The balances card makes it the headline |
| Billed | Comparison ("this month"), Payments card ("Billed", **selected period**) | **Only when the period is this month**: the table is always the calendar month | The separate "Billed" row was removed from the portfolio Payments card. The period's billed amount is still shown, and linked, in the collection-rate line ("X paid towards Y billed in the period"), so nothing is lost for other periods |
| Collected | Comparison ("this month"), Payments card ("Verified payments (net)", selected period) | Same rule (verified, reversals netted, pending excluded); equal when the period is this month (test) | Kept in both: the table is per property and monthly; the card follows the chosen period |
| Create and record buttons | Payments card, Occupancy card, More actions | — | In All properties these only lead to the "select a property" prompt (read-only policy), so they were removed from the portfolio dashboard |

## 3. Changes made (All properties only)

1. **Portfolio summary** (new, replaces the portfolio card): one strip with the "All properties" identity and **four figures**, each a link:
   - **Properties** ("all active", or "n not active");
   - **Units** (to let or hold, noting retired units not counted);
   - **Occupied** (with occupancy %);
   - **Vacant**.

   The unit-count line of the old card is gone, since its figures were already shown elsewhere.
2. **Property comparison:** unchanged columns and figures. Numbers are right-aligned with tabular digits for scanning. The description says plainly that billed and collected are this calendar month and balances are today. It still totals per currency and never adds currencies.
3. **Outstanding balances** (renamed from "Unpaid Tenant Balance" in this mode):
   - **Total outstanding** is the large headline, with **past due** in red beneath it.
   - Billed before this month (still owed), billed this month (still owed) and unallocated verified payments sit beside it as supporting figures, each linked as before.
   - Reminders and View balances are unchanged.
4. **Monthly collection** (renamed from "Monthly Payments"):
   - unchanged: the collection-rate ring, verified payments (net), reversed in the period, **pending verification (not counted)** and the collection rate;
   - the period's billed amount appears once, in the rate line;
   - View is unchanged; Record payment is removed in this mode.
5. **Occupancy:**
   - unchanged: the ring (occupancy %), the "Occupancy" figure, the occupied make-up (rented / owner / managed…), and retired units shown as not counted;
   - occupied and vacant counts are no longer repeated (they are in the summary);
   - a note points to the per-property occupancy in the comparison;
   - View units is unchanged; Add account is removed in this mode.
6. **More actions** in All properties lists only **View reports** and **Prepare reminders**. These view or prepare; they record nothing.

**Unchanged:** the arrears overview, recent activity, needs attention (it includes open work orders), monthly expenses, the period menu, every link target, and the whole single-property dashboard.

## 4. Information retained

Every figure the old portfolio dashboard showed is still reachable:
- the per-property figures, in the comparison;
- the totals, in the summary, the comparison totals and the balances headline;
- the balance split and unallocated payments, in the balances card;
- verified, reversed and pending payments and the collection rate, in the collection card;
- the period's billed amount, in the rate line;
- occupancy %, make-up and retired units, in the occupancy card;
- the operational issues, in Needs attention and the comparison's open work orders.

## 5. Information moved or simplified

| Before | Now |
|---|---|
| Unit counts in the portfolio card | The summary (Units, Occupied, Vacant) |
| Occupied / Vacant / Available rows in the Occupancy card | The summary (portfolio mode) |
| "Billed" row in the Payments card | The rate line in the collection card (same figure, linked) |
| Four equal balance tiles | One headline (total and past due) plus three supporting tiles |
| Record payment, Add account, nine quick actions | Removed in All properties (they could only lead to the read-only prompt); View reports and Prepare reminders kept |

## 6. Files modified

| File | Change |
|---|---|
| `src/app/(app)/page.tsx` | `PortfolioSummary`; portfolio-mode variants of the comparison alignment, balances, collection and occupancy cards; view-only quick actions in All properties |
| `src/server/portfolio-dashboard.int.test.ts` (new) | Proves the figures shown once are the same numbers (4 tests) |
| `scripts/workflow-test.mts` | +2 HTTP checks: the sections' order and the four summary figures, and no recording actions in All properties |

No service, query, calculation or schema was changed.

## 7. Tests conducted

**Integration (`src/server/portfolio-dashboard.int.test.ts`, `bakaal_test`).** The fixture has two properties:
- property A: 2 let units, 1 vacant, 1 retired;
- property B: 1 let unit, 1 vacant;
- two months billed;
- payments: A verified, A verified then **reversed**, B verified, B **pending**.

It checks:
- summary units / occupied / vacant / retired = 5 / 3 / 2 / 1, and these equal the comparison totals; retired is not counted;
- total outstanding = the sum of each property's = the comparison total, and = billed before this month + billed this month;
- collected = verified less the reversal, with pending excluded (pending reported separately); this month's billed and collected equal the comparison totals;
- each comparison row equals that property's own dashboard.

**HTTP (workflow, production build, `bakaal_test`):**
- the All Properties dashboard shows summary → comparison → balances → collection → occupancy, in that order;
- the four summary figures, the balance headline, the comparison totals, View balances and Reminders are present;
- the old unit-count line is gone;
- there are no links to record payments, units, accounts or billing, and View reports is present.

**Regression:** typecheck, lint, unit, integration, build, workflow, smoke, storage restart, `db:check`.

## 8. Results (2026-11-26)

| Suite | Result |
|---|---|
| Typecheck / lint | Pass / Pass |
| Unit | **151 / 151** |
| Integration | **422 / 422** (44 files); fixed-date baseline unchanged |
| Build | Pass |
| Workflow (HTTP) | **Pass**, 347 checks |
| Smoke / storage restart | Pass / Pass |
| `db:check` on `bakaal_test` | All checks passed |
| `db:check` on `bakaal_dev` | **1 finding, not caused by this work** (§9.1) |

## 9. Remaining issues

1. **Integrity check false alarm in dev:** "billed-charge record without its invoice line (1)".
   - **What it is:** the manual invoice `INV-2026-000006` in tayo plaza (22426272), created in dev today at 16:08. It bills October rent and a shared charge.
   - **Why the check fires:** the manual-rent feature (commit fe4a99c, before multi-property) records the rent month as billed with source "agreement rent", so it can never be billed twice. The invoice's Rent line itself is a manual line. The integrity rule expects the line's source to match, and was never updated for manual rent.
   - **Assessment:** the data is consistent with the feature as designed; the **check** is out of date.
   - **Proposed fix (not applied; needs your approval):** let the rule accept a manual invoice whose single Rent line matches the billed month (same agreement, same period, same amount).
   - **Not touched.**
2. **Possible duplicate property in dev:** `EA-3224` "tayo plaza" (inactive, no address), registered today at 15:53, next to `22426272` "tayo plaza". It passed the duplicate check because the addresses differ. If it was a mistake, archive it (Properties → EA-3224 → status, with it selected). I did not touch it.
3. **Browser verification by a person is still needed** (none was performed: no browser tool in this session). Restart the dev server, select **All properties** and check:
   - the summary strip (four figures) at the top;
   - the comparison with right-aligned numbers;
   - "Outstanding balances" with the large total and past due;
   - "Monthly collection" without a separate Billed row;
   - occupancy with the % and its make-up;
   - "More actions" shows only View reports and Prepare reminders;
   - at phone width, the four figures wrap two per row and the comparison scrolls sideways;
   - then select one property: its dashboard looks exactly as before.

## 10. Data integrity and safety

- **Records:** no record was created, changed or deleted in `bakaal_dev` (read-only checks only). Its new properties, images and the manual invoice were made by you through the app.
- **Test database:** `bakaal_test` was used by the suites; the 5 manual users were restored (byte-identical).
- **Not changed:** no schema change, no calculation change, and the "All properties" read-only enforcement on the server is unchanged.
- **Not accessed:** production and Neon. Nothing was committed, pushed, merged or deployed, and no branch was switched.
