# Multi-Property Browser Verification Report

> **Outcome:** the browser verification **could not be performed.** No item is marked PASS. This report documents the blockers, what was inspected without a browser, and what must happen before a real browser run. The owner chose this outcome when the blockers were presented: "Report blockers now".

### 1. Verification date

2026-11-25

### 2. Application environment

| Item | Observed |
|---|---|
| Application URL | http://localhost:3001 (development server) |
| Browser | **None available.** No browser tool (Claude in Chrome or the desktop app's browser) was connected to this session |
| Git branch | `audit-fixes-2026-10-29` |
| Working tree before verification | 47 modified (unstaged) entries, 36 untracked entries, **nothing staged** |
| Port 3001 | Listening (node, PID 33765). `GET /login` → 200. It was not restarted, stopped or touched |
| Documents | All five present: verification checklist, implementation report, user guide, decision register, production deployment guide |

### 3. Verification scope

Modules in scope:
- property switcher and portfolio dashboard;
- property management, staff access and security;
- cross-property isolation;
- payments and financial isolation;
- expenses and reports;
- single-property (BKL-01) compatibility;
- business-rule regression;
- the user interface.

**Modules actually verified in a browser:** none.

### 4. Blockers (why nothing could be verified)

1. **No browser.** This session has no browser automation tool, so the application could not be operated or seen in a browser.
2. **Signing in writes to the database.** A successful sign-in creates a `Session` row, updates the user's `lastLoginAt` and failed-login counter, and writes an `auth.login` audit event (see `src/server/auth/session.ts`). The rules forbid modifying database records, so signing in, even by the owner, was not done.
3. **Only one property exists in `bakaal_dev`** (BKL-01 · Bakaal Tower). Cross-property isolation, the switcher menu, All-properties totals and the comparison table across properties cannot show anything meaningful without a second property. Creating one is forbidden. With a single property, the switcher shows the property name and no menu.
4. **No credentials.** The dev users' passwords are not known to the verifier, and were deliberately not sought.

### 5. Results summary

| Status | Count |
|---|---|
| PASS | **0** |
| FAIL | **0** |
| NOT VERIFIED | **68** |
| SKIPPED | **7** (each row may group several forbidden actions) |

### 6. Detailed verification results

**Method for every NOT VERIFIED item:** not run, because there was no browser and no signed-in session.

**Supporting non-browser observation.** These do not count as PASS. Unauthenticated `GET` requests to `/`, `/properties`, `/units`, `/payments`, `/expenses` and `/reports` each returned **307 → /login**. Private pages are therefore not served without a session. This used no session and wrote nothing.

#### 6.1 Property switcher (§4)

| Item | Status | Reason |
|---|---|---|
| Switcher visible where expected | NOT VERIFIED | No browser or session |
| Available properties listed correctly | NOT VERIFIED | Also: only one property exists |
| Switching updates the visible context | NOT VERIFIED | Needs ≥2 properties |
| Selected property clearly indicated | NOT VERIFIED | No browser or session |
| Refresh preserves the context | NOT VERIFIED | No browser or session |
| All-properties mode | NOT VERIFIED | Single property: the menu is not shown |
| Context consistent across pages | NOT VERIFIED | No browser or session |
| Context not lost while navigating | NOT VERIFIED | No browser or session |

#### 6.2 Portfolio dashboard (§5)

| Item | Status | Reason |
|---|---|---|
| All-properties dashboard | NOT VERIFIED | Needs ≥2 properties and a session |
| Property comparison table | NOT VERIFIED | Same |
| Property-specific metrics | NOT VERIFIED | No browser or session |
| Portfolio totals | NOT VERIFIED | Needs ≥2 properties |
| Dashboard period filtering | NOT VERIFIED | No browser or session |
| Property context on the dashboard | NOT VERIFIED | No browser or session |
| Navigation into a property's dashboard | NOT VERIFIED | Needs ≥2 properties |
| Empty or unavailable data handling | NOT VERIFIED | No browser or session |

#### 6.3 Property management (§6)

| Item | Status | Reason |
|---|---|---|
| Properties list | NOT VERIFIED | No browser or session |
| Property details | NOT VERIFIED | No browser or session |
| Blocks display | NOT VERIFIED | No browser or session |
| Units of the property | NOT VERIFIED | No browser or session |
| Status display | NOT VERIFIED | No browser or session |
| Switcher relationship | NOT VERIFIED | No browser or session |
| Create a property | SKIPPED | Forbidden (creates a record) |
| Edit a property or add a block | SKIPPED | Forbidden |
| Change Active / Inactive / Archived | SKIPPED | Forbidden |

#### 6.4 Staff access and security (§7)

| Item | Status | Reason |
|---|---|---|
| Assigned staff see the permitted property | NOT VERIFIED | Needs a sign-in, which writes |
| Restricted access is limited | NOT VERIFIED | Needs ≥2 properties |
| Unauthorized records not exposed | NOT VERIFIED | Needs ≥2 properties |
| Restricted navigation exposes nothing | NOT VERIFIED | No browser or session |
| Cross-property access by URL rejected | NOT VERIFIED | Needs a record of another property |
| Change permissions or assignments to test | SKIPPED | Forbidden |
| Create a test user | SKIPPED | Forbidden |

**Accounts used:** none.

#### 6.5 Cross-property record isolation (§8)

Each of the following is **NOT VERIFIED**, because it needs ≥2 properties and a signed-in browser:

- units;
- tenants;
- accounts;
- agreements;
- payments;
- expenses;
- work orders;
- reports;
- account activity;
- no wrong-property records after switching.

#### 6.6 Payment and financial isolation (§9)

| Item | Status | Reason |
|---|---|---|
| Existing payment records and details | NOT VERIFIED | No browser or session |
| Account and property association | NOT VERIFIED | No browser or session |
| Existing allocation information | NOT VERIFIED | No browser or session |
| Cross-property allocation restriction | NOT VERIFIED | Needs ≥2 properties; testing it would mean submitting an allocation (forbidden) |
| Payment history, receipts | NOT VERIFIED | No browser or session |
| Create, approve, reverse, allocate or edit payments | SKIPPED | Forbidden |

#### 6.7 Expenses (§10)

| Item | Status | Reason |
|---|---|---|
| Property expense list and detail pages | NOT VERIFIED | No browser or session |
| Organization expenses and allocations | NOT VERIFIED | No browser or session; it is unknown whether any exist in dev |
| Property filters | NOT VERIFIED | No browser or session |
| Create, edit, approve or reject an expense, or submit an allocation | SKIPPED | Forbidden |

#### 6.8 Reports (§11)

| Item | Status | Reason |
|---|---|---|
| Property selection, filters | NOT VERIFIED | No browser or session |
| Property and all-property reports | NOT VERIFIED | All-property needs ≥2 properties |
| Account activity, financial reports | NOT VERIFIED | No browser or session |
| PDF export | NOT VERIFIED | No browser or session |
| Excel export | NOT VERIFIED | No browser or session |
| Export matches the selected property | NOT VERIFIED | No browser or session |

#### 6.9 Single-property compatibility, BKL-01 (§12)

Each of the following is **NOT VERIFIED** (no browser or session):

- existing units;
- accounts;
- agreements;
- billing information;
- payments;
- expenses;
- reports;
- navigation;
- business rules.

#### 6.10 User interface (§14)

Each of the following is **NOT VERIFIED** (no browser):

- desktop layout;
- sidebar;
- property selector;
- dashboard layout;
- tables and filters;
- navigation;
- error messages and empty states;
- responsive layout.

#### 6.11 Skipped by rule (summary)

These are counted under SKIPPED above:
- property create, edit and status changes;
- permission changes and user creation;
- every payment action;
- every expense action;
- billing;
- move-out actions;
- agreement changes.

### 7. Defects identified

**None.** No defect could be observed, because nothing was run in a browser. This is not evidence that there are no defects.

### 8. Security findings

- **Observed:** unauthenticated requests to private pages redirect to `/login` (HTTP only, not a browser test).
- **Not observed:** every property-isolation and authorization boundary. The only evidence so far is automated: integration tests on fictional two-property data in `bakaal_test`, reported in `MULTI_PROPERTY_FINAL_IMPLEMENTATION_REPORT.md`. By this assignment's rules that evidence cannot count as browser verification.

### 9. Business rule verification

**Verified in the browser:** none.

**Not verified:** every rule below.
- rent billing;
- carry-forward balances;
- invoice history;
- due dates;
- grace periods;
- late fees;
- partial payments;
- allocation;
- overpayments;
- shared expenses;
- move-out;
- unit readiness;
- agreement end dates;
- vacancy timing;
- archived-account behaviour.

(The automated suites, including the fixed-date baseline, reportedly pass. That evidence is outside this assignment's PASS criteria.)

### 10. User interface findings

None. Not inspected.

### 11. Production readiness assessment

There is **no browser evidence**. Every critical item (isolation, access control, financial isolation, the BKL-01 regression) is NOT VERIFIED. The application **cannot be called ready** on the basis of this verification.

### 12. Pending decisions

According to the decision register, **all of D1–D18 remain pending owner approval.** Each was implemented as a conservative default (see *Implementation status* in `MULTI_PROPERTY_DECISION_REGISTER.md`):
- **D9** (work-order overdue rule) is not built at all.
- **D4** is limited to KES and UTC+3.
- **D13** (second property) and **D14** (R2 storage) are open.

### 13. Production risks

| Area | Risk |
|---|---|
| Production migration | Migration `20261125200000_multi_property_foundation` has not been run on Neon. It needs the backup branch and dry run in the deployment guide. Its back-fill fixes the code `BKL-01` permanently (D1, D16) |
| Backup and restoration | The dev backup is restore-tested. A production backup and restore test have not been done |
| File storage | Production storage is still local and non-persistent. R2 is not configured (D14) |
| Currency | Many screens print "KES" literally. A second currency is unsafe until a display pass is done |
| Time zone | One time zone (East Africa Time) for every property |
| Invoice numbering | Global sequences (D2, pending) |
| Property access | Administrators organization-wide; other users granted BKL-01 only. Not seen in a browser |
| Data isolation / financial integrity | Covered by automated tests and database triggers only. Not seen in a browser |
| Unverified browser workflows | All of them (this report) |
| Uncommitted work | The whole implementation is uncommitted on the branch. Nothing protects it except the working tree |

### 14. Final recommendation

**NOT READY FOR STAGING**

No browser verification took place, so every critical multi-property behaviour is unverified in the real application. Before staging, one of the following has to happen:

**(a) Browser run on a throwaway copy.** Connect a browser tool, then work on a disposable copy of the test database that has two fictional properties and users limited to one property each. Signing in and creating records are acceptable there, because it is not `bakaal_dev`. Run every item above.

**(b) Browser run on `bakaal_dev`, with explicit permission.** The owner explicitly accepts the sign-in rows (session, last-login time, audit event) in `bakaal_dev`. That allows a read-only BKL-01 compatibility and UI run. The isolation items stay unverified until a second property exists somewhere safe.

### 15. Final protection check

| Check | Result |
|---|---|
| Application source files modified | No |
| Environment files modified | No |
| Database records modified | No (no sign-in; only unauthenticated GET requests, which redirect and write nothing) |
| Migrations run | No |
| Git commits, push, deploy | None |
| Port 3001 disturbed | No (same server, PID 33765, still listening) |
| Staged, unstaged and untracked changes preserved | Yes: unchanged apart from this new untracked file |
| Only new file | `Docs/MULTI_PROPERTY_BROWSER_VERIFICATION_REPORT.md` |
