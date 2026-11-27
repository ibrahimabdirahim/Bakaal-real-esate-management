# BAKAAL Multi-Property — Phase 0b: Fixed-Date Baseline Fixtures

**Date:** 2026-11-25 · **Baseline commit:** `c36b02c` · **Status:** created, recorded, reproduced twice

## 1. Purpose

A deterministic, fictional, single-building data set and the full set of outputs the application produces from it today. Every multi-property phase must reproduce these outputs exactly while only one property exists (regression gate T-REG-02 in `MULTI_PROPERTY_TEST_STRATEGY.md`). The expected outputs **record current behaviour as it is**. Nothing was adjusted to look "right".

## 2. Inventory and locations (test-only files)

| File | Role |
|---|---|
| `src/server/__baseline__/phase0-seed.ts` | Builds the fixture through the application's own services on a fixed clock. Exports `FIXED_NOW`, `FIXED_TODAY`, `startFixedClock()`, `tick()`, `seedPhase0Baseline()` |
| `src/server/__baseline__/phase0-baseline.int.test.ts` | Runs the seed, collects the outputs, compares them with the expected file, and checks the invariants |
| `src/server/__baseline__/phase0-baseline.expected.json` | Recorded expected outputs (93 KB; SHA-256 `10959251d15225c7bd59c705ac619e23ea04eb1f1849be526a8c8ac66b9149d2` at recording) |

None of these files is imported by the application. They match the integration suite's pattern (`*.int.test.ts`), so the fixture runs with every `npm run test:integration`.

## 3. Fixed dates and clock

- **Fixed now:** 15 June 2026, 12:00 Nairobi (`Date.UTC(2026, 5, 15, 9, 0, 0)`), so the application's "today" is **2026-06-15**.
- Only `Date` is faked (`vi.useFakeTimers({ toFake: ["Date"] })`); timers stay real, so the database driver works.
- `tick()` advances the fake clock by one second before each service call, so successively created records never share a timestamp and orderings are stable.
- All business dates are explicit (agreement starts, payment received dates, move-out date, expense service months, paid dates).

## 4. Fixture content (fictional)

| Item | Detail |
|---|---|
| Building | "Baseline Building (fixture)", total units 8 |
| Users | fx-admin, fx-manager, fx-finance, fx-ops (no passwords usable) |
| Units | A-101, A-102, A-103 (1st floor), A-201, A-202 (2nd), A-203 (shop; vacant, Ready) |
| Tenant Alpha | Rental A-101 from 2026-01-01, rent KES 50,000 + water KES 1,500; Jan–Apr paid; May part-paid (KES 30,000); KES 5,000 overpayment unallocated; manual invoice "Key replacement" KES 2,500 (drafted by finance, issued by admin) |
| Tenant Beta | Rental A-102 from 2026-03-01, rent KES 30,000; Mar–Apr paid; May unpaid; **move-out finalized 2026-05-31**, unit Cleaning required |
| Tenant Gamma | Rental A-103 from **2026-04-16** (April is a part month, held for review), rent KES 40,000; credit note KES 10,000 on May; one pending, one rejected and one reversed payment |
| Owner Delta | Ownership A-201 with a shared security charge KES 2,000; all paid |
| Managed Epsilon | Ownership + management A-202, fee KES 6,000; nothing paid |
| Billing | Monthly runs January–June (June after the move-out) |
| Maintenance | One work order completed (linked repair expense), one open (common area) |
| Expenses | Water (paid), security (approved, unpaid), cleaning (submitted), repairs (paid, linked) |
| Staff | One caretaker; May salary approved and paid |

## 5. Outputs recorded (expected file sections)

| Section | Content |
|---|---|
| `today` | `2026-06-15` |
| `dashboard` | Full `dashboard(admin, "month")` result: money (billed, collected, outstanding, ageing, expenses, salaries, top arrears, monthly series), occupancy counts, pending and unallocated amounts, attention counts |
| `balances` | `accountBalance` for all five accounts |
| `statements` | `accountStatement` 2026-01-01 → 2026-06-15 for all five accounts |
| `reports` | All 12 catalogue reports (`tenant`, `property`, `collections`, `arrears`, `reconciliation`, `rentroll`, `occupancy`, `vacant`, `grouping`, `month`, `year`, `expenses`): the normalized document, plus the **SHA-256 of the PDF and of the Excel file** generated from it |
| `billingPreview` | Previews for May and June (already billed: shown as `ALREADY_INVOICED`), and the July refusal text "Future months cannot be billed in advance." |

Key expected values (amounts in cents):

| Figure | Value |
|---|---|
| Dashboard outstanding | 21,150,000 |
| Arrears total / not yet due / 1–30 / 31–60 / 61–90 / 90+ | 21,150,000 / 250,000 / 9,750,000 / 8,750,000 / 600,000 / 1,800,000 |
| Balances (outstanding; unallocated) | Alpha 7,550,000; 500,000 · Beta 3,000,000; 0 · Gamma 7,000,000; 0 · Delta 0; 0 · Epsilon 3,600,000; 0 |
| Balances Owed Check | 5 accounts, 0 not agreeing |
| Occupancy | 6 units in use, 4 occupied, 2 vacant |
| June preview | 0 invoices, 4 `ALREADY_INVOICED`, 1 ended agreement listed (Beta) |

Normalization removes only what differs between runs by design: random record ids (keys `id` or `…Id`/`…Ids`, and id-shaped strings, which become `<id>`). Dates come from the fixed clock and are kept.

**Invariants also asserted:**
- dashboard outstanding = Σ account balances = arrears outstanding;
- the Balances Owed Check has 0 disagreements.

## 6. Execution

| Action | Command |
|---|---|
| Compare (normal) | `npm run test:integration` (the whole suite), or one file: `DATABASE_URL=$TEST_DATABASE_URL BAKAAL_INTEGRATION=1 npx vitest run --config vitest.integration.config.mts src/server/__baseline__` |
| Record (deliberate only) | Same, with `BASELINE_RECORD=1`. Then **review the JSON diff**: any change means behaviour changed |

If the expected file is missing, the test fails rather than silently recording.

## 7. Reset and cleanup

- The test begins with `resetTestData()`, which, like every integration test, empties the test database apart from the audit log.
- Nothing else is needed. Afterwards, restore the manual users if you use them, as in the test execution report §2.

## 8. Database safety

- Runs only through the integration harness: a `_test` database name and `BAKAAL_INTEGRATION=1` are required (`assertTestDatabase()` at the top of the test).
- Uses only fictional names marked "(fixture)" and no real or production data.

## 9. Known limitations

- Each run resets the test database (shared behaviour of the integration suite).
- PDF and Excel are compared by hash. A change in a PDF or Excel library version, or in fonts, changes the hash without a business change. Then compare the `doc` section, which is the business content, and re-record deliberately.
- Report "generated at" text and month labels depend on the fixed clock and the `Africa/Nairobi` time zone; the fixture assumes the current single-time-zone behaviour.
- Coverage is one building and the services listed. Screens are covered by the workflow and smoke suites, not by this fixture.
- Re-recording is a human decision. The test cannot tell an intended change from a regression.
