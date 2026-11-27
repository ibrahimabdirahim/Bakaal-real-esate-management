# BAKAAL Multi-Property — Readiness Summary for Management

**Date:** 25 November 2026 · **Status:** preparation complete · implementation **not started**

## In one sentence

BAKAAL can grow from one building to many safely and in small steps. Its records are already organised by building; the work is to make every screen, report and permission respect the property, without changing how billing, payments or any other rule works today.

## What we found

- **A good foundation.** Units, agreements, invoices, payments, expenses, maintenance and staff are already linked to a building. Unit numbers are already unique per building, and billing already runs per building.
- **What must change:**
  - Today the system always assumes "the one building".
  - Most lists and reports show every record.
  - Staff permissions say *what* someone may do, not *where*.
- **Three financial points need special care:**
  - A payment must never settle an invoice of another property.
  - Manual invoices and payments must take their property from the unit or invoice.
  - Account balances must be shown per property.

In total there are 18 specific changes, each assigned to a phase.

## How we propose to do it

- **14 phases (P0–P13), each released on its own** while there is still one property, so the system looks and behaves exactly as today after every release.
- **The second property is added only at the end**, after a full readiness review and a supervised first billing run.
- **Additive changes only:** nothing is deleted or rewritten, and history stays as it is.
- **Every step is backed up first and rehearsed** on a copy of the production data.

| Milestone | Meaning |
|---|---|
| M-A | Property isolation in place (invisible to users) |
| M-B | Financial integrity across properties proven (billing and payments) |
| M-C | Readiness sign-off (testing, security, performance, document storage) |
| M-D | Second property live |

## Main risks and how they are controlled

| Risk | Control |
|---|---|
| Someone sees another property's data | Checked on the server for every record and request, with automated tests that try to bypass it |
| Money crosses properties | Refused by the application and by the database |
| Different currencies added together | Totals always shown per currency; no conversion without an approved policy |
| Today's single-building operation changes | Every phase must reproduce today's reports and figures exactly |
| Documents lost | Permanent cloud storage (R2) must be live before a second property |

## Decisions we need from management

All are pending. Our recommendations are in `MULTI_PROPERTY_DECISION_REGISTER.md`.

**To start (Phase 0–1):**
- **D1:** the code for today's building (e.g. BKL-01).
- **D2:** keep one numbering for invoices across properties.
- **D3:** unit numbers unique per property.
- **D7:** one role per person.
- **D16:** the property code format.
- **D17:** release phase by phase.

**Later:**
- account visibility (D5);
- a receipt covering two properties (D6);
- the overdue rule for maintenance (D9);
- head-office costs (D10);
- inactive properties (D11);
- who manages properties (D12);
- the admin verification exception (D18);
- currencies (D4);
- audit visibility (D15).

**Before the second property:** which property and when (D13), and the cloud document storage (D14).

## Readiness

| Area | Status |
|---|---|
| Design, prototype, plans, tests | Ready |
| Decisions | Pending (18) |
| Document storage (R2) | Not yet configured |
| Implementation | Not started (by instruction) |

**Verdict:** ready to begin **Phase 0** (a baseline record of today's behaviour; no change to the application) as soon as management approves the plan and decisions D1, D2, D3, D7, D16 and D17. Not ready for a second property until all phases are complete and signed off.

## The package

| Document | For |
|---|---|
| `MULTI_PROPERTY_IMPLEMENTATION_READINESS_REPORT.md` | Full technical readiness report |
| `MULTI_PROPERTY_IMPLEMENTATION_ROADMAP.md` | Phases, milestones, rollout stages |
| `MULTI_PROPERTY_IMPLEMENTATION_CHECKLIST.md` | Task checklist with completion criteria |
| `MULTI_PROPERTY_TEST_STRATEGY.md` | Test plan and matrix |
| `MULTI_PROPERTY_MIGRATION_AND_ONBOARDING_PLAN.md` | Data migration and second-property onboarding |
| `MULTI_PROPERTY_DECISION_REGISTER.md` | Decisions to take |
| `MULTI_PROPERTY_ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md` | Target design |
| `multi-property-prototype.html` | Clickable prototype (fictional data) |
