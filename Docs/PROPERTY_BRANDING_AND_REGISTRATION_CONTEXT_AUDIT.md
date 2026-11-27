# Property Branding and Registration Context Audit

**Date:** 2026-11-26 · **Branch:** `audit-fixes-2026-10-29` (working tree only; nothing committed, pushed or deployed)

## 1. Executive summary

You reported three related problems. All three are fixed, tested over HTTP against a production build, and covered by integration tests.

| # | Problem | Fix |
|---|---|---|
| 1 | The image of an already registered property did not "activate, save or display" | The image now has **its own form on the property page** ("Profile image" → Upload or Replace → preview → **Save image**), independent of the property's other details. After saving, the new image appears **in the same response**: page, top bar, switcher and dashboard, at a new URL versioned by its checksum, so no old image is shown. The picker starts afresh. Missing files never show a broken image |
| 2 | The selected property's logo should be shown top-left | The top-left of the app now shows the **selected property's image (or its initials mark) and name**, with "CODE · BAKAAL Real Estate" as a small subtitle. In **All properties** it shows the portfolio mark, "All properties" and "Portfolio · n properties", never one property's logo. The mobile menu does the same |
| 3 | Unit and Account registration said "Managed by Bakaal" | The account type now reads **"Purchased Unit Managed by &lt;selected property&gt;"** (e.g. *Managed by tayo plaza*), with the same name in its explanation, summary and review. The account list's filter does the same. The server still decides and checks the property; the label is display only |

## 2. Root cause

### 2.1 The image of an existing property did not save, or seemed not to

**Evidence (read only, in `bakaal_dev`):**
- No property has ever stored an image (`logoKey` is empty for both).
- No `property.update` or `property.logo_set` event has been recorded since the image feature was added, while report downloads were recorded in the same period.
- So **no image save ever reached the server**. Uploads failed or were never submitted before the service; this is not a storage, database or caching failure.

**Cause:** for an existing property, the image picker was part of the **long property-details form**:
- **Choosing a file only made a preview.** The note said "Selected: … (saved with the form)". The image was saved only when **Save property**, at the bottom of the details form, was pressed.
- **Anything else invalid blocked it.** Any other refused field on that form (for example contact e-mail or capacity) refused the whole save, image included.
- **Nothing outside the property page changed after a save.** The top bar still showed the fixed BAKAAL logo, so a successful save did not visibly "activate" anything.
- **After the decision of 2026-11-26,** the edit form (and the picker) appears only when that property is the selected one. On another property's page there is nothing to save with.

The storage path itself works:
- upload → server checks → stored PNG → key on the property → private URL with checksum;
- it was proven by the integration tests (11) and the HTTP workflow test;
- it is unchanged.

### 2.2 Stale images

There were none in the code: image URLs carry `?v=<checksum>`, so a new image always has a new URL. The new tests confirm that after a replacement the old URL is gone from the page.

### 2.3 Sidebar branding

The top-left was a **fixed company brand** (BAKAAL logo and "REAL ESTATE MANAGEMENT"), not connected to the selected property.

### 2.4 "Managed by Bakaal"

This was a **hard-coded label** in the account-type cards (`account-create-form.tsx`: "Purchased Unit Managed by BAKAAL", and "BAKAAL bills only the agreed management fee"). Register Unit & Account reuses the same cards, so it showed the same text. The account list's filter tab had the same hard-coded text.

## 3. Implementation

**Image upload and persistence:**
- New `PropertyImageForm` (its own form and **Save image** button) on `/properties/[id]`, and new server action `updatePropertyLogoAction`:
  - a new file → set or replace;
  - **Remove image** then Save → remove;
  - nothing chosen → "Choose an image first…".
- It uses the existing `setPropertyLogo`: server checks on type from the bytes, size ≤ 2 MB and dimensions; `settings.manage`; the property must be the selected one; audited; the old file deleted after the change is saved.
- The details form no longer carries the image for existing properties. Registration of a **new** property still accepts the image (it is saved for the new, auto-selected property).

**Storage:** unchanged architecture (the existing private document storage; no new infrastructure).

**Refresh and cache:**
- The action revalidates the layout, so the page, the top-left branding, the switcher and the dashboard show the new image in the same response.
- The picker is keyed by the image checksum, so it starts afresh and shows the saved image as current.
- No polling.

**Broken images:**
- If a stored file is missing (for example local storage after a redeploy), `/api/properties/[id]/logo` answers with the property's **initials mark** (a generated SVG, not cached) instead of an error.
- The picker also falls back to the initials if an image cannot load.

**Top-left branding:**
- `AppChrome` has a new `brand` (`ChromeBrand`) built in the app layout from the selected property: id, name, code and image checksum, read on every request.
- `BrandBlock` shows the image on a white tile (fixed size, `object-contain`, no stretching), the name (truncated when long, full name on hover) and the subtitle.
- In "All properties": the portfolio mark. Before any property exists: the original BAKAAL logo.
- The mobile drawer uses the same block.

**Registration and account labels:**
- `ManagedByContext`, `accountTypeTitle(type, propertyName)` and `useAccountTypeTitle()` in `account-create-form.tsx`.
- Add Account and Register Unit & Account receive the selected property's name from their pages (server side) and show it in the account-type card, its explanation, the summary and the review.
- The account list's filter says "Purchased Units Managed by &lt;property&gt;" ("…Under Management (all properties)" in All mode).

**Context (unchanged):**
- registration still records in the selected property, validated on the server;
- stale forms are refused;
- "All properties" is read-only (Register Unit and Add Account show the select-property prompt);
- property images can only be changed with the property selected.

## 4. Files changed

| File | Why |
|---|---|
| `src/app/(app)/properties/property-image-form.tsx` (new) | The separate image form with Save image |
| `src/app/(app)/properties/actions.ts` | `updatePropertyLogoAction`; the details action no longer handles the image |
| `src/app/(app)/properties/property-form.tsx` | `withLogo` (image only in registration) |
| `src/app/(app)/properties/[id]/page.tsx` | "Profile image" card (form when editable, the current mark otherwise) |
| `src/app/(app)/properties/logo-picker.tsx` | Falls back to initials if the current image cannot load |
| `src/app/api/properties/[id]/logo/route.ts` | Initials mark instead of an error when the file is missing |
| `src/app/(app)/nav-links.tsx` | `ChromeBrand`, `BrandBlock`: property, portfolio or company identity top-left (header and drawer) |
| `src/app/(app)/layout.tsx` | Builds the brand from the selected property |
| `src/app/(app)/accounts/new/account-create-form.tsx` | Property name in the account type (context, title function, summary) |
| `src/app/(app)/units/new/register-form.tsx`, `src/app/(app)/units/new/page.tsx` | Register Unit passes and shows the property name (type, summary, review) |
| `src/app/(app)/accounts/new/page.tsx` | Passes the selected property's name |
| `src/app/(app)/accounts/page.tsx` | The filter tab label |
| `src/server/property-context.int.test.ts` | +1 test: images stay with their property |
| `scripts/workflow-test.mts` | Image checks moved to the new form and extended; 2 label checks updated from the hard-coded "BAKAAL" to the property's name (they encoded the old behaviour that you asked to change); +2 branding checks |
| `src/server/__baseline__/property-filter-inventory.json` | Re-recorded (one new site: the accounts page reads the selected property's name) |

## 5. Testing (2026-11-26)

### Automated

| Suite | Result |
|---|---|
| Typecheck / lint | Pass / Pass (0 problems) |
| Unit | **151 / 151** |
| Build | Pass |

### Integration (`bakaal_test`, identity verified)

**418 / 418** (43 files); the fixed-date baseline passed unchanged. New: setting, replacing or removing tayo plaza's image never touches Bakaal Tower's, and the reverse. Changing one property's image while the other is selected, or from All properties, is refused.

### HTTP (workflow test; real production build on port 3100, `bakaal_test`): **345 checks pass**

The new and updated checks:
- **Property page:** it has the sectioned details form and a separate image form (the details form has no image field).
- **Saving nothing:** "Save image" with no file says what to do; nothing changes.
- **Fake image:** a fake PNG (really SVG) is refused by the server; nothing changes.
- **Save an image for an existing property:** it is stored and audited, and the **same response** already shows it in the top-left branding (the URL has the new checksum).
- **Persistence:** after navigating to another page, the top-left shows the property's image and name.
- **Access:** the image is served to staff (PNG, private cache), not anonymously.
- **Documents:** the PDF and Excel downloads embed it.
- **Replace:** a new image and a new URL, and the old URL is gone from the page.
- **Missing file:** the initials mark (SVG), not an error.
- **Remove:** "Image removed", and the top bar shows the initials mark.
- **Switching:** with each property selected, Register Unit shows *that* property's brand top-left and "Purchased Unit Managed by &lt;its name&gt;", never the other's. All properties shows the portfolio brand.
- **Add Account** shows the selected property in the account type.
- **Earlier checks still pass:** another property's admin page has no edit or image form; posting its details is refused; selected, the page has both forms.

### Smoke and storage

**Pass.** Their first run in this session failed only because I ran them after the integration suite, which empties the test users they sign in with. Re-run in the documented order (workflow, smoke, storage), both passed.

### Integrity

`db:check`: dev and test, all checks passed.

### Browser testing

**Not performed.** This session has no browser tool. Nothing here is a browser observation: the layout of the top-left block on desktop and phone, the preview, and the look of the image card are **NOT VERIFIED** in a browser (§7).

### Manual verification

None performed by me.

## 6. Data integrity

| Question | Answer |
|---|---|
| Schema changes | **None** in this phase |
| Existing property records changed | **No.** Bakaal Tower (BKL-01, capacity 50) and tayo plaza (22426272, capacity 40) are unchanged, with no image (dev checked read-only) |
| Test data created | Only in `bakaal_test`, by the suites (fictional properties, units, images in `storage/test-documents`). The 5 `@manual.test` users were restored (byte-identical) |
| Existing images overwritten or deleted | None existed in dev. Test images were replaced or removed only in the test storage |
| Production / Neon accessed | **No** |

## 7. Remaining issues

1. **Browser verification by a person is needed.** Restart the dev server first (`npm run dev:restart`), then:
   1. With **Bakaal Tower** selected, open **Properties → Bakaal Tower → Profile image**. Choose a PNG and see the preview, then press **Save image**. Expected: "Image saved"; the logo appears top-left at once; refresh and navigate, and it stays.
   2. **Replace** it with another image, then **Remove** it: the initials (BT) appear.
   3. Switch to **tayo plaza**: top-left shows *tayo plaza* (TP mark). Upload its image; switch back and forth: each shows its own.
   4. **Register Unit & Account** and **Add Account**: the third account type reads "Purchased Unit Managed by tayo plaza" (or Bakaal Tower). Switch property and reload: the label follows.
   5. **All properties:** the top-left shows "All properties · Portfolio · 2 properties"; Register Unit asks you to choose a property.
   6. Narrow the window to phone width: the top-left name is shortened with "…" and the menu drawer shows the same block.
2. **Production images** persist only once R2 is configured (decision D14). Until then a redeploy loses image files, and the initials mark is shown instead (now without broken images).
3. **"Managed by BAKAAL" still appears elsewhere,** where it describes the management company in an existing agreement or occupancy, outside registration: the agreement type label "Management agreement (BAKAAL)", the unit occupancy "Owner · managed by BAKAAL", and the billing CSV account type. I left these unchanged as unrelated to the registration screens. Say if they should also show the property name.

## 8. Git and deployment status

No commit, push, merge or deploy, and no branch change. All existing staged, unstaged and untracked work is preserved. Your dev server (port 3001, now PID 53809, restarted by you) was not touched by me; the test servers used ports 3100 and 3200.
