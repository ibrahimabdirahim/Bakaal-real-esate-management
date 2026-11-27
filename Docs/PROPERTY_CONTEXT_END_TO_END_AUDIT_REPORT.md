# Property Context End-to-End Audit Report

**Date:** 2026-11-26 · **Branch:** `audit-fixes-2026-10-29` (working tree only; nothing committed, pushed or deployed)
**Scope:** every module, page, form, server action, API route, report, export and print view, for how the selected property is resolved, propagated, enforced and shown.

## 1. Executive summary

**Starting point:** you reported that *Units & Accounts → Register Unit* in tayo plaza might still carry Bakaal Tower's context.

**What the audit found on that page:** it was already using tayo plaza on the server. Its only property field read "Building: tayo plaza" from the selected property, and the save registers into the selected property after validating it. The dev database confirms nothing was ever registered into the wrong property:
- tayo plaza has 0 units, accounts and agreements;
- all of Bakaal Tower's records are in BKL-01;
- the one tayo plaza profile change (capacity set to 40) touched tayo plaza only.

The page did, however, give the user nothing to confirm *which* property it was working in (no code, no mark, no banner), and blocks could not be chosen.

**What the audit found elsewhere:** one **critical** gap that could make data land in the wrong property, and four smaller issues. All are now fixed:

1. **Critical: the selected property was not authoritative for work on records.** Changing a record, or creating a record under a parent (unit, staff member, work order, payment allocation), was checked only against the properties the user *may reach*, not against the one *selected*.
   - A user with access to both properties, working in tayo plaza, could open a Bakaal Tower record by link, browser history or another tab and change it, or create, for example, an agreement on a Bakaal Tower unit. It would succeed silently.
   - The stale-form guard did not catch this, because the page itself had been rendered in the tayo plaza context.
2. **Reminder notices mixed properties.** In "All properties", an account owing money in two properties received **one** reminder mixing both properties' invoices, signed "Bakaal Real Estate".
3. **Create pages did not state the working property.** Register Unit, Add Account, New Agreement, Record Payment, Record Expense, Manual Invoice, New Work Order, New Staff Member, Salary Payment and Generate Bills did not say which property the new record would belong to.
4. **Register Unit could not place a unit in a block** of the selected property.
5. **Other tabs went stale silently.** A tab left open on Bakaal Tower after another tab switched to tayo plaza went on showing Bakaal Tower's page without notice. Its saves were already refused, but the user was not told why.

**Final status: PASS WITH FINDINGS — REMAINING ISSUES DOCUMENTED** (see §15–§17). The main remaining item is that no person has verified this in a browser.

## 2. Root cause of the property context issue

**Resolving the context is sound:** one source, validated on every request.

**Enforcing it was incomplete.** Since the first multi-property pass, every record operation called `requireRecordAccess` / `requirePropertyAccess`, which answers "may this user reach the record's property?". That is the right question for users limited to one property. For users who may reach several properties, the question that matters is "is this the property they are working in?", and nothing asked it.

**Fix:** a single function, `requireWorkingProperty(actor, propertyId)`, now asks both questions:
- **Cannot reach the property:** "not found" (existence not revealed).
- **Can reach it but it is not selected:** refused with the property's name ("This belongs to BKL-01 · Bakaal Tower, not to the property selected in the top bar. Switch to BKL-01 · Bakaal Tower first if you mean to change it; nothing was saved.").
- **"All properties":** allowed; this is organization-wide staff working across the portfolio by choice.
- **Scripts and tests** (no session context): unchanged.

`requireRecordAccess` now uses it, so all 40 existing record checks (units, agreements, charges, invoices, credit notes, payments, allocations, expenses, work orders, quotes, staff, tasks, move-outs, billing runs, policies and blocks) enforce the selected property at once. So do the six places where a new record takes its property from a parent:
- agreement from its unit;
- manual invoice from its unit;
- work order from its unit;
- expense from its work order or staff member;
- task from its staff member;
- salary payment from its staff member.

## 3. Property-context architecture (as audited)

| Question | Answer |
|---|---|
| Source of the selected property | The `bakaal_property` cookie (httpOnly, `sameSite=lax`, one per browser), set only by the switcher's server action after checking the choice against the user's accessible properties |
| Validation | On **every** request in `getActor` (`src/server/auth/session.ts`). A cookie naming a property the user cannot reach, or a deleted one, is ignored. A user with exactly one non-archived property works in it; otherwise "All properties". Tested over HTTP with a forged cookie |
| Server components | `requirePage` → `getActor` → `actor.propertyId` (property id, or `null` for All). Every service scopes with `propertyWhere` / `relationWhere` / `accountWhere` |
| Client components | Receive data from server components. `PropertyContextProvider` (layout) gives forms and the account lookup the page's context |
| API routes | Each calls `getActor` and the same services: reports, exports, documents, account context, property logo, session property |
| Server actions | `runAction(fn, form)`: refuses a form whose `__propertyContext` differs from the current context (stale-form guard), then the service checks the record's property (§2) |
| Forms' property | **Never from the form.** New records take the selected property (`getBuilding(actor)` = `currentProperty`, refused in All mode) or their parent's property (now required to be the selected one) |
| Redirects | `finish()` revalidates and redirects. The cookie is unchanged, so the context survives redirects |
| Refresh | Reads the cookie again: same validated context; never reverts to a default |
| Multiple tabs | One cookie per browser, so switching in one tab changes the context for all. Other tabs are now told at once (BroadcastChannel) or on focus (`/api/session/property`) and show a reload banner; their saves are refused (stale-form guard) |
| Caching | No client data cache library. Pages render dynamically per request (`next.config.ts`: cache components off; money pages never cached). Actions call `revalidatePath("/", "layout")`. Browser back/forward can show an old page from history; saving from it is refused |
| Default-property use | `findBuilding()` without an actor (= first property) remains only in three "does any property exist yet" guards, the scripts/tests fallback, and the audit-history attribution of pre-migration events. **None decides where data goes** |
| Hard-coded property identity | **None.** Every "BAKAAL" in the code is the platform or company brand, e.g. "Managed by BAKAAL" means the company manages an owner's unit, which is a business term. Property identity is always read from the property record |

## 4. Modules audited

| Module | Audited | Result |
|---|---|---|
| Dashboard | Name, code, image, metrics, rent, collections, arrears, occupancy, maintenance, expenses, recent activity, period filters | Scoped by property (first pass); identity card with image (branding pass). OK |
| Units & Accounts | Register Unit & Account, Add Account, account types, unit details, blocks, unit types, edit, profile, history, statements, occupancy, retirement, readiness | **Register Unit: working-property banner, property code, block choice added.** Record work enforced (§2). Unit types are organization-wide by design |
| Agreements / move-in / move-out | Create, end, cancel, charges, move-out lifecycle, readiness | Enforced (§2): agreement on another property's unit refused |
| Financials | Billing, invoices, manual invoices, credit notes, payments, verification, allocation, reversal, balances, arrears, statements, expenses, approvals, organization expenses and shares | Enforced (§2): allocation, verification and reversal of another property's payment refused while it is not selected. Payment recording stays in the selected property, for an account visible there. **Calculations untouched** |
| Maintenance | Work orders, quotes, status changes, expenses from work orders | Enforced (§2) |
| Staff & Tasks | Staff, salaries, tasks, user property access | Enforced (§2). User access is managed in Settings → User Management (first pass) |
| Reports | All 12 catalog reports, older report pages, statements, previews, filters | Scoped and identified (earlier passes); re-verified by tests in this pass |
| Documents and downloads | PDF, Excel, CSV, print (invoice, receipt, statement), document files | Identity from the database (earlier passes). Document files reached only through their owner record's property |
| Communication | Messages (arrears reminders) | **Fixed:** one reminder per account *and property*, signed by that property. The system sends no e-mail or SMS (no provider approved) |
| Settings | Property profile, properties, blocks, status, image, users, roles, access, audit log | Property profile edits the selected property (verified in dev: the 10:51 change touched tayo plaza only). Properties pages are addressed by explicit id (organization-level administration) |
| Navigation and UI | Sidebar, headers, switcher, record pages, create pages, quick actions, redirects | **Added:** other-property notice on record pages; working-property banner on create pages; stale-tab banner |

## 5. Frontend issues

- **Create pages did not show the working property.** Fixed: a `WorkingPropertyBanner` ("Recording in CODE · name", with its image or mark and a warning if inactive) on Register Unit & Account, Add Account, New Agreement, Record Payment, Record Expense (organization wording in All mode), Manual Invoice, New Work Order, New Staff Member, Salary Payment and Generate Bills.
- **Register Unit:** "Building: name" is now "Property: CODE · name". A **Block** select lists only the selected property's active blocks. The summary and review show the property and block.
- **Record pages of another property** (unit, invoice, payment, agreement, expense, work order, move-out, staff member) now show "This record belongs to X, but Y is selected", with **Switch to X**. The switch keeps you on the same record.
- **Stale tabs:** `PropertyContextWatcher` shows a reload banner as soon as the context changes elsewhere.

## 6. Backend issues

- **Critical:** the selected property was not enforced for record work and parent-derived creations (§2). Fixed centrally.
- **Notices** grouped by account across properties. Fixed (`groupReminders`, unit-tested).
- **New read-only endpoint:** `GET /api/session/property` returns the validated context (for the watcher). It reveals only the user's own selection.

## 7. Database and query issues

- **No query reads another property's data:**
  - the property-filter inventory was reviewed and re-recorded;
  - the analyzer now recognizes `requireWorkingProperty`;
  - the new sites only read property names of the user's own selection or of a record already authorized.
- **No data issue in dev or test:** read-only checks show no record in the wrong property, and `db:check` (with its 10 cross-property rules) passes on both.
- **No schema change** in this pass.

## 8. Cache and stale-context issues

| Scenario | Behaviour now |
|---|---|
| A: switch property | The switcher validates, sets the cookie and redirects (a record page goes to its section). Every page then renders with the new property |
| B: stale form | A form carries its page's context; saving after the context changed is refused ("The property was changed after this page was opened…"). A form for a record of another property is refused by §2 even when the page context matches |
| C: multiple tabs | Tab B switches; tab A gets a reload banner at once (BroadcastChannel) or when it regains focus. Saving from tab A is refused |
| D: refresh | Same validated cookie: same property; never a fallback to BKL-01 |
| E: direct URL | The server checks access (404 / "not found" if unreachable). If reachable but not selected, the page says so and offers to switch; changes are refused until then |
| Browser back/forward | May show an earlier page from history; saving from it is refused (B / §2) |

## 9. Property switching findings

The switcher works as designed:
- **Validation:** the choice is validated, the cookie is httpOnly, and a forged value is ignored (tested over HTTP).
- **Switch-and-stay:** new; the record page's "Switch to X" keeps you on the record (tested).
- **Other tabs:** are now told about the switch.

## 10. Data isolation findings

- **Lists, reports, exports and documents** were already isolated per property.
- **New in this pass:** isolation now also holds for **work by users who may reach several properties**. Their changes are confined to the selected property (§2).
- **Portfolio ("All properties"):** unchanged. It aggregates only accessible properties; rows keep their property; records that must belong to one property ask for it; organization expenses only there.

## 11. Changes implemented

1. `requireWorkingProperty` in `src/server/properties/access.ts`, used by `requireRecordAccess` and the six parent-derived creations.
2. `OtherPropertyNotice` on 8 record pages, plus the switcher's keep-on-record option (`switchPropertyAction`, `keep=1`, same-origin paths only).
3. `WorkingPropertyBanner` on 9 create pages and Generate Bills.
4. Register Unit & Account: property code, block choice (server-checked: same property, in use), and summary/review showing the property and block.
5. Messages: per-account-and-property reminders signed by their property (`src/lib/reminders.ts`).
6. Stale-tab watcher (`PropertyContextWatcher`, `/api/session/property`, BroadcastChannel from the switcher).
7. Analyzer recognizes `requireWorkingProperty`; inventory re-recorded.

## 12. Files changed (this pass)

**New:**
- `src/components/other-property-notice.tsx`
- `src/components/working-property-banner.tsx`
- `src/components/property-context-watcher.tsx`
- `src/app/api/session/property/route.ts`
- `src/lib/reminders.ts`, `src/lib/reminders.test.ts`
- `src/server/property-context.int.test.ts`
- this report

**Modified, by area:**
- **Enforcement:**
  - `src/server/properties/access.ts`
  - `src/server/services/property.ts`, `finance.ts`, `operations.ts`, `salaries.ts` (use `requireWorkingProperty`)
- **Switching and layout:**
  - `src/app/(app)/properties/actions.ts` (keep-on-record switch)
  - `src/app/(app)/property-switcher.tsx` (tells other tabs)
  - `src/app/(app)/layout.tsx` (watcher)
- **Record pages (notice):** `src/app/(app)/{units,invoices,payments,agreements,expenses,maintenance,move-outs,staff}/[id]/page.tsx`
- **Create pages (banner):**
  - `src/app/(app)/{accounts,agreements,expenses,invoices,maintenance,payments,staff,staff/salary-payments,units}/new/page.tsx`
  - `src/app/(app)/billing/page.tsx`
- **Register Unit:** `src/app/(app)/units/new/register-form.tsx`, `src/app/(app)/units/actions.ts` (block)
- **Messages:** `src/app/(app)/notices/page.tsx`
- **Tests and records:**
  - `scripts/workflow-test.mts` (8 HTTP checks)
  - `src/server/__baseline__/property-filter-check.ts`
  - `src/server/__baseline__/property-filter-inventory.json`

## 13. Tests executed

**Unit tests (`npm test`):**
- new `src/lib/reminders.test.ts`: an account owing in two properties gets two reminders, each with its own invoices and signature.

**Integration tests (`npm run test:integration`, `bakaal_test`):** new `src/server/property-context.int.test.ts`, using a user who may reach Bakaal Tower and tayo plaza (fictional copies in the test database):
- **The reported workflow:** Register Unit in tayo plaza puts the unit (with its tayo plaza block), the account (origin tayo plaza) and the agreement in tayo plaza. They appear in tayo plaza's register, accounts, dashboard and occupancy report, and not in Bakaal Tower's.
- **Registration refusals:** a Bakaal Tower block is refused, and registering in "All properties" is refused (no silent default).
- **Record changes:** changing a Bakaal Tower unit while tayo plaza is selected is refused, with nothing changed. It is allowed after switching, and in All properties. A tayo-plaza-only user gets "not found".
- **New records through a parent:** an agreement, manual invoice, work order, expense (via work order), work-order update or task that would land in Bakaal Tower is refused.
- **Payments:** allocating a Bakaal Tower payment from tayo plaza is refused. Recording a payment for a Bakaal Tower account from tayo plaza is "not found", and from All properties is refused.

**HTTP checks (`npm run test:workflow`, real production build, port 3100, `bakaal_test`).** Eight new checks with a second, fictional property:
- the server reports the validated context;
- a forged cookie is ignored;
- Register Unit names its property and code;
- another property's record shows its property and the switch button;
- changing it is refused and nothing changes;
- "Switch to WF-02" selects it and stays on the record;
- after switching, the change works;
- each register lists only its own units.

**Other suites:** typecheck, lint, build, smoke, storage restart, and `db:check` on dev and test.

## 14. Test results (2026-11-26)

| Suite | Result |
|---|---|
| Typecheck | Pass |
| Lint | Pass (0 problems) |
| Unit | **151 / 151** |
| Integration | **410 / 410** (43 files) |
| Fixed-date baseline | **Pass, unchanged** (not re-recorded in this pass) |
| Build | Pass |
| Workflow (HTTP) | **Pass**, 333 checks |
| Smoke | Pass |
| Storage restart | Pass |
| `db:check` dev / test | All checks passed / All checks passed |

## 15. Remaining issues

1. **No browser verification by a person yet.** This session has no browser tool. The HTTP checks use the real server but not a browser, so the stale-tab banner, the switcher in a live session and the visual layout are **NOT VERIFIED** in a browser.
2. ~~Property administration works on the property named in the URL.~~ **Resolved 2026-11-26 (decision 2, §21).**
3. ~~"All properties" allows changes.~~ **Resolved 2026-11-26 (decision 1, §21): "All properties" is read-only.**
4. **Browser back/forward** may show an older page from the browser's history (saving from it is refused).

## 16. Browser verification checklist (for a person)

Status of every item: **NOT VERIFIED** in a browser (no browser tool was available).

1. Select **Bakaal Tower**. Open Units, Accounts, Agreements, Payments, Expenses, Maintenance, Staff and Reports, and check the names and records.
2. Open **Register Unit & Account**: the banner and the Property field say BKL-01 · Bakaal Tower.
3. Switch to **tayo plaza**: the dashboard, lists and banner change (TP mark, code 22426272). Refresh: tayo plaza remains.
4. On Register Unit in tayo plaza, check that only tayo plaza's blocks are offered (once it has some).
5. Open a Bakaal Tower unit by its URL while tayo plaza is selected: the amber notice appears. Try to edit it: refused, nothing saved. Press **Switch to BKL-01**: you stay on the unit and can edit.
6. Two tabs: open Units in tab A (Bakaal Tower) and switch to tayo plaza in tab B. Tab A shows the reload banner, and saving from tab A is refused.
7. **All properties:** the portfolio dashboard and comparison. Create pages either ask for a property or record at organization level (expenses).
8. **Messages** in All properties: an account with arrears in two properties shows two cards, each signed by its own property.

## 17. Known limitations

- The property choice is per browser (one cookie), not per tab. Tabs share it by design; stale tabs are detected and blocked.
- The duplicate-submission memory is per server process (one instance today).
- "BAKAAL" remains as the platform and company brand (sign-in page, sidebar, "Managed by BAKAAL", "Managed by BAKAAL Real Estate Management" on documents). This is deliberate, and distinct from property identity.

## 18. Database records

| Database | Changed? |
|---|---|
| `bakaal_dev` | **No.** No migration and no write in this pass. The audit used read-only transactions (`BEGIN READ ONLY … ROLLBACK`) and `db:check` (SELECT only). Bakaal Tower and tayo plaza are intact (codes, names and data unchanged; no images) |
| `bakaal_test` | Test data written and reset by the suites (identity verified first). The audit log was never truncated. The 5 `@manual.test` users were restored (byte-identical) |

## 19. Production and Neon

Not accessed. No production migration, no configuration change, no deploy.

## 20. Commit, push and deploy

Nothing was committed, pushed, merged or deployed, and no branch was switched. All existing staged, unstaged and untracked work is preserved. Your dev server on port 3001 (PID 45333) was not touched by me; the test servers used ports 3100 and 3200.

---

**FINAL STATUS (updated after §21): PASS WITH FINDINGS — REMAINING ISSUES DOCUMENTED.** Property context, the read-only portfolio mode and context-bound property administration are enforced on the server and verified by unit, integration and HTTP tests. The open item is verification by a person in a browser (§15.1, §16, §21.6).


## 21. Policy decisions implemented (2026-11-26)

You decided:
1. "All properties" is read-only for operational records.
2. Property administration must respect the selected property.

Both are enforced **on the server**. The screens also say so and offer the way out, but hiding buttons is never the control.

### 21.1 Decision 1: "All Properties" is read-only

**Rule:** `requireOperationalContext` refuses any operational change while "All properties" is selected, with exactly: *"Select a specific property to perform this action. All Properties mode is for viewing and reporting."* It is applied:
- through `requireWorkingProperty` / `requireRecordAccess` (every change to an existing record, and every new record that takes its property from a parent);
- through `currentProperty` (new records without a parent: units, registrations, payments, billing runs, staff, tasks, work orders, policies);
- to organization-level records (approving or paying a head-office expense);
- to account edits, archive and delete;
- to unit types;
- to document upload, attach and remove;
- to organization expenses;
- to property administration (decision 2).

**Still allowed in "All properties"** (unchanged):
- portfolio dashboard and comparison;
- lists and searches of units, accounts, agreements, payments, expenses, maintenance, staff and tasks (each within the user's access);
- every report on screen, and its PDF, Excel, CSV and print;
- portfolio calculations, which are untouched.

**Organization-level administration** stays allowed in "All properties" because it is not property-specific: registering a property, and managing users and their property access.

**Consequence for organization expenses (D10):** they used to be recorded only in "All properties". They are now recorded **with a property selected**, by organization-wide staff, who tick **Organization (head-office) expense** on the expense form. The expense still has **no property**, and may still be shared across properties by exact amounts. Nothing else about D10 changed. The user guide and decision register are updated.

**Screens:**
- Create pages (Register Unit & Account, Add Account, New Agreement, Record Payment, Record Expense, Manual Invoice, New Work Order, Add Staff, Salary Payment) show the message and **one button per property**, which selects it and returns to the same page.
- Generate Bills shows the same message.
- Record pages show "read-only here, this record belongs to X", with **Switch to X**.
- Any action still attempted, from a list, a stale page or a direct request, is answered by the server with the message.

### 21.2 Decision 2: property administration respects the selected property

**Rule:** `updateProperty` (details, contacts, capacity, configuration), `setPropertyStatus`, `createBlock`, `setBlockActive` and `setPropertyLogo` now require the property to be **the selected one**:
- **Another property, which the user may reach:** refused with its name.
- **A property the user may not reach:** "not found".
- **"All properties":** refused with the read-only message.

The property id in the URL never overrides the selected property.

**The `/properties/[id]` page:**
- **When the property is not the selected one:** a warning naming the property the page belongs to and the property currently selected, with **Switch to X** (staying on the page). The edit form, status form and block controls are not shown; the details stay readable.
- **When it is the selected one:** the page is fully editable, as before.

**Registering a property** (organization administration) now **selects the new property** straight away, so you can finish its setup (image, blocks, activation) in its own context. The image chosen at registration is saved in that context.

**Existing authorization is unchanged:** organization-wide administrators for registration and status; `settings.manage` for details and image; `units.manage` for blocks.

### 21.3 Files changed

- **Enforcement:**
  - `src/server/properties/access.ts` (`ALL_PROPERTIES_READ_ONLY`, `requireOperationalContext`; used by `currentProperty`, `requireWorkingProperty` and organization-level records)
  - `src/server/services/property.ts` (account edit, archive, delete; unit types)
  - `src/server/services/documents.ts` (upload, attach, remove)
  - `src/server/services/operations.ts` (organization expenses)
  - `src/server/services/admin.ts` (property profile message)
  - `src/server/services/properties.ts` (`updateProperty`, `setPropertyStatus`, `createBlock`, `setBlockActive`)
  - `src/server/properties/logo.ts`
- **Actions:** `src/app/(app)/properties/actions.ts` (a registered property is selected)
- **Screens:**
  - `src/components/select-property-prompt.tsx` (new)
  - `src/components/no-building.tsx`
  - `src/components/other-property-notice.tsx` (All mode; `what`)
  - `src/app/(app)/properties/[id]/page.tsx` (notice; edits only in its own context)
  - `src/app/(app)/{agreements,invoices,maintenance,staff,staff/salary-payments,payments,expenses,units,accounts}/new/page.tsx` (prompt)
  - `src/app/(app)/expenses/options.ts`, `expense-form.tsx` (organization-expense opt-in with a property selected)
  - `src/app/(app)/settings/page.tsx` (wording)
- **Tests:**
  - `src/server/property-context.int.test.ts` (+7 tests)
  - `src/server/multi-property.int.test.ts` (2 expectations updated to the new policy)
  - `scripts/workflow-test.mts` (+7 HTTP checks)
- **Docs:**
  - this report
  - `Docs/MULTI_PROPERTY_USER_GUIDE.md`
  - `Docs/MULTI_PROPERTY_DEVELOPER_GUIDE.md` §10
  - `Docs/MULTI_PROPERTY_DECISION_REGISTER.md` (D10 note)

**Test changes:** two earlier tests encoded the old policy (an organization expense recorded in "All properties"; a property archived from "All properties"). They were updated to the new policy, and each now also asserts the refusal. No financial expectation changed.

### 21.4 Tests for your 12 points (all executed 2026-11-26 on `bakaal_test`)

| # | Point | How it was tested | Result |
|---|---|---|---|
| 1 | All Properties mode | Integration: lists, dashboard and accounts across both properties; HTTP: units list shows both properties | PASS |
| 2 | Viewing reports in All Properties | Integration: 10 catalog reports run as portfolio documents (the 2 statements need one account or unit) | PASS |
| 3 | Downloading reports in All Properties | Integration: PDF and Excel of each of those reports; HTTP: PDF (`All-Properties_…`), Excel and CSV ("BAKAAL Property Portfolio") download with status 200 | PASS |
| 4 | Creating operational records in All Properties | Integration: 21 attempts refused with the exact message, nothing saved: unit, registration, account, agreement, move-out, payment, billing, work order, expense, organization expense, staff, task, unit type, document upload, property edit, image, block, status, plus account edit/archive and unit edit. HTTP: Register Unit shows the message and property buttons, with no form | PASS |
| 5 | Editing records in All Properties | Integration: unit edit, account edit/archive and expense approval refused; nothing changed. HTTP: a record page says it is read-only; posting the edit is refused and the unit is unchanged | PASS |
| 6 | Property administration with tayo plaza selected | Integration: details, capacity, block add/toggle and image succeed on tayo plaza; Bakaal Tower's details, block, image and status are refused by name; Bakaal Tower unchanged | PASS |
| 7 | Property administration with Bakaal Tower selected | Integration: Bakaal Tower editable; tayo plaza's details and a tayo plaza block refused; tayo plaza unchanged | PASS |
| 8 | Opening another property's administration page | HTTP: the page shows the warning with both properties and "Switch to WF-02", with no edit form | PASS |
| 9 | Context mismatch handling | HTTP: that property's edit form, posted while another property is selected (context field forged to match), is refused on the server and the name is unchanged | PASS |
| 10 | Switching properties | HTTP: "Switch to WF-02" selects it and stays on the record; afterwards the edit works and the admin page has its form | PASS |
| 11 | Backend enforcement | Every case above was refused by the server (service calls and HTTP posts), not only hidden in the screen | PASS |
| 12 | Existing authorization rules | Integration: a user who cannot reach Bakaal Tower gets "not found"; a manager cannot change status; only organization-wide staff may record organization expenses; registering a property is still allowed for organization administrators and starts inactive | PASS |

### 21.5 Results of the full suites (2026-11-26)

| Suite | Result |
|---|---|
| Typecheck / lint | Pass / Pass (0 problems) |
| Unit | **151 / 151** |
| Integration | **417 / 417** (43 files); fixed-date baseline unchanged |
| Build | Pass |
| Workflow (HTTP) | **Pass**, 340 checks |
| Smoke / storage restart | Pass / Pass |
| `db:check` dev / test | All checks passed / All checks passed |
| Property-filter inventory | Unchanged (no new query sites) |

### 21.6 Still to do and limitations

- **Browser verification by a person** (none of the above is a browser). Add to the §16 checklist:
  - in "All properties", open Register Unit (message and property buttons) and a unit page (read-only notice), and download a report;
  - with tayo plaza selected, open Bakaal Tower's property page: there is a warning and no edit form.
- **Generate Bills in "All properties"** shows the read-only message, because the billing preview belongs to one property.

### 21.7 Data, production and Git

- **Data:**
  - `bakaal_dev` was not changed (no write, no migration). Bakaal Tower (BKL-01, capacity 50) and tayo plaza (22426272, capacity 40) are exactly as before.
  - `bakaal_test` was used for tests; the 5 manual users were restored (byte-identical).
- **Production and Neon:** not accessed.
- **Git:** nothing committed, pushed, merged or deployed; no branch change; all existing work preserved. Your dev server (PID 45333) was not touched.
