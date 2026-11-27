# BAKAAL Multi-Property — Phase 0b: Test Execution Report

**Date:** 2026-11-25 · **Baseline commit:** `c36b02c` · **Scope:** controlled re-run of the database-writing suites deferred in Phase 0, on the test database only.
All results below were observed in this phase [Run]. Nothing was re-run selectively to make it pass, and no existing assertion was changed.

---

## 1. Test environment verification (before any write)

| Check | Finding |
|---|---|
| Connection used by the suites | `TEST_DATABASE_URL` from `.env` (read without printing secrets) |
| Identity | Host `localhost:5432`, database **`bakaal_test`**, role `bakaal_dev`. The dev database is a separate database (`bakaal_dev`); the shadow is `bakaal_shadow` |
| Production / Neon | Not referenced by any test script. Neon strings live only in `.env.neon`, which only `scripts/neon.mjs` reads; no suite was run with it |
| Guards in code | `scripts/test-integration.mjs`, `test-workflow.mjs`, `test-smoke.mjs`, `test-storage-restart.mjs` and `test-server.mjs` all refuse a database whose name does not end in `_test`. `assertTestDatabase()` (`src/server/testing.ts`) also requires `BAKAAL_INTEGRATION=1` and a `_test` name |
| Reset procedure | `resetTestData()` truncates 24 tables (all business tables, `User`, `Session`, `Building`, `DocumentSequence`, `Document`) and removes `storage/test-documents/`. It **does not touch `AuditEvent`** (append-only by design). Used by every integration file and by the workflow test |
| Can the reset hit dev or production? | No: it runs only inside processes whose `DATABASE_URL` is the verified `_test` URL, and it asserts the name first |
| Isolation of servers | Workflow, smoke and storage tests start their own servers on ports 3100, 3200 and 3410 (all checked free beforehand). The dev server on 3001 is never touched |
| Manual users | 5 `@manual.test` users present (admin, auditor, finance, manager, operations); preserved by export and re-import (§2) |

## 2. Preservation procedure (executed)

| Step | Result |
|---|---|
| Before: count manual users and audit rows | 5 manual users, 9 users in total, **230,538** audit events |
| Before: export the manual users | `\copy` of the 5 rows to CSV (session scratchpad) |
| Before: full backup of `bakaal_test` | `pg_dump -Fc` (read-only), 10.7 MB, 26 table-data entries; restore-listed with `pg_restore -l` |
| Before: dev fingerprint | Hash of key dev counts plus `pg_stat_user_tables` insert/update/delete counters recorded |
| After: restore the manual users | `\copy` back; the re-exported CSV is **byte-identical** to the backup (`cmp`) |
| After: audit rows | **238,387** (+7,849 from the test runs); **none deleted**, design unchanged |
| After: dev unchanged | Fingerprint identical; write counters identical |
| After: integrity on the test database | `ALL INTEGRITY CHECKS PASSED` |

Note: the reset also removed the fictional presentation sample data previously seeded in `bakaal_test` ("Bakaal Residences (sample)"). This is expected for test data. It is held in the pre-run dump, and its seed script exists in the session scratchpad. It was not restored, because it is not needed by any suite.

## 3. Suites executed

### Run 1 — the deferred existing suites

| Suite | Result | Passed | Failed | Skipped | Warnings | Integrity after |
|---|---|---|---|---|---|---|
| Integration (`npm run test:integration`) | **Pass** | 38 files, **355** tests | 0 | 0 | 26 `pg` DeprecationWarning lines ("client.query() when the client is already executing a query"), one per test worker; already known (Phase 0 KD-09) | ✅ 23/23 |
| Workflow (`npm run test:workflow`) | **Pass** | **314** checks | 0 | 0 | none | ✅ 23/23 |
| Smoke (`npm run test:smoke`) | **Pass** | 5 roles × 59 page checks; links ADMIN 264/264, MANAGER 237/237, FINANCE 216/216, OPERATIONS 70/70, AUDITOR 197/197 | 0 | 0 | none | — |
| Storage restart (`npm run test:storage-restart`) | **Pass** | 6 checks (health s3 ok, upload, download, stop, same file after restart, removal) | 0 | 0 | none | ✅ 23/23 |

Duration of the integration run: 60.8 s. The build used by workflow, smoke and storage was the Phase 0 production build of the same commit.

### Run 2 — after adding the Phase 0b test-only files

| Suite | Result | Passed | Failed | Skipped | Notes |
|---|---|---|---|---|---|
| Unit (`npm test`) | **Pass** | 25 files, **140** tests (138 existing + 2 new) | 0 | 0 | New: property-filter check |
| Integration | **Pass** | 39 files, **358** tests (355 existing + 3 new) | 0 | 0 | New: fixed-date baseline; 27 known `pg` deprecation lines; 69.7 s |
| Lint, typecheck | **Pass** | — | — | — | New files included |
| Integrity, test database | **Pass** | 23/23 | — | — | — |

### Fixture and check reproducibility

| Item | Result |
|---|---|
| Baseline fixture: record once (`BASELINE_RECORD=1`), then compare twice | Compare runs: 3/3 and 3/3 passed (byte-level PDF and Excel fingerprints included) |
| Property-filter check: record once (`PFC_RECORD=1`), then compare twice | 2/2 and 2/2 passed |

## 4. Failures, skips and unexpected behaviour

- **Failures:** none in the final runs.
- **Skips:** none.
- **During fixture authoring (test code, not the application):**
  - **First attempt:** the fixture asked for a **July** billing preview, which the application correctly refused ("Future months cannot be billed in advance", an existing rule). The fixture now records that refusal as expected behaviour.
  - **Second attempt:** the fixture passed the Tenant Alpha and unit A-101 filters to every report, so the arrears report was filtered to one account and the invariant failed. The parameters were corrected to whole-building scope.
  - Neither was an application defect.
- **Application defects found:** none.

## 5. Limitations

- The pre-run dump and the manual-user CSV sit in the session scratchpad (temporary). The authoritative preservation is the restored rows themselves, verified byte-identical.
- Production was not tested (out of scope).
- The workflow, smoke and storage suites used the existing build of `c36b02c`. The new files are test-only and not part of the application bundle.
- The `pg` deprecation warnings remain (KD-09), informational only.
