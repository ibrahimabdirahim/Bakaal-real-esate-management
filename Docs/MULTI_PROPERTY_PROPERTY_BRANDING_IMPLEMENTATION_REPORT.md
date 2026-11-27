# Property Profile Image, Branding and Document Design: Implementation Report

**Date:** 2026-11-26 · **Branch:** `audit-fixes-2026-10-29` (working tree only) · **Status:** implemented and tested; **not committed, pushed or deployed**.

## 1. What was implemented

- **Optional profile image per property:**
  - uploaded with the property form (register or edit), with preview, replace, remove and undo before saving;
  - checked and re-encoded on the server;
  - stored in the existing private document storage;
  - served only to staff who may reach the property.
- **A consistent property identity everywhere.** The image, or a designed default mark (the property's initials), plus name, code, address, city/country and contact. It appears in:
  - the property switcher;
  - the dashboard;
  - the Properties list and property page;
  - the portfolio comparison;
  - invoices, receipts and statements;
  - every PDF, Excel and CSV report.
- **Professionally designed document headers.** PDF and Excel reports open with a property header (logo left, name prominent, code, location, contact). The report title stands apart in the brand blue, followed by the reporting period and a filter strip.
  - PDFs also get a navy band, a running header from page 2 and a footer: *name | code | report | generated | page x of y*.
- **A portfolio identity of its own.** "BAKAAL PROPERTY PORTFOLIO · All properties (n)", with an "ALL" mark, never one property's image.
- **Per-row property in portfolio reports.** Portfolio PDF, Excel and screen reports now show a first **Property** column on every row that belongs to one record. This resolves the earlier finding that portfolio rows could not be identified.

## 2. Property registration changes

The form (**Properties → Register a property**, and the property page) is now in four sections:

| Section | Fields |
|---|---|
| Property identity | Property name, property code, **profile image** |
| Property details | Type, city, country, address, description |
| Contact details | Contact phone, contact e-mail |
| Management and configuration | Property manager, total units (capacity), currency, time zone |

- **Validations kept:** every existing field name, validation and rule is unchanged (code format and immutability, currency lock, archived read-only, organization-admin-only registration, duplicate property checks).
- **Image picker:**
  - JPEG, PNG or WebP up to 2 MB, with the recommendation shown ("Square image, at least 256 × 256 px (512 × 512 px ideal)").
  - Instant preview, with **Replace image**, **Remove image** and **Undo**.
  - Friendly errors in the browser, then the same checks again on the server.
  - The Save button shows its existing loading state while the upload is sent.
- **Atomic registration:** a refused image stops the registration before anything is saved. If the image could not be *stored* after the property was saved, the property page says so and the image can be added again.

## 3. Image storage approach

- **Storage:** the existing storage module (`src/server/storage.ts`).
  - Local folder in development; the private S3/R2 bucket when `DOCUMENT_STORAGE=s3`.
  - Random keys, never overwritten.
- **Database:** only the key, checksum, time and user are stored (4 new nullable columns), never image bytes.
- **Server checks (`normalizeLogo`):**
  - size ≤ 2 MB;
  - real type from the file's bytes (JPEG/PNG/WebP; SVG, GIF, HEIC, PDF and renamed files are refused);
  - decodable;
  - 64–8000 px on each side, with a decompression-bomb pixel limit.
- **Stored form:** a **re-encoded PNG** (EXIF orientation applied, at most 512 px, metadata stripped). Only that PNG is ever stored or served.
- **Access:** `GET /api/properties/[id]/logo` needs a signed-in user who may reach that property. Otherwise it answers 404, and an anonymous request is redirected to sign-in. It sets `Cache-Control: private` and an ETag, and the URL is versioned by checksum. There is no public URL.
- **Replace and remove** are audited (`property.logo_set` / `property.logo_remove`, recorded under the property). The replaced or removed file is deleted after the change is saved; a failed save deletes the new file.
- **Missing or unreadable file:** screens fall back to the default mark, documents to the drawn initials. Nothing fails.
- **Persistence:** with local storage in production (today), images do **not** survive a redeploy, exactly like documents. The safe next step is decision D14 (configure R2), which needs your authorization. No external infrastructure was configured.

## 4. Property identity changes

- `ReportProperty` now carries id, name, code, address, city, country, contact phone and e-mail, and the image checksum. It is always read from the database (`propertyIdentity`, `identityOf`).
- `PropertyMark` component: image, or default mark, or portfolio mark.
- **Switcher:** the selected property's mark and each listed property's mark; the portfolio mark for "All properties".
- **Dashboard card:** mark, "Property · CODE", name, and address with city and country; or "Portfolio · n properties".
  - **Bug fixed:** the card still said "N buildings are registered, but figures are not yet split by building". That has been untrue since figures became per property, and it was showing on your dev dashboard after you added tayo plaza. It is removed.
- **Properties list, property page header and portfolio comparison:** the mark beside each property.

## 5. Report and download audit (every format)

Search terms used across `src/`: `pdf`, `xlsx`, `csv`, `Content-Disposition`, `download`, `export`, `print`, `PrintButton`, `receipt`, `statement`, `invoice`, `route.ts`.

| Path | Format | Branding | Status |
|---|---|---|---|
| `/reports/download` (all 12 catalog reports: tenant statement, property statement, collections, arrears, balances check, rent roll, occupancy, vacant units, property grouping, month on month, year on year, expenses) | PDF | Logo (or mark), name, code, location, contact; title block; running header; footer | **Done** |
| same | Excel | Identity block with embedded picture; title; period; Property row | **Done** |
| `/reports/export/{occupancy, rent-roll, arrears, collections, expenses}` | CSV | Identity lines; per-row property in portfolio mode | **Done** |
| `/api/billing-report` | CSV | Identity lines; per-row property in portfolio mode | **Done** |
| `/invoices/[id]` | Print | `DocumentHeader` with the **invoice's own** property; "INVOICE", number, billed to | **Done** |
| `/payments/[id]/receipt` | Print | `DocumentHeader` with the **payment's own** property; "PAYMENT RECEIPT", number, date | **Done** |
| `/accounts/[id]/statement` | Print | `DocumentHeader` with the reader's scope (property or portfolio); "ACCOUNT STATEMENT", account | **Done** |
| Reports page (screen) | Screen | Property / portfolio name; portfolio rows' Property column; record links kept on the record column | **Done** |

Maintenance, work orders, staff, move-out and audit have **no downloadable or printable document** in the system today; they are screens only, already scoped to the property. Nothing was invented for them. If you want, for example, a work-order PDF, that is a new feature to decide on.

## 6. PDFs modified

`src/server/reports/pdf.ts`, used by every catalog report:
- **Embedded image:** the property's image as a JPEG XObject (DCTDecode, RGB). Without one, the property's initials are drawn on a blue tile; the portfolio gets an "ALL" mark on navy.
- **Header:** the name in 17 pt navy capitals, then code, address/city/country and contact (each line printed only when present). The producer line and generation time sit on the right.
- **Title block:** the title in 15 pt blue capitals, then "Reporting period: …", then a pale filter strip.
- **Running header (pages 2+):** name | code — title, with the period.
- **Footer:** *name | code | report | generated* and *Page x of y* in bold.

Table layout and all figures are unchanged.

**Visual check:** I rendered real files (60-row, 3-page samples) to images and inspected them: with a logo, without one (tayo plaza style), and portfolio. There is no overlapping or clipped text; long account names are cut with "…" as before, and the running header and footer clear the table.

## 7. Excel reports modified

`src/server/reports/xlsx.ts`:
- **Identity block:** name (16 pt navy), code, location and contact. With an image, the text starts in column B beside a 64 px picture anchored at A1 (a standard drawing part), and the first four rows are taller.
- **Below it:** the report title (13 pt blue), the reporting period, a Property/Portfolio row, the filters and the generated time.
- **Data unchanged:** data cells are as before (numbers with two decimals, real date cells, text never run as formulas), so sheets stay sortable and filterable.
- **Validity:** the file opens in Excel and macOS Quick Look (verified).
- **Not done:**
  - **freeze panes:** a sheet can hold several tables (summary, sections), so no single heading row could be frozen;
  - **cell borders:** not added, to keep the data plain.

## 8. CSV reports modified

- **Identity lines** (`csvIdentityLines`): Property name, Property code, Location, Contact; or Portfolio "BAKAAL Property Portfolio" with Scope "All properties (n)". Then Report, Period and Generated, a blank line, and the unchanged table.
- **Portfolio mode:** the Property column per row remains where a row belongs to one record.
- **Arrears grouped by account:** this keeps its aggregation. In portfolio mode a row totals the account across the properties in view, which is legitimate, because one account can rent in several properties. The file's scope line says so. The invoice-detail arrears CSV names each row's property.

## 9. Invoices, receipts and statements

- **Invoices and receipts** use the record's **own** property, whatever is selected in the top bar. Each shows its image or mark, name, code, address/city/country and contact, with the existing document details unchanged: number, billed to, unit, lines, amounts, payment details and allocations.
- **Statements** show the reader's scope: the selected property, or the portfolio, because an account is global. They keep the opening balance, transactions, payments, charges and closing balance exactly as before.
- **No calculation was touched.**

## 10. Portfolio-wide report changes

- **Header and identity:** the portfolio header and "ALL" mark; never a property's image (tested).
- **Property column:** every section whose rows link to a unit, invoice, payment, expense or agreement gets a first **Property** column with that record's property code, read from the database and scoped to the reader.
- **Rows without one property:** rows that total an account or a period get no column, and a note at the top of the report explains the scope.
- **Figures:** portfolio calculations are unchanged.

## 11. Files changed

**New:**
- `prisma/migrations/20261126090000_property_logo/migration.sql`
- `src/server/properties/logo.ts`
- `src/app/api/properties/[id]/logo/route.ts`
- `src/components/property-mark.tsx`
- `src/components/document-header.tsx`
- `src/app/(app)/properties/logo-picker.tsx`
- `src/server/property-logo.int.test.ts`
- this report

**Modified, by area:**
- **Setup:**
  - `prisma/schema.prisma`
  - `package.json` / `package-lock.json` (`sharp` 0.35.5 declared; it was already installed)
  - `next.config.ts` (server-action body limit 3 MB)
- **Properties:**
  - `src/app/(app)/properties/property-form.tsx`, `actions.ts`, `page.tsx`, `[id]/page.tsx`
  - `src/app/(app)/property-switcher.tsx`
  - `src/app/(app)/page.tsx` (dashboard)
  - `src/server/properties/access.ts`, `src/server/properties/identity.ts`, `src/server/properties/export-labels.ts`
  - `src/server/services/properties.ts`
- **Reports and exports:**
  - `src/lib/report-doc.ts`
  - `src/server/reports/catalog.ts`, `pdf.ts`, `xlsx.ts`
  - `src/app/(app)/reports/page.tsx`
  - `src/app/(app)/reports/download/route.ts`
  - `src/app/(app)/reports/export/[report]/route.ts`
  - `src/app/api/billing-report/route.ts`
- **Print views:**
  - `src/app/(app)/invoices/[id]/page.tsx`
  - `src/app/(app)/payments/[id]/receipt/page.tsx`
  - `src/app/(app)/accounts/[id]/statement/page.tsx`
- **Tests and records:**
  - `src/server/property-identity-exports.int.test.ts` (assertions updated to the richer identity)
  - `scripts/workflow-test.mts` (7 new HTTP checks; CSV header check updated)
  - `src/server/__baseline__/phase0-baseline.expected.json` (re-recorded; see §12)
  - `src/server/__baseline__/property-filter-inventory.json`
- **Docs:**
  - `Docs/MULTI_PROPERTY_DEVELOPER_GUIDE.md` §9
  - `Docs/MULTI_PROPERTY_USER_GUIDE.md`
  - `Docs/MULTI_PROPERTY_PRODUCTION_DEPLOYMENT_GUIDE.md` §6

## 12. Tests run and actual results (2026-11-26)

| Suite | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm run lint` | Pass (0 problems) |
| `npm test` (unit) | **149 / 149** |
| `npm run test:integration` (`bakaal_test`) | **403 / 403** (42 files), including the new `property-logo.int.test.ts` (11 tests) |
| `npm run build` | Pass |
| `npm run test:workflow` (real production server, port 3100, `bakaal_test`) | **Pass**, 325 checks |
| `npm run test:smoke` (port 3200) | Pass |
| `npm run test:storage-restart` (local fake bucket) | Pass |
| `npm run db:check` dev / test | All checks passed / All checks passed |

**New integration tests (`property-logo.int.test.ts`):**
- JPEG, PNG and WebP accepted and stored as a 512 px PNG without metadata; small images not enlarged.
- GIF, SVG (with a script) and PDF refused by their bytes.
- Oversized, tiny, empty and damaged files refused.
- Set, replace (old file deleted) and remove, audited under the property, with no other field changed.
- Refused for another property, for a role without settings access, and on an archived property.
- Graceful fallback when the stored file is missing.
- PDF contains the image (`/Subtype /Image`, `/DCTDecode`, `/Im1 Do`, an RGB JPEG) and A's identity, with nothing of B. B's PDF has its initials and no image.
- Excel contains `xl/media/image1.png`, the drawing and A's identity, while the data stays plain cells.
- The portfolio PDF has the portfolio header and no property image, and its rows carry the Property column.
- The document image cache is keyed by file.

**New HTTP checks (workflow, against the built app):**
- The property page shows the four sections and the picker.
- A fake "PNG" (really SVG) is refused by the server, with nothing changed.
- An uploaded PNG is stored and audited.
- The image is served to staff as `image/png` with a private cache, and not to anonymous visitors (sign-in redirect).
- The downloaded PDF embeds the image and the downloaded Excel file contains it.
- The dashboard and switcher show the image.
- Removing it restores the default mark.

**Fixed-date baseline: re-recorded deliberately (second time).**
- **Why:** the new headers change the bytes of every PDF and Excel file, and the identity block gained fields.
- **Proof that nothing else changed:** a temporary test recomputed every report document, statement, balance, dashboard and billing preview. With only the identity block and the file hashes set aside, it was **identical** to the recorded baseline. The test was deleted afterwards.
- **Previous expected file:** SHA-256 `15e9c5a2…71ab`, copied to `~/Bakaal-db-backups/2026-11-26_phase0-baseline-before-property-branding/`.
- **New file:** SHA-256 `cf9f68ef…cb40`.

**Visual review:** real PDFs and an Excel file were rendered to images and inspected (§6, §7).

## 13. Known limitations

1. **Production persistence:** until R2 is configured (D14), production images are lost on redeploy, like documents, and documents then fall back to the default mark.
2. **Browser verification:** still not done by a person. The checks above use a real server over HTTP, not a browser.
3. **Excel:** no frozen panes and no cell borders (see §7).
4. **Server-action body limit:** raised for all actions, from 1 MB to 3 MB. Each action still validates its own input.
5. **Duplicate-submission guard** is still in server memory (one instance); unchanged from the previous pass.
6. **Logo dimensions:** square logos look best. Very wide logos are fitted inside the square and therefore appear small.
7. **Unicode in PDFs:** the PDF uses the standard Helvetica (WinAnsi) font. Property names with characters outside Western European ones print "?" for those characters, as before.

## 14. Browser verification checklist (for a person)

1. Restart the dev server (`npm run dev:restart`): the new body limit and migration are only picked up after a restart.
2. Properties → Register a property: check the four sections. Choose a PNG and see the preview, then replace it, undo, and try a `.gif` or a file over 2 MB (both should be refused). Register with and without an image.
3. On BKL-01's page: add an image. Check the switcher, the dashboard card and the Properties list.
4. Download a PDF and an Excel report for BKL-01: the image, name, code and address appear at the top; on page 2, the running header and footer.
5. Switch to tayo plaza: its initials mark appears ("TP"), and its downloads say TAYO PLAZA with code 22426272 and no BKL-01 image.
6. All properties: the portfolio header, and the Property column on rows in PDF and Excel.
7. Open an invoice, a receipt and a statement and print-preview them: the property header shows.
8. Remove BKL-01's image: the initials mark returns everywhere.

## 15. Database and financial data

| Database | Change |
|---|---|
| Production / Neon | **None.** Not accessed |
| `bakaal_dev` | **One additive migration** (`20261126090000_property_logo`: 4 nullable columns and a unique index), applied with your authorization after a verified backup (`~/Bakaal-db-backups/2026-11-26_bakaal_dev_before-property-logo/`, SHA-256 `00d62b55…5015a`, restore-tested: 29 tables, identical counts). After it, every table's row count equals the backup except `_prisma_migrations` (+1). **No business or financial row was changed.** BKL-01 and tayo plaza are untouched and have no image |
| `bakaal_test` | The same migration. Test data written and reset by the suites. The 5 `@manual.test` users restored (byte-identical); the audit log never truncated |

Financial calculations, allocation logic, transaction histories and every business rule are unchanged; the baseline proof above shows this.

## 16. Commit, push and deploy

Nothing was committed, pushed, merged or deployed, and no branch was switched. All existing staged, unstaged and untracked work is preserved. Your dev server on port 3001 was never stopped by me (it is currently PID 40252, started by you); the test servers used ports 3100 and 3200.
