# Bakaal — Multi-Property Developer Guide

For developers changing Bakaal after the multi-property implementation (2026-11-25). Read with `MULTI_PROPERTY_ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md`.

## 1. Model

- `Building` **is** the property. The model and every `buildingId` column keep their names. New fields: `code` (unique, immutable once set), `type`, `status` (ACTIVE / INACTIVE / ARCHIVED), `statusReason`, `statusChangedAt`, `city`, `country`, `description`, `contactPhone`, `contactEmail`, `managerUserId`.
- `Block` (optional grouping of units, unique name per property); `Unit.blockId`.
- `User.allProperties` + `UserPropertyAccess(userId, buildingId)`: where a user may work. Roles (`permissions.ts`) are unchanged and say *what* they may do.
- `Party.originBuildingId`: the account's first property. Accounts are global.
- `Expense.buildingId` is nullable: null = organization expense; `ExpenseAllocation` holds explicit shares.
- `StaffTask.buildingId`, `AuditEvent.buildingId` (no foreign key on the audit log, so it can never cascade).

## 2. The actor

`getActor()` (`src/server/auth/session.ts`) returns, besides the role:

- `propertyIds`: `"ALL"` or the list of property ids the user may reach.
- `propertyId`: the selected property, or `null` for "All properties". The `bakaal_property` cookie is only a preference and is re-validated on every request.
- In scripts and tests the actor has neither (`undefined`): organization-wide, and "current property" falls back to the first building. That keeps every pre-existing test valid.

## 3. Rules for any new code (src/server/properties/access.ts)

| Need | Use |
|---|---|
| List rows of a model with `buildingId` | `where: { ...propertyWhere(actor), … }` |
| List rows of a child model | `relationWhere(actor, "invoice")` etc. |
| List accounts | `accountWhere(actor)`; one account: `accountVisible` / `requireAccountAccess` |
| Raw SQL | pass `scopeIds(actor)` (null = no limit) and filter `buildingId = ANY(...)` |
| Read one record by id | load it, then return `null` unless `canAccessProperty(actor, row.buildingId)` |
| Change one record by id | `await requireRecordAccess(actor, "<kind>", id)` first (throws `PropertyAccessError`, shown as "not found") |
| Create a record with no parent | `getBuilding(actor)` (= `currentProperty`): refused in "All properties" |
| Create a record with a parent | take the parent's `buildingId`, check access, `requireActiveProperty` where the lifecycle needs it |
| Organization-level things | `hasOrganizationAccess(actor)` |
| Audit | `audit()` records `actor.propertyId`; pass `propertyId` explicitly when the record's property differs (or `null` for organization records) |

Never trust a property id from a form: check it. Never hide something only in the interface.

## 4. Database guarantees

The migration adds triggers that refuse cross-property mixing (agreement/unit, invoice/unit/agreement, allocation payment/invoice, work order/unit/move-out, expense/work order/staff, task/staff, unit/block), lifecycle rules (no agreements or billing runs unless Active; nothing new on Archived) and immutability (property code, expense allocations). A bug in a service therefore fails loudly instead of mixing data. `scripts/check-integrity.sql` re-checks the stored data (`npm run db:check`).

## 5. Pages

- Pages that list data simply call services (already scoped).
- Pages that record into one property and have no parent record: render `<NoBuilding actor={actor} …/>` when `actor.propertyId === null`; it asks the user to choose a property.
- In "All properties" lists, `propertyLabels(actor)` (`src/components/property-tag.tsx`) gives the code to show per row.
- Option lists (units, work orders, accounts) must be scoped like any other query.

## 6. Tests

- Two-property isolation tests: `src/server/multi-property.int.test.ts`. Use `inProperty(role, id)` (organization-wide in a property) and `limitedTo(role, id)` (granted one property).
- The fixed-date baseline (`src/server/__baseline__/phase0-baseline.int.test.ts`) must keep passing **without** re-recording.
- The property-filter check (`src/server/__baseline__/property-filter-check.ts`) knows the access helpers. New or re-classified query sites fail the unit test: review them, then re-record with `PFC_RECORD=1 npx vitest run src/server/__baseline__/property-filter-check.test.ts`.
- Integration tests run only against a database whose name ends in `_test` (`npm run test:integration`). They truncate data but never the audit log. Restore the five `@manual.test` users afterwards if you need them for manual testing.

## 7. Known gaps

See the report, §7: currency display still prints "KES" in places; one time zone; global numbering; no work-order overdue rule; portfolio comparison is one dashboard per property.

## 8. Property identity, form integrity and exports (2026-11-25, second pass)

- **Identity:** `propertyIdentity(actor)` (`src/server/properties/identity.ts`) returns the selected property's name, code and address from the database, or the portfolio ("All properties (n)"). Never print a property name taken from the page or a constant.
- **Reports:** `runReport` sets `doc.property` on every report. The PDF header/footer/metadata, the Excel header and the screen use it (`propertyTitle`). File names come from `reportFileName(property, title, date, ext)`, e.g. `Green-Valley-Apartments_Rent-roll_2026-11-25.xlsx`, `All-Properties_…`.
- **CSV:** use `toCsvWithContext(context, head, rows)` (`src/lib/csv.ts`): property / report / period / generated lines, a blank line, then the table. In portfolio mode add a per-row Property column with `rowPropertyLabels(actor, kind, ids)` (scoped to the actor).
- **Print views:** invoices and receipts print their own record's property (code, name, address); statements print the reader's scope.
- **Forms:** every `ActionForm` sends `__propertyContext` (from `PropertyContextProvider` in the app layout) and a one-time `__submission` token. Pass the form to `runAction(fn, form)`. It refuses a save whose context differs from the current one, and refuses a token that is being saved or was saved (`src/server/form-guard.ts`). The token memory is per server process: with several instances, move it to a table.
- **Client fetches** must cancel on change (`AbortController`). Answers carry `propertyContext`, so a page of another context ignores them (see `account-picker.tsx`).
- **Duplicates:** properties (same normalized name, address and city; code unique) and blocks (case-insensitive per property) are checked inside a transaction under an advisory lock, so simultaneous submissions cannot both pass.

## 9. Property profile image and branded documents (2026-11-26)

- **Data:** `Building.logoKey` (stored file key, unique), `logoSha256`, `logoUpdatedAt`, `logoUpdatedById` (migration `20261126090000_property_logo`). The image itself lives in the existing private document storage (`src/server/storage.ts`: local folder, or the S3/R2 bucket when `DOCUMENT_STORAGE=s3`), never in the database.
- **Service:** `src/server/properties/logo.ts`:
  - `normalizeLogo` checks size (≤ 2 MB), the real type from the bytes (JPEG/PNG/WebP only; SVG, GIF, HEIC and PDF are refused) and the dimensions (64–8000 px). It re-encodes to a clean PNG of at most 512 px with metadata stripped (`sharp`, declared in `package.json`).
  - `setPropertyLogo(actor, id, bytes | null)` sets, replaces or removes the image. It needs `settings.manage` and access to the property, refuses archived properties, is audited (`property.logo_set` / `property.logo_remove`), and deletes the replaced file after the change is saved.
  - `documentLogo` / `logoForProperty` give the PDF (JPEG on white) and Excel (PNG) forms, cached per stored key.
- **Serving:** `GET /api/properties/[id]/logo` requires a signed-in user who may reach the property (404 otherwise). It sets `Cache-Control: private` and an ETag; the URL carries `?v=<checksum>`, so a replaced image is fetched again.
- **UI:**
  - `PropertyMark` (`src/components/property-mark.tsx`) shows the image, or the default mark (initials on the brand gradient); `portfolio` shows the "All properties" mark.
  - `DocumentHeader` (`src/components/document-header.tsx`) heads invoices, receipts and statements.
  - `LogoPicker` handles choose, preview, replace, remove and undo, with browser checks as a convenience only.
  - The property form is in four sections; the image travels with it. The server-action body limit is raised to 3 MB in `next.config.ts`.
- **Reports:**
  - `ReportProperty` carries id, name, code, address, city, country, contacts and `logoSha256`.
  - `reportPdf(doc, { logo })` draws the branded header, the running header on pages 2+, and the footer "name | code | report | generated | page".
  - `reportXlsx(doc, { logo })` writes the identity block and embeds the picture (drawing part).
  - The portfolio has its own header ("BAKAAL PROPERTY PORTFOLIO") and never a property's image.
  - In portfolio mode, `labelPortfolioRows` adds a first "Property" column to every section whose rows link to a unit, invoice, payment, expense or agreement.
- **CSV:** `csvIdentityLines(property, report, period, generated)`: name, code, location and contact, or the portfolio's.

## 10. Context policy (2026-11-26, owner decisions)

- **"All properties" is read-only.** `requireOperationalContext(actor)` throws `ALL_PROPERTIES_READ_ONLY` when `actor.propertyId === null`. `requireWorkingProperty` (and therefore `requireRecordAccess`) calls it, as do `currentProperty` (new records without a parent), organization-level records, account edits and archive/delete, unit types, document upload/attach/remove, and organization expenses. Reads, searches, reports and downloads are not affected. Organization administration (registering properties, users and their property access) stays allowed.
- **Property administration needs the property selected.** `updateProperty`, `setPropertyStatus`, `createBlock`, `setBlockActive` and `setPropertyLogo` call `requireWorkingProperty(actor, propertyId)`: the id in the URL never overrides the selected property. `/properties/[id]` shows `OtherPropertyNotice` (what="property administration page") and hides its edit forms unless the property is selected.
- **UI:** `SelectPropertyPrompt` (via `NoBuilding` with `path`) on create pages in All mode; `OtherPropertyNotice` also covers All mode (`data-context-mismatch="ALL"`).
