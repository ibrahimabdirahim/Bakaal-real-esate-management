# JUABOMA — SaaS Transformation: Phase 0 Audit and Architecture Plan

**Status:** audit and design proposal for review (2026-11-27). **Nothing in this document is implemented.** No source code, schema, database, configuration or deployment was changed to produce it.
**Basis:** read-only inspection of the working tree on branch `audit-fixes-2026-10-29` (HEAD `c36b02c`, plus the uncommitted multi-property, property-logo, reports and BBR work: 91 modified and 73 untracked files, all preserved), `prisma/schema.prisma`, the 15 migrations in `prisma/migrations/`, the services in `src/server/`, the pages and routes in `src/app/`, the tests, and the existing documents in `Docs/` (notably `DECISIONS.md`, `DEPLOYMENT.md`, `MULTI_PROPERTY_ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md` and `MULTI_PROPERTY_DECISION_REGISTER.md`).
**Not accessed:** production, Neon and the `.env` files. No test or script was run against any database.

> **Labels used.** **[Existing]** = verified in the code. **[Latent]** = not a defect today (there is one organization), but becomes a vulnerability as soon as a second organization shares the database. **[Defect]** = wrong today. **[Proposal]** = recommended design. **[Decision]** = needs the owner's approval (§24). **[Unverified]** = could not be confirmed from the repository.

---

## 1. Executive summary

The application is a mature single-organization, multi-property system:
- **Stack:** Next.js 16.4.6 (App Router, server actions), Prisma 7 with PostgreSQL 18.
- **Money:** stored in cents, protected by database triggers. Posted financial records are never deleted.
- **Access:** server-side sessions, five roles, and property-level access with a property switcher.
- **Tests:** 47 integration test files, 27 unit test files and a workflow suite.

**The most important finding: the system has no concept of an organization.**
- When a user has access to "all properties" (`User.allProperties`), it means **every property row in the database**.
- Accounts (tenants and owners), staff users, the audit log, unit types and document numbering are **global**, with no owner above them.
- The property-scope helpers in `src/server/properties/access.ts` return **"no filter"** for such a user. So if a second organization were added to the same database today, its administrators would immediately see, and could change, Bakaal's data, and Bakaal's would see theirs. This is the single largest risk and the first thing the transformation must fix.

**The good news: the isolation work is unusually concentrated.**
- Almost every read and write already goes through a small set of helpers in `access.ts`: `scopeIds`, `propertyWhere`, `accountWhere`, `requireRecordAccess`, `requireWorkingProperty` and `currentProperty`.
- The database already enforces property consistency with triggers: an invoice's property equals its unit's property, and a payment can only be allocated to invoices of its own property.
- A static query inventory tool already exists (`src/server/__baseline__/property-filter-check.ts`).
- Organization isolation can therefore be built by placing an organization above the existing property layer, not by rewriting the modules.

**Recommended architecture:**
- **One shared PostgreSQL database.**
- **An `Organization` table.** `organizationId` goes on the root and global tables only:
  - `Building` (the property)
  - `Party` (accounts)
  - `User` (staff)
  - `UnitType`
  - `AuditEvent`
  - `Document`
  - `Expense`, for head-office expenses that have no property
  - `StaffTask`, for tasks that have no property
- **Every other record keeps deriving its owner through its property**, as it does today. Invoices, payments, allocations, credit notes and agreements are **not** given a new column. They cannot be updated once posted (database triggers), and they don't need one.
- **The scope helpers become "fail closed":** a signed-in user's widest scope is "all properties of my organization", never "everything".
- **The Juaboma Super Admin is a separate kind of user,** with a separate table, sign-in and session cookie. It is not a sixth value of the existing `Role` enum, so it can never be granted by an organization administrator.

**Migration of Bakaal:**
- Bakaal becomes organization #1 through additive columns whose existing rows are filled by a column `DEFAULT`. That fills them without row updates, so the append-only and "issued invoice cannot change" triggers are not touched, and **no financial record is modified**.

**First release scope:**
- **Onboarding:** invitation-only. Public registration requests come later.
- **Property quotas:** enforced on the server inside the property-creation transaction, with a row lock on the organization and a database trigger as the final guard.

**Recommended next phase:**
- Phase 1 builds the organization foundation and the Bakaal migration, together with the fail-closed scope helpers.
- **Prerequisite:** the current multi-property release, which is still uncommitted and not deployed, is committed and released first. Juaboma builds on it (decision J-D1).

---

## 2. Existing architecture overview

| Layer | What exists [Existing] | Where |
|---|---|---|
| Framework | Next.js 16.4.6, React 19.3, App Router; pages under `src/app/(app)/`, sign-in at `src/app/login/` | `package.json` |
| Request guard | `src/proxy.ts` (the Next 16 "proxy", formerly middleware): CSP with a per-request nonce, and a redirect to `/login` when no `bakaal_session` cookie is present. It is **optimistic only**: every page and action validates again on the server | `src/proxy.ts` |
| Server actions | Every form posts to an action in `src/app/(app)/**/actions.ts`, wrapped by `runAction()`. The wrapper resolves the actor, refuses stale property context (`staleContext`), blocks duplicate submissions (`claimSubmission`, in memory) and maps errors to form state. Services check permissions again | `src/server/action.ts`, `src/server/form-guard.ts` |
| Route handlers | `/api/health` (public), `/api/documents` (POST upload, same-origin check), `/api/documents/[id]` (GET download, DELETE staged), `/api/accounts/[id]/context`, `/api/billing-report` (CSV), `/api/properties/[id]/logo`, `/api/session/property`, `/reports/download`, `/reports/export/[report]` | `src/app/api/**`, `src/app/(app)/reports/**/route.ts` |
| Services | Business logic per domain:<br>• `property.ts`: units, accounts, agreements<br>• `finance.ts`: invoices, payments, allocations, credit notes<br>• `billing.ts`: billing runs<br>• `operations.ts`: expenses, staff, work orders<br>• `salaries.ts`, `move-out.ts`, `documents.ts`, `reports.ts`, `properties.ts`, `admin.ts` | `src/server/services/` |
| Access layer | Roles (what you may do) in `permissions.ts`; property access (where) in `access.ts` | `src/server/auth/`, `src/server/properties/` |
| Database | PostgreSQL through `@prisma/adapter-pg` (one `PrismaClient` per process); 15 migrations with many triggers and check and exclusion constraints | `src/server/db.ts`, `prisma/` |
| Reports | One calculation per report produces a `ReportDoc`, rendered as screen, PDF (`reports/pdf.ts`) and Excel (`reports/xlsx.ts`), written without dependencies | `src/server/reports/` |
| Storage | Private documents on local disk or in an S3-compatible bucket (Cloudflare R2 planned). Random keys `YYYY/MM/uuid.ext` | `src/server/storage.ts` |
| Logging | Structured JSON lines; optional error webhook (`ERROR_ALERT_WEBHOOK_URL`); `onRequestError` instrumentation | `src/server/log.ts`, `src/instrumentation.ts` |
| Background jobs | **None.** Clean-ups run inline: ended sessions are purged at sign-in, abandoned uploads at the next upload. Nothing is scheduled | — |
| Notifications | **None sent.** The Notices page builds reminder text; the system sends no e-mail or SMS. No e-mail library or provider is present | `src/app/(app)/notices/` |
| Deployment | Render (one instance), Neon PostgreSQL 18 (pooled plus direct URLs), Cloudflare R2 for documents (set-up **not done yet**, per `DEPLOYMENT.md`) | `Docs/DEPLOYMENT.md` |

## 3. Existing application functionality

All verified in the code; each module reads and writes through the services named above.

- **Properties:**
  - `Building` is the property. It has a code, type, status (ACTIVE, INACTIVE or ARCHIVED), contact details and a logo.
  - Optional `Block`s group units.
  - Only organization-wide administrators can register, activate or archive a property (`properties.ts`).
- **Units:**
  - Unit numbers are unique per property; readiness is recorded per unit, and units can be retired.
  - Unit types are a built-in list plus staff-added `UnitType` rows. **That table is global.**
- **Accounts (`Party`):**
  - One record per person or company. **The table is global** (decision D5), with `originBuildingId`.
  - An account is visible where it has agreements, invoices or payments.
  - Duplicates are refused across **all** accounts by normalized e-mail, phone or ID number (`findDuplicates`).
- **Agreements:**
  - RENTAL, OWNERSHIP or MANAGEMENT. The management agreement is "Managed by BAKAAL": the organization manages an owner's unit for a fee.
  - Agreements also carry approved recurring charges, deposits (agreed only, never billed) and expiry.
- **Billing:**
  - Monthly billing runs with preview.
  - `BilledCharge` makes billing exactly-once per charge and month (unique key plus an append-only rule).
  - Manual invoices are subject to separation of duties.
- **Invoices, payments, allocations, credit notes:**
  - An issued invoice is immutable (`Invoice_protect` trigger).
  - Payments go from PENDING to VERIFIED (independent verifier), REJECTED or REVERSED.
  - Allocations are reversible but never edited.
  - Credit notes are append-only.
  - The settlement statuses come from one shared rule (`src/server/ledger.ts`).
- **Expenses and salaries:**
  - Expenses go DRAFT → SUBMITTED → APPROVED or REJECTED → PAID.
  - Organization (head-office) expenses have no property and can be shared out by `ExpenseAllocation` (D10).
  - Salary payments are expenses with protected fields.
- **Maintenance:** work orders with quotes, linked to units or move-outs.
- **Staff and tasks:** `StaffMember` records (service staff, not login users) and `StaffTask`s.
- **Move-outs:** notice, inspection, handover and financial review, then finalization ends the rental. Guarded by triggers.
- **Documents:** staged upload, then attachment to a record. Soft removal only; files live in private storage behind a permission-checked download.
- **Reports:**
  - The catalog in `reports/catalog.ts`: statements, arrears, expenses, month-on-month, year-on-year, property grouping, the revenue streams, rent roll, occupancy, collections and reconciliation.
  - Exports as PDF, Excel and CSV; every export is audited.
- **Dashboard:** a per-property dashboard plus the portfolio comparison (`portfolioComparison`).
- **Settings:** property billing policies (proposed, then approved), staff users and roles, and per-user property access.
- **Audit log:** append-only `AuditEvent` (a trigger blocks UPDATE, DELETE and TRUNCATE). It is scoped by property, and salary details are redacted for roles without salary access.

## 4. Existing authentication and authorization

**Authentication** [Existing], in `src/server/auth/session.ts`:
- **Sessions:** server-side. The browser holds a random 32-byte token in `bakaal_session` (httpOnly, SameSite=Lax, Secure in production); the database stores only its SHA-256 hash.
- **Timeouts:** 12-hour maximum and a 60-minute idle limit.
- **Passwords:** hashed with scrypt (`password.ts`), at least 12 characters.
- **Lockout:** after 5 failed sign-ins the account is locked for 15 minutes, counted atomically in the database.
- **Per-address limit:** 30 failures per 15 minutes per network address, held **in memory** (`rate-limit.ts`).
- **Timing:** unknown e-mail addresses take the same time to reject as wrong passwords.
- **Session revocation:** all of a user's sessions end on a password reset, deactivation or role change.
- **Account recovery:** none self-service. An administrator resets the password and shows a temporary one once. Staff are created the same way.

**Authorization** [Existing]:
- **Roles:** five global roles: ADMIN, MANAGER, FINANCE, OPERATIONS and AUDITOR. Their 41 permissions are bundled in `src/server/auth/permissions.ts`.
  - The matrix is still marked provisional (DECISIONS C17).
  - `ROLE_LABELS.ADMIN` reads "System administrator".
- **Property access** (`User.allProperties` or `UserPropertyAccess` rows) says *where* a user works. The same role applies in every property they reach (D7).
- **Actor:** `getActor()` builds it as `{ id, email, name, role, propertyIds: "ALL" | string[], propertyId }`. The selected property comes from the `bakaal_property` cookie and is re-validated on every request (`selectedProperty`).
- **Enforcement:** pages call `requirePage(permission)`. Services call `requirePermission`, then the property checks in `access.ts`. A record of an unreachable property is reported as "not found" (`PropertyAccessError`, a 404 in routes).
- **"All properties" is read-only.** Every change needs one selected property (`requireOperationalContext`, decision 2026-11-26).
- **Organization-level work is gated by `hasOrganizationAccess(actor)`,** meaning `propertyIds === "ALL"`. This covers staff accounts (FSA-01 fix), property registration, property access and head-office expenses.
- **Scripts and tests:** an actor without `propertyIds` or `propertyId` (scripts, tests) is treated as organization-wide and works on the **first building in the database** (`currentProperty`, `getBuilding`).

**Conclusion for SaaS:** the server-side enforcement style is sound and must be kept. What is missing is the boundary above the property: "ALL" and "organization-wide" need an organization to be relative to.

## 5. Current database architecture

The models, grouped by how they relate to ownership [Existing]:

| Group | Models | Owner today |
|---|---|---|
| Property root | `Building` | none (top level) |
| Property-direct (`buildingId` column) | `Unit`, `Agreement`, `BuildingPolicy`, `BillingRun`, `Invoice`, `Payment`, `StaffMember`, `WorkOrder`, `Block`, `ExpenseAllocation`, `UserPropertyAccess` | `Building` |
| Property-optional | `Expense.buildingId?` (null = organization expense), `StaffTask.buildingId?` | `Building` or "organization" (which today means everything) |
| Derived (through a parent) | `AgreementCharge`, `InvoiceLine`, `BilledCharge`, `CreditNote`, `PaymentAllocation`, `MoveOut`, `MeterReading`, `Document` (polymorphic `ownerType`/`ownerId`) | parent's `Building` |
| Global | `Party`, `User`, `Session`, `AuditEvent` (`buildingId` optional), `DocumentSequence`, `UnitType` | **none** |

**Global unique keys** that become cross-organization problems [Latent]:

| Key | Problem |
|---|---|
| `User.email` | One person can be in only one organization. Creating a staff account reveals that an e-mail is already registered elsewhere ("A staff account with this e-mail already exists") |
| `Building.code` | Another organization's code is refused, which reveals it |
| `Invoice.number`, `Payment.receiptNumber`, `CreditNote.number`, `Expense.number`, `WorkOrder.number` | Numbers come from global `DocumentSequence` rows (`nextNumber`, `common.ts`). They are shared across organizations, and gaps reveal other customers' volume |
| `Payment @@unique([method, reference])` | An M-Pesa or bank reference recorded by one organization blocks, and reveals to, another |
| `UnitType.key` | One organization's custom type names would appear for all |

**Database protections** [Existing] that the migration must preserve and must not trip:
- **Immutability triggers:** `Invoice_protect` (an issued invoice cannot be updated or deleted), `InvoiceLine_protect`, `Payment_protect`, `PaymentAllocation_protect` / `_no_delete`, `CreditNote_no_change`, `BilledCharge_no_change`, `BillingRun_no_change`, `Expense_protect`, `ExpenseAllocation_no_change`, `Document_protect`, `MeterReading_append_only`, `AuditEvent_append_only` / `_no_truncate`, `MoveOut_guard`, `Agreement_rental_end_via_move_out`.
- **Property-consistency triggers:** `Invoice_property_guard`, `Payment_property_guard`, `PaymentAllocation_property_guard`, `Agreement_property_guard`, `Unit_property_guard`, `WorkOrder_property_guard`, `Expense_property_guard`, `StaffTask_property_guard`, `BillingRun_property_guard`, `ExpenseAllocation_guard`, `Building_code_immutable`.
- **Exclusion constraints:** no overlapping agreements; one open move-out per agreement; one salary payment per staff member and month.

## 6. SaaS transformation requirements

These are derived from the brief and checked against the code:

1. **Organization identity and hard isolation.** No organization reads, changes, counts or learns of another's records. That covers lists, records by id, exports, documents, the audit log, duplicate checks, unique-key errors and dropdowns.
2. **Platform administration,** separate from customer administration, with no default access to customer financial records.
3. **Onboarding** by invitation (first release) and later by registration request with approval.
4. **Organization administration:** profile, properties within a quota, staff invitations and roles, all scoped to the organization.
5. **Property quotas** enforced on the server, safe under concurrency.
6. **Bakaal becomes organization #1** with no data loss and no change to any financial record.
7. **Preserve every existing rule:** billing, payments, approvals, move-out, immutability, audit, reports and their figures (the fixed-date baseline `src/server/__baseline__/phase0-baseline.int.test.ts` must stay identical for Bakaal).
8. **Commercial operations:** e-mail (none today), persistent storage (R2 not done), monitoring, backups, rate limits that work across instances, and Juaboma branding with each organization's own name on its documents.

## 7. Proposed Juaboma architecture

### 7.1 Tenancy model [Proposal] [Decision J-D2]

| Option | Isolation | Cost and operations | Fit with this code |
|---|---|---|---|
| A. Database per organization | Strongest | One Neon database or branch per customer, with migrations run N times; connection pools multiply; cross-customer platform metrics need fan-out | Poor: global sequences, scripts and the one `PrismaClient` would all need tenant routing |
| B. Schema per organization | Strong | Migrations N times; Prisma has weak support for dynamic schemas | Poor |
| **C. Shared database, organization key (recommended)** | Strong **if** enforced centrally and tested; can be hardened later with PostgreSQL row-level security | One database, one migration path, cheap | **Good.** It reuses the existing property layer: the organization is placed above `Building` |

**Recommendation: option C**, with three layers of enforcement:

1. **Application (primary):**
   - `Actor` gains `organizationId`, resolved from the session.
   - Every scope helper in `access.ts` is bounded by it.
   - The global models get an `organizationId` filter.
2. **Database consistency (secondary):** new triggers refuse any row whose organization differs from its parent's. For example:
   - an `Agreement`, `Invoice` or `Payment` whose `Party.organizationId` differs from its `Building.organizationId`;
   - a `UserPropertyAccess` row joining a user and a property of different organizations.
   This mirrors the existing `*_property_guard` triggers.
3. **Database row-level security (optional, later):** evaluated in the security phase (J-D14). It needs the organization set per transaction (`SET LOCAL app.org_id`), which interacts with Neon's pooled connections and Prisma's transaction handling. It is valuable defence in depth, but too large to combine with the foundation.

### 7.2 Where the organization key lives [Proposal]

- **Root and global tables get `organizationId`:**
  - `Building`
  - `Party`
  - `User` (customer staff)
  - `UnitType`
  - `AuditEvent` (nullable for platform events)
  - `Document`
  - `Expense` (needed for organization expenses with no property; set on every expense for simple filtering)
  - `StaffTask` (for tasks with no property)
  - `DocumentSequence`, by key prefix or a column (see J-D9)
- **Every property-direct and derived table keeps deriving its organization through `Building`.**
  - The reason is practical as well as tidy: issued invoices, posted payments, allocations, credit notes and billed charges **cannot be updated** (triggers), so a per-row back-fill on those tables is impossible without disabling the protections. That is out of the question.
  - They also don't need the column: every query on them is already filtered by `buildingId`, and the building filter becomes organization-bounded.

### 7.3 Request flow after the change [Proposal]

```
Browser ── cookie ──> proxy.ts (CSP, optimistic redirect; unchanged)
   │
   ▼
getActor(): session → user (organizationId, role, property access)
   → organization status check (suspended ⇒ no actor)
   → reachable properties = properties of THIS organization (∩ granted ids)
   → selected property validated against that set
   ▼
Actor { id, organizationId, role, propertyIds: string[] /* never "ALL" */, propertyId }
   ▼
Service: requirePermission → access.ts scope (always a concrete id list) → Prisma query
   ▼
PostgreSQL: property guards + new organization-consistency guards
```

**The key change:** `propertyIds` is resolved to the organization's concrete property ids when the session is read. `"ALL"` stays as a *flag* ("organization-wide") but **never** means "no filter". `scopeIds()` then always returns a list. Every one of the functions that today turn "null scope" into `{}` becomes fail-closed:
- `propertyWhere`
- `accountWhere`
- `auditScope`
- `requireAccountAccess`
- `accountVisible`

### 7.4 Platform side [Proposal]

- **Separate route group `src/app/(platform)/`,** ideally on a separate host (for example `admin.<domain>`, J-D15).
- **Separate models:** `PlatformUser` and `PlatformSession`.
- **Separate cookie** (`juaboma_platform_session`) and a separate `getPlatformActor()`.
- The platform code calls a small set of platform services. These read organization metadata and **aggregate counts** only: properties, users, last activity. They do not import the financial services.

---

## 8. Proposed database model [Proposal — do not apply]

Names follow the existing Prisma style. "New" = new model; "Modify" = additive columns on an existing model.

```prisma
// NEW — a customer organization (Bakaal is the first).
model Organization {
  id                String             @id @default(cuid())
  name              String
  slug              String             @unique          // url-safe, immutable once active
  status            OrganizationStatus @default(PENDING)
  statusReason      String?
  statusChangedAt   DateTime?
  propertyLimit     Int                                  // quota; CHECK (propertyLimit >= 0)
  contactName       String?
  contactEmail      String?
  contactPhone      String?
  country           String?
  /// Display name on documents and labels ("Managed by <shortName>"); defaults to name.
  shortName         String?
  logoKey           String?            @unique
  createdAt         DateTime           @default(now())
  createdByPlatformUserId String?
  updatedAt         DateTime           @updatedAt
  activatedAt       DateTime?
  suspendedAt       DateTime?

  buildings   Building[]
  users       User[]
  parties     Party[]
  invitations OrganizationInvitation[]
  quotaChanges PropertyQuotaChange[]
}

enum OrganizationStatus { PENDING ACTIVE SUSPENDED CLOSED }

// MODIFY — additive; existing rows filled by DEFAULT '<bakaal-org-id>' in the migration, then DEFAULT dropped.
// Building:    organizationId String  (NOT NULL, FK, @@index([organizationId, status]))
//              code: drop global @unique → @@unique([organizationId, code])
// Party:       organizationId String  (NOT NULL, FK, @@index([organizationId]))
// User:        organizationId String  (NOT NULL, FK) — one organization per user in v1 (J-D4)
//              email: keep global @unique in v1 (sign-in by e-mail needs it); revisit with memberships
// UnitType:    organizationId String  — key: @unique → @@unique([organizationId, key])
// AuditEvent:  organizationId String? (null = platform event)  @@index([organizationId, occurredAt])
// Document:    organizationId String  (NOT NULL) @@index([organizationId, ownerType, ownerId])
// Expense:     organizationId String  (NOT NULL) @@index([organizationId, status])
// StaffTask:   organizationId String  (NOT NULL)
// Payment:     @@unique([method, reference]) → organization-scoped (J-D10; needs Payment.organizationId,
//              filled by DEFAULT for history and by trigger from Building for new rows; never an UPDATE)
// DocumentSequence: key gains an organization prefix for NEW organizations (J-D9)

// NEW — platform operators (Juaboma staff). Not a User; cannot be created from any customer screen.
model PlatformUser {
  id               String    @id @default(cuid())
  email            String    @unique
  name             String
  passwordHash     String
  role             PlatformRole                // OWNER | OPERATOR | SUPPORT_READONLY
  isActive         Boolean   @default(true)
  mfaSecret        String?                     // TOTP (recommended before go-live; J-D13)
  failedLoginCount Int       @default(0)
  lockedUntil      DateTime?
  lastLoginAt      DateTime?
  createdAt        DateTime  @default(now())
  sessions         PlatformSession[]
}
model PlatformSession { /* same shape as Session: tokenHash @unique, expiresAt, lastSeenAt, revokedAt */ }

// NEW — invitation (first onboarding method). Token stored only as a SHA-256 hash, like sessions.
model OrganizationInvitation {
  id             String           @id @default(cuid())
  organizationId String
  email          String
  name           String?
  role           Role                          // ADMIN for the first organization administrator
  allProperties  Boolean          @default(false)
  tokenHash      String           @unique
  status         InvitationStatus @default(PENDING)   // PENDING ACCEPTED REVOKED EXPIRED
  expiresAt      DateTime
  invitedByPlatformUserId String?
  invitedByUserId         String?
  acceptedUserId String?
  acceptedAt     DateTime?
  createdAt      DateTime         @default(now())
  @@index([organizationId, status])
  @@index([email])
}

// NEW (Phase 4b, not first release) — public registration request.
model OrganizationRegistrationRequest {
  id, organizationName, contactName, email, phone, businessInfo?, requestedProperties Int?,
  emailVerifiedAt?, status (SUBMITTED | EMAIL_VERIFIED | APPROVED | REJECTED), reviewedById?, reviewedAt?,
  decisionReason?, organizationId? (set on approval), createdAt, sourceIp hash (abuse control)
}

// NEW — append-only history of quota changes (also mirrored in the platform audit log).
model PropertyQuotaChange {
  id             String   @id @default(cuid())
  organizationId String
  previousLimit  Int
  newLimit       Int
  reason         String
  changedById    String   // PlatformUser.id
  createdAt      DateTime @default(now())
}
```

**Reused unchanged:**
- `Session`
- `UserPropertyAccess` (gains an organization-consistency trigger)
- `Role` and `permissions.ts` (as organization roles)
- every financial and operational model

**Not recommended for the first releases:**
- **`OrganizationMembership`:** many organizations per user. Until there is a real need, one organization per user is simpler and safer (J-D4); the table can be added later without breaking changes.
- **`OrganizationUsage`:** usage is computed with `count(Building where organizationId and status ≠ ARCHIVED)`; a stored copy would drift.
- **`OrganizationSubscription`:** billing and plans are out of scope until decided (J-D16).
- **A separate `OrganizationAuditLog`:** the existing `AuditEvent` with `organizationId` covers organizations, and a null `organizationId` marks platform events. Platform reads use a dedicated service.

---

## 9. Platform Super Admin design [Proposal]

### 9.1 Identity and protection
- **`PlatformUser` is a separate table with its own sign-in page** (`/platform/login`) and its own session cookie. It is not a value of `Role`. No customer screen, server action or script for customers can create one.
  - The only path is a terminal script (like `scripts/create-admin.mts`) run by the owner, plus an OWNER-only screen to invite further operators.
- **More than one platform administrator is supported.** Platform roles:
  - **OWNER:** everything, including managing operators and quotas.
  - **OPERATOR:** organizations, invitations, quotas.
  - **SUPPORT_READONLY:** read organization metadata.
  - At least one active OWNER must remain (same pattern as `updateUser`).
  - Two-factor sign-in (TOTP) is recommended before the first external customer (J-D13).
- **Platform users have no `organizationId`.** They cannot pass `getActor()` and therefore cannot reach any customer page or service.
  - Viewing customer records ("support access") is **not** in v1 (J-D13). If it is added later, it should be time-limited, reason-stated, shown to the customer and audited.

### 9.2 Dashboard metrics
These come from metadata and counts only, never from invoice, payment or account contents:
- **Organizations:** total and by status (pending, active, suspended, closed).
- **Organizations created over time:** a monthly series from `Organization.createdAt`.
- **Properties:** platform total, by status; usage against limit per organization, with a list of organizations at or over their limit.
- **Users:** registered (active customer staff), and active in the last 7 and 30 days (`User.lastLoginAt`).
- **Invitations:** pending, expired, accepted (last 30 days).
- **Registration requests** awaiting review (Phase 4b).
- **Security indicators:**
  - failed sign-ins and lockouts (from `auth.*` audit events, counted);
  - suspended organizations with recent sign-in attempts;
  - platform sign-ins.
- **Operational indicators:** `/api/health` status, latest migration, storage writable, recent error count (from logs or the webhook) [Unverified: no metrics store exists today].

### 9.3 Organization management actions (safest implementation)

| Action | Implementation notes |
|---|---|
| List / view organization | Metadata plus counts; property names and codes, user names, e-mails and roles. No financial data |
| Create organization | Creates `PENDING` with a limit (default J-D7), then sends an invitation to the first administrator. Audited as a platform event |
| Invite | §10 |
| Approve / reject registration request | Phase 4b; approval creates the organization and the invitation in one transaction |
| Suspend / reactivate | Status change with a required reason, in one transaction with the audit event. On suspension, every session of the organization's users is revoked (as `revokeAllSessions` does per user). Data is untouched |
| Set property limit | Writes `PropertyQuotaChange` and the audit event in one transaction. Decreasing below usage is allowed and blocks new properties only (J-D8) |
| Edit organization information | Name, contact details, short name. `slug` stays immutable once active |
| Assign organization administrator | Only by **invitation** (the platform never sets a customer's password). If the last administrator is locked out, the platform issues a new administrator invitation, which is audited and visible to the organization |
| Review organization activity | Counts and timestamps (last sign-in, properties created). Audit event *summaries* for organization administration events only (user, property and settings actions), never financial events |
| View users, properties, usage | Read-only lists as above |
| Close organization | Out of v1 scope. Needs an export and retention policy (J-D12) |

---

## 10. Organization onboarding design [Proposal]

**Recommendation for the first release: invitation-only (J-D5).** Public registration is not enabled until abuse controls, e-mail verification and a review queue exist (Phase 4b).

**Invitation flow:**
1. **Platform creates the invitation.**
   - A platform operator creates the organization (`PENDING`, with a property limit).
   - They invite the first administrator: name, e-mail, role ADMIN, all properties, expiry (default 7 days, J-D5).
   - A 32-byte random token is generated; only its SHA-256 hash is stored, as for sessions.
   - The e-mail contains `https://<app-host>/invite/<token>`. *Needs an e-mail provider: none exists today (J-D6).*
2. **The recipient opens the link.**
   - The token is checked: hash lookup, status PENDING, not expired.
   - The page shows the organization name and the invited e-mail (read-only).
3. **The recipient sets a password** (12+ characters, the same `passwordProblem`).
   - In one transaction: `User` created with `organizationId`, `role=ADMIN`, `allProperties=true`; invitation set to ACCEPTED; organization set to ACTIVE if it was PENDING; audit events.
   - The invitation link counts as e-mail verification, because the token reached that inbox.
4. **First login:** the organization has 0 properties, so the dashboard shows "Register your first property", which uses the existing `createProperty` within the quota.
5. **Expiry and revocation:** expired or revoked tokens show a neutral "This invitation is no longer valid". Re-inviting creates a new token, and the old one is revoked.

**Registration request flow (Phase 4b):**
1. A public form collects organization, contact, e-mail, phone and requested properties. It has a rate limit per address and a bot check.
2. A verification e-mail is sent. The request becomes `EMAIL_VERIFIED` only after the link is used.
3. Platform review: approval creates the organization and the invitation (above). A rejection keeps a reason; the requester is told generically.
4. Nothing becomes usable until the invitation is accepted.

**Security notes:**
- Tokens are single-use and hashed; they never appear in logs (as in `audit.ts`, which drops keys matching `/token|hash/`).
- The invite page answers identically for unknown and expired tokens.
- A user may already exist with the e-mail. In v1 (one organization per user) the invitation is refused for the platform operator to resolve, and the invitee sees nothing about other organizations.

---

## 11. Organization administration [Proposal]

**The Organization Admin is the existing ADMIN role plus organization-wide access** (`allProperties = true`) within one organization. This is exactly what `hasOrganizationAccess` already gates. No new customer role is needed.
- `ROLE_LABELS.ADMIN` changes from "System administrator" to "Organization administrator" (a label change only).
- The other roles keep their meanings.

What the organization admin can do, mapped to existing code:

| Capability | Existing code | Change needed |
|---|---|---|
| Organization profile | none (only per-property settings) | New `/settings/organization` page: name, short name, contact details, logo. Feeds document headers instead of "BAKAAL" |
| Manage properties | `properties.ts` `createProperty`, `updateProperty`, `setPropertyStatus` | Organization-bounded and quota-checked (§12) |
| View usage and limit | none | Banner on `/properties`: "3 of 5 properties used" |
| Invite staff | `createUser` (temporary password shown once) | v1 can keep the temporary-password method, organization-scoped. Phase 4 switches to e-mailed invitations (`OrganizationInvitation` with `invitedByUserId`) |
| Manage staff and roles | `listUsers`, `updateUser`, `resetUserPassword`, `setUserPropertyAccess` | Every query and update filtered by `actor.organizationId`. Target user loaded **with** the organization filter (404 otherwise) |
| Reports | existing catalog | Unchanged; the scope becomes organization-bounded |
| Own records only | `access.ts` | §13 |

**Role conflicts and gaps found:**
1. **Global "at least one admin" rules** [Latent]:
   - `updateUser` counts every active ADMIN in the database (`admin.ts:60`).
   - `setUserPropertyAccess` counts every organization-wide ADMIN (`properties.ts:264`).
   - With two organizations, Bakaal's last administrator could be demoted because another organization has admins. These counts must be per organization.
2. **Self-approval colleague count** [Latent]: `otherHolders` (`self-approval.ts:41`) counts colleagues across every organization when no property is given, so the audited "others could have done it" figure would be wrong.
3. **Manager dropdowns list every user in the database** [Latent]: `properties/page.tsx:23`, `properties/[id]/page.tsx:40`. Separately, `managerUserId` is **not validated** server-side (`properties.ts`); that is low impact today [Defect, Low].
4. **The ADMIN role holds every permission,** including `approvals.self_exception`. That is acceptable inside one organization. The platform must never rely on it: platform powers live in `PlatformUser`, never in `Role`.
5. **The role matrix is still provisional** (C17). Juaboma should not widen it. Commercial customers may later ask for custom roles (out of scope).

---

## 12. Property quota architecture [Proposal]

**Definitions** (J-D7):
- **Limit:** `Organization.propertyLimit`.
- **Usage:** `count(Building where organizationId = X and status <> 'ARCHIVED')`.
  - INACTIVE properties count, because they are being set up and hold units and accounts.
  - ARCHIVED ones do not count, but **restoring** one needs free room.
- **Remaining:** `max(0, limit − usage)`.

**Enforcement** (backend; the UI only displays):
1. **Service: `createProperty`**, which already runs in a transaction with an advisory lock (`properties.ts:115`). Change it to:
   - lock the organization row: `SELECT … FROM "Organization" WHERE id = $org FOR UPDATE`. This replaces the global `hashtext('bakaal.property.register')` lock, which would otherwise serialize every customer's registrations.
   - read the organization status (must be ACTIVE) and the limit;
   - count usage, and refuse with `BusinessError("Your organization has used all 5 of its properties. Contact Juaboma to increase the limit.")` when `usage >= limit`;
   - insert.
   - **The same check applies** when restoring an archived property (`setPropertyStatus` from ARCHIVED).
2. **Race safety:**
   - Two simultaneous requests both take the organization row lock in turn, so the second sees the first's insert. This is the same pattern already used for duplicate-account checks.
   - Platform quota changes take the same lock, so a decrease and a creation cannot interleave.
3. **Database final guard:** a `BEFORE INSERT` trigger on `Building`, plus `BEFORE UPDATE OF status` for the archived-to-active and archived-to-inactive changes. It re-counts under the same row lock and raises "property limit reached". This holds even if a future code path or script forgets the service check.
4. **Over quota:**
   - If a limit is lowered below usage, nothing is archived or blocked. Existing properties keep working fully; only new or restored properties are refused.
   - The UI shows "5 of 3 used: over the limit".
5. **Migration:** Bakaal's limit is set to at least its current count (J-D7: suggested `max(current, agreed number)`), so nothing changes for Bakaal.
6. **UI indicators** (display only): on `/properties` and in the organization settings, "3 of 5 properties used — 2 remaining". When usage reaches the limit, the "Register property" button explains why it is unavailable. The server still refuses directly posted requests.
7. **Audit:**
   - every quota change: a `PropertyQuotaChange` row plus a platform audit event (before, after, reason, operator);
   - every refused creation because of the quota: an organization audit event `property.create_refused_quota`.

---

## 13. Tenant isolation analysis

### 13.1 How isolation works today [Existing]
- Property isolation is server-enforced and well tested (`multi-property.int.test.ts`, `property-context.int.test.ts`, `admin-authority.int.test.ts` and others).
- The chokepoint is `src/server/properties/access.ts`.
- However, the widest scope is unbounded:

```ts
// access.ts:14   accessibleIds(actor)  → actor.propertyIds ?? "ALL"
// access.ts:38   scopeIds(actor)       → null when "ALL" and no property selected
// access.ts:45   propertyWhere(actor)  → {} (NO FILTER) when scopeIds is null
// access.ts:132  accountWhere(actor)   → {} (every Party)  when scopeIds is null
// access.ts:174  recordVisible()       → organization-level record (buildingId null) visible to every "ALL" actor
// session.ts:83  selectedProperty()    → an "ALL" user may select ANY building id in the database
// reports.ts:305 auditScope()          → {} (every audit event) when scopeIds is null
```

### 13.2 How it must evolve [Proposal]
1. **`getActor()`** loads `user.organizationId` and refuses non-ACTIVE organizations. It resolves `propertyIds` to the organization's property ids: all of them when `allProperties`, otherwise the granted ids that are inside the organization.
2. **`scopeIds()` never returns `null` for a session actor.** `propertyWhere`, `relationWhere`, `accountWhere`, `auditScope`, `accountVisible` and `requireAccountAccess` always produce a concrete filter. An organization with no properties gets `{ buildingId: { in: [] } }`, which matches nothing. For global models they add `organizationId`.
3. **`recordProperty()` returns the organization as well as the property.** A record whose organization differs from the actor's is "not found". This covers organization-level expenses and tasks that have no property.
4. **Actor-less paths** (`currentProperty` and `getBuilding` without an actor, and test actors without `propertyIds`) must name an organization explicitly. Scripts take an `--organization` argument; tests get a fixture organization. "First building in the database" is removed.
5. **Global models** are filtered by `organizationId`:
   - `Party` lists, pickers and `findDuplicates`
   - `User` lists and counts
   - `UnitType`
   - `AuditEvent`
   - `Document` search
   - `DocumentSequence` keys
6. **Unique-key errors** become organization-local, so they cannot act as oracles (§5).
7. **A new static check:** the existing `property-filter-check.ts` is extended with an "organization" classification. CI fails on any new `findMany`, `count` or `aggregate` on a global model without `organizationId`, or on a direct model without a scope helper. The tool is text-based, so it supports the review but proves nothing at runtime (its own `LIMITATIONS`); the cross-tenant tests (§20) are the proof.

### 13.3 Module-by-module findings

| Area | Path(s) | Finding | Class |
|---|---|---|---|
| Lists, dashboards, reports, exports (all modules) | `access.ts:38-55`, `reports/data.ts:14`, `services/reports.ts`, `/reports/download`, `/reports/export/[report]`, `/api/billing-report` | All are scoped by `propertyWhere`, which is `{}` for organization-wide actors, so the whole platform's data would be read | [Latent] Critical |
| Property switching | `session.ts:76-88`, `properties/actions.ts:24` | An "ALL" user's cookie may name any building id; `accessibleProperties` for "ALL" lists every building | [Latent] Critical |
| Records by id (IDOR) | `access.ts:153-195` | Checks are property-based, so they are safe once the property set is organization-bounded. Organization-level records (`buildingId` null) are visible to every organization-wide actor | [Latent] Critical (null-property records); safe otherwise after §13.2 |
| Accounts | `access.ts:121-146`, `property.ts:509` | `accountWhere` is `{}`. `findDuplicates` scans **every** account and returns the other account's **name and id** in `DuplicateAccountError` (shown on the form) | [Latent] Critical |
| Staff users | `admin.ts:26-80` | `listUsers` lists all users. `updateUser` and `resetUserPassword` load the target by id with no organization check, so another organization's administrator password could be reset (account takeover) | [Latent] Critical |
| Audit log and activity | `reports.ts:305-310`, `admin.ts` `listAuditEvents`, `recentActivity` | `{}` for organization-wide readers. Events with no property (auth, users, settings, history from before multi-property) would be visible across organizations | [Latent] Critical |
| Documents | `documents.ts:185-200, 286, 312` | Account (PARTY) documents (ID documents, photos) are visible through `accountVisible`, which is true for everyone organization-wide. `searchDocuments` loads every document in the database, then filters | [Latent] Critical |
| Scripts and tests | `access.ts:72-77`, `common.ts:242-259`, `testing.ts:24` | No-session actor = all buildings; "first building in the DB" fallback | [Latent] High (operational mistakes) |
| Property registration | `properties.ts:115, 134` | A global lock, and a duplicate name, address and city check across **all** organizations ("already registered as SUN-02 · Sunrise…") reveals other customers' properties | [Latent] High |
| Admin minimums and self-approval counts | `admin.ts:60`, `properties.ts:264`, `self-approval.ts:41` | Counted across all organizations | [Latent] High |
| Manager pickers | `properties/page.tsx:23`, `properties/[id]/page.tsx:40` | All active ADMIN and MANAGER users of the platform listed (names) | [Latent] High |
| Global unique keys | `schema.prisma:30, 115, 370, 493` | E-mail, property code, numbering, payment reference: cross-organization disclosure and false refusals | [Latent] High (payment ref, e-mail) / Medium (code, numbers) |
| Unit types | `property.ts:270` | Custom unit types are shared by all organizations | [Latent] Medium |
| First-time building set-up | `admin.ts:112` | `db.building.count()` is global, so a new organization's first set-up is refused | [Latent] Medium |
| Lookups by id for labels | `common.ts:300+` `linkableRecords`, `documents.ts` `recordLabels`, `reports.ts` `recentActivity` | They resolve ids that came from already-scoped rows. Low risk, but they should take the organization filter as defence in depth | [Latent] Low |
| Property labels | `components/property-tag.tsx:10` | Loads every building to label rows. Only in-scope rows are labelled | [Latent] Low |
| Logo route | `api/properties/[id]/logo` | Safe once `canAccessProperty` is organization-bounded | [Latent] covered by §13.2 |
| Health route | `api/health` | Public; shows the latest migration name and storage kind. No tenant data | [Existing] Low |
| Rate limit and duplicate-submission memory | `rate-limit.ts`, `form-guard.ts` | Per process; with more than one instance the limits weaken | [Existing] Medium (scaling) |
| Storage keys | `storage.ts:43` | Not organization-prefixed. Access is controlled through the database, so it is not a leak, but it affects per-organization export and deletion | [Existing] Low |
| Background jobs | none | Nothing to isolate today. Any future job must take an explicit organization | — |

---

## 14. Security risk register (tenant isolation)

Severity assumes **a second organization exists**. Today none of these are exploitable across tenants, because there is only one tenant. The two items marked [Defect] are wrong today.

| ID | Risk | Severity | Fix (phase) |
|---|---|---|---|
| JTI-01 | Organization-wide scope means the whole database (`scopeIds` null, then `{}`): every list, dashboard, report and export | **Critical** | Fail-closed scope helpers with organization-bounded property ids (P2) |
| JTI-02 | Property cookie accepts any building id for "ALL" users; the switcher lists every building | **Critical** | Validate against the organization's properties (P2) |
| JTI-03 | Accounts global: `accountWhere` `{}`; `findDuplicates` returns another organization's account name and id | **Critical** | `Party.organizationId`; duplicates checked within the organization only (P1/P2) |
| JTI-04 | Staff user administration global: list, update and reset password of any user | **Critical** | `User.organizationId`; every user query organization-filtered (P2) |
| JTI-05 | Audit log and activity feed global for organization-wide readers, including events with no property | **Critical** | `AuditEvent.organizationId` (DEFAULT back-fill); `auditScope` organization-bounded (P1/P2) |
| JTI-06 | Account documents (ID documents) and document search across organizations | **Critical** | `Document.organizationId`; `canView` checks the organization first; search filtered in SQL (P2) |
| JTI-07 | Organization-level expenses and tasks (`buildingId` null) visible to any organization-wide actor | **Critical** | `organizationId` on `Expense` and `StaffTask`; `recordProperty` returns the organization (P1/P2) |
| JTI-08 | Script and test actors default to "all buildings / first building" | High | Explicit organization for scripts and tests (P2) |
| JTI-09 | Duplicate-property check and lock are global, revealing other customers' properties | High | Per-organization check and lock (P2/P5) |
| JTI-10 | "Last admin" and self-approval counts global, allowing lock-out or false audit figures | High | Per-organization counts (P2) |
| JTI-11 | Manager pickers list all users of the platform | High | Organization-filtered (P2) |
| JTI-12 | `Payment(method, reference)` unique globally: an oracle and false refusals | High | Organization-scoped uniqueness (J-D10, P2) |
| JTI-13 | `User.email` unique globally: "already exists" reveals registration elsewhere | Medium | Generic message; platform resolves (P4); memberships later |
| JTI-14 | Global numbering reveals platform volume; numbers interleave across organizations | Medium | Per-organization sequences for new organizations (J-D9, P2) |
| JTI-15 | `Building.code` and `UnitType.key` unique globally | Medium | Composite unique keys with `organizationId` (P1) |
| JTI-16 | First-time set-up uses a global building count | Medium | Organization count (P2) |
| JTI-17 | In-memory rate limit and submission guard | Medium | Shared store (Postgres table or Redis) before running more than one instance (P10) |
| JTI-18 | Reports load the whole scope into memory (`loadReportData`) | Medium (performance) | Acceptable per organization; monitor; paginate or aggregate in SQL if needed (P10) |
| JTI-19 | Platform and customer sessions must never be interchangeable | High (design) | Separate tables, cookies and host (P3) |
| JTI-20 | Suspended organization's sessions stay valid | High | Status check in `getActor`; revoke on suspension (P3/P7) |
| JTI-21 | Label and lookup helpers by id without an organization filter | Low | Add the filter (P2) |
| JTI-22 | `managerUserId` not validated on the server | Low | **[Defect]** Validate within the organization (P2) |
| JTI-23 | Storage keys not organization-prefixed | Low | `org/<id>/…` for new files; existing keys unchanged (P10) |
| JTI-24 | Public health endpoint shows the migration name | Low | **[Existing]** Acceptable; optionally hide behind a token (P10) |

---

## 15. Bakaal migration strategy [Proposal — not performed]

**Principle:** additive schema, back-fill only by column `DEFAULT`, **no UPDATE of any existing financial row**, and every existing id, number and amount unchanged.

**Why DEFAULT and not UPDATE:**
- `Invoice_protect`, `Payment_protect`, `CreditNote_no_change`, `BilledCharge_no_change`, `Expense_protect`, `Document_protect` and `AuditEvent_append_only` reject row updates.
- PostgreSQL's `ALTER TABLE … ADD COLUMN … NOT NULL DEFAULT '<id>'` fills existing rows **without firing row triggers**.
- The protections therefore stay on and the records are untouched. Only the table definition changes.
- Invoices and payments don't get the column at all (§7.2), except `Payment.organizationId` if J-D10 is chosen.

**Sequence** (one migration, inside a transaction, after a Neon backup branch):
1. `CREATE TABLE "Organization"` and insert Bakaal: a fixed, documented id; name "Bakaal Real Estate Management" (to confirm); status ACTIVE; `propertyLimit` set by J-D7.
2. `ADD COLUMN "organizationId" … NOT NULL DEFAULT '<bakaal-id>'`, plus the FK, on:
   - `Building`
   - `Party`
   - `User`
   - `UnitType`
   - `Document`
   - `Expense`
   - `StaffTask`
   - `AuditEvent` (nullable, filled by the same DEFAULT, then made nullable for future platform events)
   - `Payment`, if J-D10 is chosen
3. `ALTER … DROP DEFAULT` on each, so new rows must name their organization explicitly.
4. Replace the global unique indexes with organization-composite ones:
   - `Building.code`
   - `UnitType.key`
   - `Payment(method, reference)`, if J-D10 is chosen
   This is DDL only. Existing values are already unique, so it cannot fail on data.
5. Add organization-consistency triggers, **on INSERT only**, for new rows:
   - Agreement, Invoice and Payment: the party's organization equals the building's.
   - `UserPropertyAccess`: the user's organization equals the building's.
   - Expense: matches its building, if any.
   - Document: matches its owner, checked at attach.
   Existing rows already satisfy them by construction (everything is Bakaal).
6. Numbering: Bakaal keeps its existing `DocumentSequence` keys and continues its sequences. New organizations get prefixed keys (J-D9). **No historical number changes.**

**What happens to each area:**

| Area | Effect |
|---|---|
| Properties, units, blocks | All rows become Bakaal's properties through `Building.organizationId`; units and the rest follow through `buildingId` |
| Users, staff, permissions | Every user becomes Bakaal staff. Roles and property access are unchanged. Current ADMINs with `allProperties` become Bakaal's organization administrators |
| Accounts, owners, tenants | All `Party` rows become Bakaal's |
| Agreements, invoices, payments, allocations, credit notes, billed charges | **Untouched.** Owned through their building |
| Expenses and allocations | `Expense.organizationId` filled by DEFAULT; allocations are untouched |
| Documents | Filled by DEFAULT; the files in storage are untouched |
| Reports and settings | No data change; scopes become organization-bounded |
| History (audit) | Every existing event becomes Bakaal's (DEFAULT). The trigger is not involved |

**Verification:**
- **Before and after on a restored copy and on `bakaal_test`:**
  - row counts per table;
  - the checksum of every money column (sum and count per table);
  - `npm run db:check` (`scripts/check-integrity.sql`);
  - the fixed-date baseline (`phase0-baseline.int.test.ts`) identical: dashboard, balances, statements, every report, and every PDF and Excel hash;
  - the full integration and workflow suites.
- **Isolation proof:** a second fixture organization in `bakaal_test` with its own data, and the cross-tenant suite (§20) passing.

**Rollback:**
- The migration is additive. The down-path drops the triggers, the composite indexes (restoring the global ones), the columns and the `Organization` table.
- Because no existing row was modified, dropping the columns restores the original data exactly.
- The Neon backup branch taken immediately before is the second fallback.
- The code release is reverted by redeploying the previous commit (as in `DEPLOYMENT.md` §2).
- **A rollback is only clean before a second organization has data.** After that, the rollback plan must first export and remove the other organizations, so a second customer is onboarded only after the stabilization gate (§21).

**Risks:**
- A missed global query that is not yet filtered (mitigated by the static check and the cross-tenant tests).
- `organizationId` forgotten on a new insert (mitigated by NOT NULL with no default, and the triggers).
- Long `ALTER` locks on large tables. The tables are small today, and in PG 11+ `ADD COLUMN` with a constant default is metadata-only.
- The uncommitted multi-property migration must reach production first (J-D1).

---

## 16. Authentication and session strategy [Proposal]

| Topic | Design |
|---|---|
| Kinds of user | (1) Platform users: `PlatformUser`, `/platform`, cookie `juaboma_platform_session`. (2) Organization staff: `User` with `organizationId`, cookie renamed to `juaboma_session`, with a dual-read transition so existing sessions are not cut |
| Claims | No tokens with claims. Sessions stay **server-side** (good: instant revocation). The actor is rebuilt from the database each request (`getActor`, cached per request), so role, organization status and access changes apply immediately |
| Organization context | From `User.organizationId`, never from a URL, cookie or form. The property cookie remains a validated preference *within* the organization |
| Membership verification | v1: the user's single organization. With memberships later, a selected-organization cookie validated against `OrganizationMembership` exactly as the property cookie is today |
| Roles | `Role` stays per organization user; `PlatformRole` only on `PlatformUser`. No code path converts one into the other |
| Invitation acceptance and e-mail verification | §10 (hashed single-use tokens) |
| Password management | Unchanged rules. Add self-service "forgot password" with a hashed, 1-hour, single-use token by e-mail (needs J-D6). Administrator reset stays |
| Session invalidation | Existing `revokeAllSessions` per user, plus per organization on suspension and on organization admin removal |
| Suspended organization | `getActor` returns null with a reason, so the sign-in page says "Your organization's access is suspended. Contact Juaboma." Data is kept. Read-only mode is J-D11 |
| Suspended user | Existing `isActive=false` |
| Organization switching | Not in v1 (one organization per user) |
| Platform security | Separate sign-in rate limits; TOTP 2FA (J-D13); shorter idle timeout (for example 30 minutes); every platform action audited with the operator id |

---

## 17. User experience architecture [Proposal]

**Platform** (`/platform`, new, a small admin UI reusing `src/components/`):
- Dashboard (§9.2)
- Organizations: a list with status, usage "3/5", last activity
- Organization detail, with tabs: Overview, Users, Properties, Invitations, Quota history, Activity
- Invitations; registration requests (4b)
- Platform audit log
- Platform users (OWNER only)
- Platform settings: default limit, invitation expiry, e-mail sender

**Customer (the existing app, kept):**
- **Proven workflows** stay as they are: billing, payments, approvals, move-out and reports.
- **Top bar:** the organization name and logo replace the hard-coded "BAKAAL" (`nav-links.tsx:200-205`, `layout.tsx:107`, `login/page.tsx:63-92`, `document-header.tsx`, `pdf.ts:167-317`, `xlsx.ts:48`, `report-doc.ts:83-132`; 49 occurrences in total). The product name "Juaboma" appears on the sign-in page and in the footer.
- **"Managed by BAKAAL"** (agreement labels, account types, unit status, reports) becomes "Managed by <organization short name>". This is display text only; the stored agreement type `MANAGEMENT` is unchanged.
- **Property selector:** the existing switcher (`property-switcher.tsx`) lists *the organization's* properties. "All properties" means "all of <organization>'s properties". No redesign is needed, because it already validates on the server.
- **Property usage indicator** on `/properties` and in the organization settings.
- **New `/settings/organization`** (organization admins).
- **Staff:** User Management stays, organization-scoped; "Invite staff" is added in Phase 4.
- **Empty state** for a new organization: register a property, then add units, then accounts. The existing `NoBuilding` component already handles "no property yet".

---

## 18. Infrastructure analysis

| Item | Today [Existing / per `DEPLOYMENT.md`] | SaaS need [Proposal] |
|---|---|---|
| Hosting | Render web service, **one instance** (required because limits are kept in memory) | Keep one instance initially. Before scaling out, move the rate limit and submission guard to a shared store |
| Database | Neon PostgreSQL 18; pooled `DATABASE_URL`, direct URL for migrations; `@prisma/adapter-pg` pool per process | Adequate. Connection count grows per instance, not per tenant (shared database). Watch Neon plan limits [Unverified: plan] |
| File storage | Local disk on Render (**not persistent**); R2 bucket and credentials **not done** (D14: mandatory before a second property) | **Blocking prerequisite for any external customer.** R2 private bucket; new keys `org/<orgId>/YYYY/MM/uuid` |
| Backups and restore | Neon backup *branches* taken by hand before migrations; local `pg_dump` backups in `~/Bakaal-db-backups` for dev | Documented, tested restore procedure; per-organization export (needed for closure requests). Point-in-time restore window depends on the Neon plan [Unverified] |
| E-mail | **None** | Transactional provider (invitations, password reset, verification), with SPF, DKIM and DMARC on the domain (J-D6) |
| Authentication | §4 | §16, plus platform 2FA |
| Environment variables | `.env.example`: `DATABASE_URL`, `TEST_DATABASE_URL`, `SHADOW_DATABASE_URL`, `DOCUMENT_STORAGE`, `S3_*`, `DOCUMENT_MAX_MB`, `ERROR_ALERT_WEBHOOK_URL` | Add: e-mail provider key, app and platform base URLs, platform cookie settings. Secrets stay on Render only |
| Logging | JSON lines to stdout; optional error webhook | Add `organizationId` and the platform user id to log context; log retention through Render or a log drain |
| Monitoring | `/api/health` (database, storage, migration) | Uptime monitor, error rate alerts, slow-query visibility (Neon), per-organization usage counts |
| Error handling | `runAction` maps known errors; unknown errors are logged and shown generically | Keep; never include another organization's data in messages (§13: duplicate errors) |
| Rate limiting | Sign-in only, in memory | Shared store; also on invitation acceptance, password reset, registration requests and exports |
| Security headers | CSP with nonce, frame-ancestors none, upgrade-insecure-requests on https, nosniff on downloads | Keep; add HSTS at the host [Unverified: whether Render adds it] |
| Domains | One host [Unverified: the production domain name] | `app.<domain>` for customers, `admin.<domain>` for the platform (separate cookies), `www` for marketing (J-D15) |
| Deployment | Manual migration, Render builds from `main` | Same, plus the stabilization gate before onboarding customers |
| Costs | Render plus Neon plus R2 (free tier 10 GB) [Unverified: current plans] | Grows mostly with storage and database size; the shared database keeps per-customer cost low |

## 19. Performance and scalability risks

- **In-memory reports:**
  - `loadReportData(scope)` loads every invoice, payment, expense, unit and agreement in scope into memory.
  - That is fine for a single organization of Bakaal's size; it is risky for a large customer.
  - Mitigation: organization-bounded scope (it never reads the whole platform), measure per organization, move heavy aggregates to SQL if needed.
- **Document search:** `searchDocuments` loads all documents, then checks each one with several queries (N+1). It must filter in SQL by organization first.
- **Audit log growth:** one shared append-only table. Indexes on `(organizationId, occurredAt)` are needed; partitioning can come later.
- **Global advisory locks:** `bakaal.property.register` and `bakaal.party.contacts` serialize across all customers. They become per organization (lock key includes `organizationId`).
- **Sequences:** one row per key and year, updated with `ON CONFLICT … DO UPDATE`. Per-organization keys spread the contention.
- **One instance:** a single Render instance is a capacity and availability limit. Scaling out needs the shared rate limit and submission store first.
- **Session lookups:** one database read per request (cached per request). This is fine; `Session.tokenHash` is indexed.

## 20. Testing strategy [Proposal]

**Rules:**
- Tests run only on `bakaal_test`. The `_test` name guard is in `src/server/testing.ts`.
- Never production, never Neon.
- `resetTestData()` gains `Organization` and the new tables.
- Test actors get an `organizationId`; there are no more organization-less actors.

| Layer | What to test |
|---|---|
| Unit | Scope helpers always return a concrete filter; settlement statuses unchanged; quota arithmetic; token hashing and expiry |
| Integration and database | Migration on a copy (counts, money checksums, baseline hashes identical); new triggers (cross-organization insert refused); composite unique keys |
| Authentication | Platform vs customer sessions not interchangeable (a platform cookie on a customer route is refused, and the reverse); suspended organization's sessions refused; invitation token single-use and expiry; password reset token |
| Authorization | Every role × organization × property combination for the existing permissions (extend `permissions.int.test.ts`, `admin-authority.int.test.ts`) |
| **Cross-tenant** (new suite, two fixture organizations A and B, each with properties, accounts, invoices, payments, documents, users) | A cannot open B's invoice, payment, account, agreement, unit, work order, move-out, expense or salary payment **by id** (all 404, no name revealed); B's records do not appear in A's lists, dropdowns, dashboard, portfolio, search, reports or exports (PDF, Excel, CSV: row and total comparison); A cannot download B's document or logo; A's duplicate-account check never mentions B; A cannot reset B's user password or change B's user access; A's audit log shows none of B's events; A's admin minimum is unaffected by B's admins; A cannot select B's property via the cookie; number sequences of A and B are independent |
| Property isolation | Existing multi-property suites, unchanged and passing |
| Quota | At limit: refused; concurrent creations (`Promise.all` of N) never exceed the limit; restore from archive respects it; decrease below usage blocks new only; direct action call refused; audit events written |
| Invitations | Accept creates the user in the right organization only; expired, revoked and reused tokens refused with a neutral message; existing e-mail handled without disclosure |
| Suspension | Sign-in refused; open sessions end; data unchanged; reactivation restores access |
| Platform least privilege | Platform services cannot load invoices, payments or accounts (import boundary check plus tests); SUPPORT_READONLY cannot change anything |
| Financial integrity | Fixed-date baseline identical for Bakaal; `db:check`; workflow suite (353 checks today) passing |
| Regression | All 47 integration and 27 unit test files, lint, typecheck, build |
| Browser | Headless Chrome as used for the BBR checks: platform screens; customer screens at 1440, 1100, 800 and 390 px; organization name on headers, PDF and Excel |
| Exports and files | PDF and Excel of organization A contain only A's rows and A's name; document download headers unchanged |
| Static | The extended property and organization filter check (§13.2 point 7) in CI |

## 21. Implementation roadmap [Proposal]

The phases in the brief are **reordered** to fit the code:
- **Tenant isolation must land together with the organization identity,** before any second organization can exist.
- **The Bakaal migration *is* the foundation:** the back-fill makes Bakaal organization #1 on day one.
- **Gate:** no external customer is onboarded until Phase 8 (security testing) passes and R2 is live.

| Phase | Objective | Scope | Depends on | Main files | Risks | Acceptance |
|---|---|---|---|---|---|---|
| **P1 — Organization foundation and Bakaal as organization #1** | Introduce `Organization`; every root and global row belongs to Bakaal; **no behaviour change** | Migration (§15); `Actor.organizationId`; `getActor` loads it; services stamp it on new rows | Multi-property release committed and deployed (J-D1); J-D2, J-D4, J-D9, J-D10 | `schema.prisma`, new migration, `session.ts`, `actor.ts`, `audit.ts`, creators in `property.ts`, `operations.ts`, `documents.ts`, `admin.ts`, `testing.ts` | Trigger interactions; forgetting a stamp | Baseline identical; all suites green; integrity check; counts and checksums equal; rollback rehearsed on a copy |
| **P2 — Tenant isolation core** | Fail-closed scopes; every global model organization-filtered | `access.ts` rewrite (§13.2); global queries (§13.3); composite unique keys; per-organization counts and locks; scripts take an organization; extended static check; **cross-tenant test suite** with two fixture organizations | P1 | `access.ts`, `admin.ts`, `properties.ts`, `property.ts`, `documents.ts`, `reports.ts`, `common.ts`, `self-approval.ts`, pickers in `properties/*` | Missed query sites | Cross-tenant suite green; static check zero exposures; baseline identical |
| **P3 — Platform authentication and Super Admin (read-only first)** | Platform users, sign-in, dashboard and organization list and detail | `PlatformUser`, `PlatformSession`, `(platform)` route group, platform services (counts only), create-platform-owner script | P2 | new `src/server/platform/*`, `src/app/(platform)/*` | Session confusion | Session-separation tests; platform cannot read finance |
| **P4 — Onboarding by invitation** | Create organization, invite admin, accept, activate | `OrganizationInvitation`, e-mail provider, invite pages, staff invitations | P3, J-D5, J-D6 | new invite routes, `admin.ts` | E-mail deliverability; token handling | Invitation tests; manual end-to-end on test |
| **P4b — Registration requests** (optional, later) | Public request, verification, approval | `OrganizationRegistrationRequest`, rate limits, bot check | P4 | — | Abuse | Abuse tests |
| **P5 — Organization administration** | Organization profile, staff management scoped, labels | `/settings/organization`, "Organization administrator" label | P2 | settings pages, `permissions.ts` labels | — | Role tests |
| **P6 — Property quotas** | Enforced limits | `propertyLimit`, `PropertyQuotaChange`, service check plus trigger, UI indicator, platform quota screen | P3, P5, J-D7, J-D8 | `properties.ts`, migration | Race conditions | Concurrency tests |
| **P7 — Organization lifecycle** | Suspend, reactivate | Status in `getActor`, session revocation, sign-in message | P3, J-D11 | `session.ts`, platform services | Locking out the wrong organization | Suspension tests |
| **P8 — Security testing and hardening** | Prove isolation | Full cross-tenant pass, external review or penetration test, RLS evaluation (J-D14), platform 2FA | P2–P7 | — | — | No open Critical or High risks |
| **P9 — Juaboma branding and customer experience** | Organization name everywhere; Juaboma product brand | The 49 "BAKAAL" sites, document headers, PDF and Excel, sign-in, empty states | P5 | §17 files | Report hash changes (expected; review them) | Browser checks; exports show the organization's name |
| **P10 — Production readiness** | Operate commercially | R2 live (already a prerequisite), shared rate-limit store, monitoring, backup and restore runbook, per-organization export, domains, HSTS | parallel from P1; **R2 before the first customer** | `storage.ts`, `rate-limit.ts`, `form-guard.ts`, `DEPLOYMENT.md` | Operational | Restore drill; monitoring alerts tested |

**Rollback for each phase:**
- Each phase is a separate release with an additive migration (if any) and a Neon backup branch.
- P1 and P2 can be rolled back cleanly only while Bakaal is the only organization. This is why no customer is onboarded before P8.

## 22. Dependencies

1. **The multi-property release** (uncommitted work on `audit-fixes-2026-10-29` and the migrations `20261125200000_multi_property_foundation` and `20261126090000_property_logo`, applied to dev and test only) must be committed, reviewed and deployed first (J-D1).
2. **R2 document storage** live in production (`DEPLOYMENT.md` 1b, decision D14).
3. **Rotation of the exposed Neon password** confirmed (`DEPLOYMENT.md` 1a).
4. **An e-mail provider and a domain** (J-D6, J-D15) for Phase 4.
5. **Open owner decisions** that affect the model: D2 numbering (multi-property register, still Pending), D5 account visibility, and C17 role matrix.
6. **The open items** BBR-004, REV-01, REV-02, FSA-06 and FSA-07 are independent of Juaboma, but should be closed or consciously deferred before P1 to keep the baseline stable.

## 23. Risk register (programme)

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| JR-01 | A global query missed, leaking across organizations | Medium | Critical | Fail-closed helpers, static check in CI, cross-tenant suite, P8 review, onboarding gate |
| JR-02 | Migration touches financial rows | Low | Critical | DEFAULT-only back-fill; no UPDATE; checksum and baseline proof on a copy |
| JR-03 | Platform admin reaches customer financial data | Low | High | Separate user table, session and services; import boundary test |
| JR-04 | Onboarding before isolation is proven | Medium | Critical | Formal gate after P8 |
| JR-05 | Bakaal disruption during the transition | Medium | High | No behaviour change in P1; baseline identical; dual-read session cookie |
| JR-06 | Documents lost (local storage on Render) | High today | High | R2 before any customer (already required by D14) |
| JR-07 | Scaling beyond one instance breaks the limits | Medium | Medium | Shared store in P10 before scale-out |
| JR-08 | Scope creep (billing, plans, custom roles) | Medium | Medium | Explicitly out of scope until decided (J-D16) |
| JR-09 | Rollback impossible once a second organization has data | Medium | High | Stabilization gate; export and remove tooling before onboarding |
| JR-10 | E-mail deliverability (invitations in spam) | Medium | Medium | SPF, DKIM and DMARC; a fallback "copy invitation link" for operators |

## 24. Decisions requiring the owner's approval

| ID | Decision | Recommendation |
|---|---|---|
| J-D1 | Build Juaboma on top of the multi-property release, which must be committed and deployed first | **Yes:** release multi-property first |
| J-D2 | Tenancy model | **Shared database with an `organizationId` on root and global tables;** the rest derives through the property |
| J-D3 | Platform Super Admin as a separate user type (table, sign-in, cookie, host) | **Yes,** never a customer `Role` |
| J-D4 | One organization per staff user in v1 | **Yes;** memberships later if needed |
| J-D5 | First-release onboarding | **Invitation-only;** expiry 7 days; registration requests in P4b |
| J-D6 | E-mail provider (none exists) | Choose a transactional provider; the domain must be set up |
| J-D7 | What counts toward the quota, and Bakaal's limit | Non-archived properties count; restoring needs room; Bakaal's limit at least its current count |
| J-D8 | Lowering a limit below usage | Allowed; blocks new properties only; nothing is archived automatically |
| J-D9 | Document numbering | Bakaal keeps its global sequences and numbers; new organizations get their own sequences. A prefix or per-organization uniqueness is to be agreed |
| J-D10 | Payment reference uniqueness | Per organization (requires `Payment.organizationId` filled by DEFAULT and a trigger) |
| J-D11 | Suspended organization | Sign-in refused with a message; data kept; no read-only mode in v1 |
| J-D12 | Organization closure and data retention and export | Define before the first external contract; not in v1 |
| J-D13 | Platform access to customer data; 2FA | No customer-data access in v1; TOTP for platform users before go-live |
| J-D14 | PostgreSQL row-level security | Evaluate in P8 as extra defence; not in P1 or P2 |
| J-D15 | Domains | `app.` for customers, `admin.` for the platform (domain to be confirmed) |
| J-D16 | Subscriptions, plans and invoicing of customers | Out of scope until requested |
| J-D17 | Organization name and short name for Bakaal on documents ("Managed by …") | To confirm |

## 25. Recommended next phase

**Phase 1: Organization foundation and Bakaal as organization #1,** with no behaviour change. It starts only after the following:
- J-D1 is approved and the multi-property release is committed and deployed;
- J-D2, J-D4, J-D9 and J-D10 are decided.

**Deliverables:**
- the additive migration (§15) applied to `bakaal_test`, and to dev only after a verified backup;
- `Actor.organizationId`;
- organization stamping on new rows;
- updated test fixtures;
- the proof set: identical baseline (dashboard, balances, statements, reports, PDF and Excel hashes), integrity check, counts and money checksums, all suites green, and a rehearsed rollback.

**Phase 2 (tenant isolation core) should follow immediately.** Together, P1 and P2 make a second organization *possible* and *safe*. Neither alone is enough.
