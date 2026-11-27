# BAKAAL Multi-Property — Phase 0 Completion Report

**Date:** 2026-11-25 · **Phase:** P0 Baseline and preservation · **Baseline commit:** `c36b02c`
> **Update 2026-11-25 (Phase 0b):** the three deferred items below are now done (DB-writing suites re-run, fixed-date fixtures, property-filter check) and the review checklist is finalized. Phase 0 is closed. See `MULTI_PROPERTY_PHASE_0B_COMPLETION_REPORT.md`.

**Status: COMPLETE WITHIN THE AUTHORIZED SCOPE. Three roadmap items are deferred to a short follow-up step ("P0b") because they require writing to the test database or adding test code, which this authorization excluded.**

---

## 1. What was done

| Task | Result | Evidence |
|---|---|---|
| Read the readiness package, architecture plan, prototype guide and roadmap/checklist P0 items | Done | — |
| Inspect architecture, schema, guards, migrations and every module listed in the brief | Done | `MULTI_PROPERTY_PHASE_0_BASELINE.md` §2–§5 |
| Migration status (local, read-only) | 13/13 applied on dev and test | Baseline §4 |
| Run the safe suites | Unit 138/138, lint, typecheck, Prisma validate, build, `db:check` 23/23 on dev and test, all pass | Regression baseline §1 |
| Read-only consistency check through the app's own services | All invariants hold on dev and test; 0 account disagreements | Regression baseline §4 |
| Signed-out API behaviour on the running dev server (GET, plus one refused POST) | As expected | Baseline §5.1 |
| Document suites not run, with reasons and the latest earlier results | Done | Regression baseline §2 |
| Existing defects and known issues | 10 recorded (KD-01…KD-10), none fixed | Regression baseline §5 |
| Business-rule preservation reference | 74 rules in 12 groups, each with its enforcement point and protecting tests | `MULTI_PROPERTY_PHASE_0_BUSINESS_RULE_PRESERVATION.md` |

## 2. Documents created

| Path | Content |
|---|---|
| `Docs/MULTI_PROPERTY_PHASE_0_BASELINE.md` | Environment, architecture, schema and guards, migrations, module behaviour, API behaviour, data snapshot |
| `Docs/MULTI_PROPERTY_PHASE_0_REGRESSION_BASELINE.md` | Tests run now, tests not run (why, and earlier results), unverified areas, read-only invariants and script, known defects |
| `Docs/MULTI_PROPERTY_PHASE_0_BUSINESS_RULE_PRESERVATION.md` | Rules BR-B, BR-P, BR-A, BR-G, BR-M, BR-O/BR-R, BR-W, BR-E, BR-S, BR-H, BR-D, BR-RP |
| `Docs/MULTI_PROPERTY_PHASE_0_COMPLETION_REPORT.md` | This report |

## 3. Baseline findings (summary)

- **System:** Next.js 16.4.6, Prisma 7.10.1, PostgreSQL 18, Node 24; 13 migrations; 41 permissions in 5 roles; 7 API and download routes, all session-protected; 63 build routes.
- **Behaviour:** billing, payments, balances, agreements, move-out, occupancy, readiness, maintenance, expenses, documents and reports work as documented. Their rules are listed in the preservation reference.
- **Consistency:** dashboard outstanding = Σ account balances = arrears outstanding on both local databases. The Balances Owed Check reports 0 disagreements. All 23 integrity rules pass.
- **New finding (KD-03):** the test reset does not clear the append-only audit table, so `bakaal_test` has accumulated 230,538 audit rows.
- **Open operational items unchanged:** production document storage is local (KD-01); Neon password rotation unconfirmed (KD-02).

## 4. Test results (exact)

| Run in Phase 0 | Result |
|---|---|
| Unit tests | 24 files, 138 passed, 0 failed, 0 skipped |
| Lint, typecheck | Pass |
| Prisma validate | Valid |
| Migration status, dev and test | Up to date (13) |
| Integrity, dev and test | 23/23 OK each |
| Build | Pass (49/49 static pages, 63 routes) |
| Read-only invariants | 4/4 checks pass; 13/13 accounts agree |
| Signed-out API checks | 8/8 as expected |

| Not run in Phase 0 (they write to `bakaal_test`) | Latest earlier result on identical code |
|---|---|
| Integration (38 files) | 355 passed |
| Workflow | 314 checks passed |
| Smoke | Passed |
| Storage restart | Passed |
| Migration diff (shadow database) | No difference |

No failures were observed. Nothing was fabricated: the "earlier" results come from runs on 2026-11-25 recorded in this project's session logs, on application code identical to `c36b02c`.

## 5. Unverified areas

- Production behaviour after the deploy, signed in (no production access in P0; no production test account).
- R2 storage in production (not configured).
- Performance beyond the local data sizes.
- KD-08 (form values after a refused save).
- The DB-writing suites in this phase (covered by earlier results only).

## 6. Risks carried forward

| Risk | Note |
|---|---|
| R-27 single-property regression | The baseline now exists, but the reference outputs are not yet stored as deterministic fixtures (deferred, §7) |
| R-23 document storage | KD-01 unchanged |
| Test-environment drift | KD-03 and KD-04: the growing audit table and manual users wiped by the suites |

## 7. Roadmap P0 completion criteria

| Roadmap / checklist item | Status |
|---|---|
| Baseline recorded (commit, migrations, test counts, `db:check`) | ✅ Done |
| Suites green | ✅ for the suites run now; ⚠ DB-writing suites rely on earlier same-day results |
| Reference outputs (reports on screen, PDF and Excel; dashboard; balances; statements) **stored as deterministic fixtures**, reproducible twice | ⚠ **Deferred**: needs a fixed-date seed in `bakaal_test` and fixture files in the test suite, i.e. writing to a database and adding test code, both excluded here. Partly covered by the read-only invariant baseline |
| Scope-lint test skeleton | ⚠ **Deferred**: adding a test file is a source-tree change, excluded here |
| Code review checklist adopted | ⚠ **Drafted below**; adoption (adding it to a PR template) needs a repository change |

**Proposed review checklist (draft):**
1. Every query on a property-scoped model has a property scope.
2. A new record's property comes from its parent record, never from the switcher alone.
3. No BR-… rule is changed, or the authorizing decision is named.
4. No existing test assertion is weakened.
5. Migrations are additive and compatible with old code.
6. `db:check` passes and new integrity rules are added where relevant.

### Verdict
Phase 0 **meets its documentation and verification criteria** and **partly meets** the roadmap's fixture criteria.

## 8. Can Phase 1 begin?

**Not yet.** Two things are needed first:

1. **Management decisions D1, D2, D3, D7, D16 and D17** recorded in `Docs/DECISIONS.md` (all are still pending).
2. **"P0b", a short authorized step**, to complete the deferred items:
   - re-run the integration, workflow, smoke and storage-restart suites as Phase 0 observations (this resets `bakaal_test`; restore the manual users afterwards);
   - add a fixed-date seed and store the reference outputs as test fixtures;
   - add the scope-lint test skeleton;
   - adopt the review checklist.

   Optionally, also address KD-03 in the test tooling only, if approved.

When both are done, Phase 1 can begin safely.

## 9. Safety confirmation (verified at the end of Phase 0)

| Check | Result |
|---|---|
| Application source, schema, migrations | Unchanged: `git status` shows no modified tracked files; HEAD `c36b02c` |
| Databases | Not modified. `db:check` runs `BEGIN READ ONLY`; `migrate status` is read-only; the invariant script ran with `default_transaction_read_only=on`, and a test write was refused |
| Git | No commit, push, merge, branch, stage, reset, clean or stash; staged count 0 |
| Production / Neon | Not accessed |
| Port 3001 | Dev server PID 6098 kept running and answered normally; only harmless GET requests and one refused POST were sent |
| Environment files | Not modified |
| Files created | Only the four Phase 0 documents in `Docs/`; working scripts and outputs are in the session scratchpad, outside the project |
| Build output | `npm run build` refreshed `.next/` (build output, git-ignored), as in every previous build; the dev server was unaffected |
