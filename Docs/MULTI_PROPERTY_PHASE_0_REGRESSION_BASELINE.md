# BAKAAL Multi-Property — Phase 0: Regression Baseline

**Date:** 2026-11-25 · **Baseline commit:** `c36b02c` · Labels as in `MULTI_PROPERTY_PHASE_0_BASELINE.md`

This is the reference every multi-property phase must reproduce. Results are reported exactly as observed. Nothing was re-run to make it pass, and no assertion was changed.

---

## 1. Suites executed in Phase 0 [Run]

Chosen because they need no database, or access databases read-only only.

| # | Check | Command | Result | Passed | Failed | Skipped |
|---|---|---|---|---|---|---|
| 1 | Unit tests | `npm test` | **Pass** | 24 files / 138 tests | 0 | 0 |
| 2 | Lint | `npm run lint` | **Pass** (exit 0) | — | 0 | — |
| 3 | Typecheck | `npm run typecheck` | **Pass** (exit 0) | — | 0 | — |
| 4 | Prisma schema | `npx prisma validate` | **Valid** | — | — | — |
| 5 | Migration status, dev | `npx prisma migrate status` | 13 found, **up to date** | — | — | — |
| 6 | Migration status, test | same with the test URL | 13 found, **up to date** | — | — | — |
| 7 | Integrity, dev | `npm run db:check` (runs in `BEGIN READ ONLY`) | **ALL INTEGRITY CHECKS PASSED** | 23 / 23 rules | 0 | — |
| 8 | Integrity, test | `npm run db:check -- --test` | **ALL INTEGRITY CHECKS PASSED** | 23 / 23 rules | 0 | — |
| 9 | Production build | `npm run build` | **Pass**: compiled; 49/49 static pages; 63 routes | — | 0 | — |
| 10 | Read-only consistency check, dev and test | Script in §4 (connection forced read-only) | **Pass**: all cross-checks equal | 2 + 2 checks; Balances Owed Check 3/3 and 10/10 accounts agree | 0 | — |
| 11 | Signed-out API behaviour, dev server | `curl` GET requests (and one POST without origin) | **As expected** (see Baseline §5.1) | 8 / 8 | 0 | — |

The 23 integrity rules (all OK on dev and test):
1. invoice total differs from its lines;
2. payment over-allocated;
3. invoice paid or credited beyond its total;
4. active allocation on a payment that is not verified;
5. allocation to a draft invoice;
6. allocation across different accounts;
7. verified payment without a receipt number;
8. issued invoice without a number or issue date;
9. invoice unit or account differs from its agreement;
10. rent on an ownership or management agreement;
11. management fee outside a management agreement;
12. RENT line from a non-rental agreement;
13. MANAGEMENT_FEE line from a non-management agreement;
14. management agreement without an ownership record;
15. recurring charge billed twice in one month;
16. recurring invoice line without its billed-charge record;
17. billed-charge record without its invoice line;
18. agreement or charge on an archived account;
19. attached document whose record is missing;
20. move-out document with a category not used for move-outs;
21. document attached to or removed from a cancelled move-out after it was cancelled;
22. agreement in force or starting later on a retired unit;
23. paid expense that was never approved.

## 2. Suites not executed in Phase 0, and why

| Suite | Why not run now | Latest result on identical code [Prior run, 2026-11-25] |
|---|---|---|
| Integration (`npm run test:integration`, 38 files) | It **resets and writes** `bakaal_test` (`resetTestData` truncates tables; tests insert data). Phase 0 forbids modifying any database | **38 files, 355 tests passed** (release-readiness audit run, after the last application code change) |
| Workflow (`npm run test:workflow`) | Resets and seeds `bakaal_test`; starts its own server on port 3100 | **314 checks passed** ("WORKFLOW TEST PASSED") |
| Smoke (`npm run test:smoke`) | Needs the workflow data; server on port 3200 | **Passed**: every role's page checks and links ("SMOKE TEST PASSED") |
| Storage restart (`npm run test:storage-restart`) | Uploads through a test bucket and `bakaal_test` | **Passed** ("STORAGE RESTART TEST PASSED") |
| `prisma migrate diff` (schema vs migrations) | Applies migrations to the shadow database | **"No difference detected"** |

Why the prior results apply: between those runs and `c36b02c`, only documentation and `.node-version` changed. The application source is identical (confirmed by `git status`: no modified tracked files). They are still **not Phase 0 observations**. Re-running them is part of the first step that is authorized to write to `bakaal_test` (see the completion report, deferred items).

## 3. Not covered by any automated suite [Unverified]

- **Production behaviour** after the 2026-11-25 deploy. Only signed-out checks were done at that time; no signed-in production smoke has been run (no production test account).
- **R2 storage in production** (not configured).
- **Performance with more data** than the local seeds.
- **Form behaviour when a save is refused** (whether typed values survive) on New Agreement. Noted in the 2026-11-25 audit; not tested.

## 4. Read-only consistency check [Run]

Method:
- The application's own services are run against each local database.
- The connection string sets `options=-c default_transaction_read_only=on`, so PostgreSQL refuses every write.
- The script proves this first: `UPDATE "Building" … WHERE false` is refused (`writeAttemptRefused: true` on both databases).

| Figure | bakaal_dev | bakaal_test |
|---|---|---|
| Dashboard "Total outstanding" (cents) | 3,900,000 | 35,700,000 |
| Σ account balances (invoice balances) | 3,900,000 | 35,700,000 |
| Σ unallocated verified payments | 0 | 0 |
| Arrears report "Outstanding" | 3,900,000 | 35,700,000 |
| Arrears bands (1–30 / 31–60 / 61–90 / 90+) | 3,750,000 / 150,000 / 0 / 0 | 22,900,000 / 12,800,000 / 0 / 0 |
| Balances Owed Check: accounts / not agreeing | 3 / **0** | 10 / **0** |
| Occupancy report: units in use / occupied / vacant | 3 / 3 / 0 | 12 / 9 / 3 (75%) |
| **Check:** dashboard outstanding = Σ account balances | ✅ | ✅ |
| **Check:** arrears outstanding = dashboard outstanding | ✅ | ✅ |

These invariants are **data-independent**. They must stay true in every phase and, per property, after multi-property:
- dashboard outstanding = Σ account balances = arrears outstanding;
- the Balances Owed Check has 0 disagreements.

Script (kept here for reproducibility; it lives outside the application source):

```ts
// Run: DATABASE_URL="<url>?options=-c%20default_transaction_read_only%3Don" \
//      node --import ./scripts/register.mjs invariants.mts
import { db } from "@/server/db";
import { dashboard } from "@/server/services/reports";
import { runReport } from "@/server/reports/catalog";
import { accountBalance } from "@/server/services/finance";
const admin = { id: "phase0-readonly", email: "phase0@local", name: "Phase 0 read-only", role: "ADMIN" as const };
// 1. prove read-only: this UPDATE must fail
try { await db.$executeRaw`UPDATE "Building" SET "name" = "name" WHERE false`; throw new Error("NOT READ-ONLY"); } catch (e) { if (!/read-only/i.test(String(e))) throw e; }
// 2. figures
const d = await dashboard(admin, "month");
let sum = 0; for (const p of await db.party.findMany({ select: { id: true } })) sum += (await accountBalance(admin, p.id)).outstanding;
const arrears = await runReport(admin, "arrears", {});
const recon = await runReport(admin, "reconciliation", {});
// 3. invariants: d.money.outstanding === sum === arrears "Outstanding"; recon "Not agreeing" === 0
```

## 5. Existing defects and known issues (documented, not fixed)

| ID | Type | Description | Evidence | Impact | Owner phase |
|---|---|---|---|---|---|
| KD-01 | Deployment | Production document storage is **local**: files are lost on restart or deploy. R2 is not configured | `/api/health` `storageKind: local`; DEPLOYMENT.md | High for any production upload | D14, before P12 |
| KD-02 | Security / ops | Neon password rotation after the earlier exposure is **unconfirmed** | DEPLOYMENT.md §1a | Medium | Owner action |
| KD-03 | Test environment | `resetTestData` does not clear `AuditEvent` (append-only by design), so the test database's audit table grows with every run (**230,538 rows** now) | [Source] testing.ts truncate list; [Run] counts | Slower tests over time; no production impact | P0b / P2 (test tooling) |
| KD-04 | Test environment | Integration, workflow and smoke suites **wipe** `bakaal_test`, including the 5 `@manual.test` users and the presentation sample data; these are restored by hand | [Source], practice | Manual effort; risk of losing manual test data | Test tooling |
| KD-05 | UX wording | Add Account (owner or managed): heading says "Approved shared charges" while the category list also offers "Service charge" (allowed by F29) | 2026-11-25 audit | Low | Not multi-property |
| KD-06 | Design limitation | Work-order assignee is free text, not linked to staff records | [Source] | Workload reports by staff impossible | P9 (optional assignee staff) |
| KD-07 | Behaviour to confirm | An expense may be linked to a cancelled work order | [Source] | Probably intended (call-out fees) | Owner decision |
| KD-08 | Unverified UX | Typed values on New Agreement may clear after a refused save (React 19 form reset) | Not tested | Low | Test in P5 |
| KD-09 | Dependency warnings | `pg` warns that `sslmode=require` will change meaning in pg v9; and "client.query() while already executing" deprecation (observed in scripts using the pg adapter) | Console output 2026-11-25 | None today; future upgrade | Maintenance |
| KD-10 | Multi-property gaps | G-01…G-18 (single-building assumptions) | Readiness report §4 | Not defects for one building | P1–P11 |

No defect was fixed in Phase 0.

## 6. Behaviours future phases must reproduce

1. All suites in §1 and §2 pass with the same counts or more, without changing existing assertions.
2. The invariants in §4 hold on dev and test (and per property later).
3. The 23 integrity rules pass, with new rules added and none removed.
4. The signed-out API behaviour in Baseline §5.1 is unchanged.
5. The business rules in `MULTI_PROPERTY_PHASE_0_BUSINESS_RULE_PRESERVATION.md` hold.
