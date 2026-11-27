# BAKAAL Multi-Property — Phase 0: Business Rule Preservation Reference

**Date:** 2026-11-25 · **Baseline commit:** `c36b02c`

These rules exist today and **must not change** during multi-property implementation. Multi-property work may only add a property dimension around them, for example "same rule, within one property". Any change to a rule's meaning needs a separate, recorded management decision and is outside the multi-property programme.

Each rule lists where it is enforced: **S** service code, **D** database guard, **U** user interface. It also lists the existing automated checks that protect it, which must keep passing. All rules were read in the source on 2026-11-25 [Source]. Rules marked ✓run were also exercised by a Phase 0 run [Run].

---

## Billing
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-B01 | Billing is *preview → confirm*; nothing is created until confirmed | S, U | billing-audit, billing-upgrade, end-to-end int. tests |
| BR-B02 | On confirm the server recalculates; it never trusts the preview | S (`billMonth`) | agreement-expiry, billing-audit tests |
| BR-B03 | A recurring charge is billed at most once per agreement and month | D (`BilledCharge` unique), S | integrity rule 15 ✓run; billing tests |
| BR-B04 | Only whole months covered are billed; a part month is held for review (`PARTIAL_PERIOD`); no proration | S (`computeBillingPreview`) | compute.test ✓run |
| BR-B05 | Never billed before the agreement starts or after it ends; ended agreements are listed, not billed | S | agreement-expiry tests |
| BR-B06 | Billing runs are serialized per building (advisory lock) | S | billing-audit, billing-upgrade int. tests |
| BR-B07 | Due day: agreement value, else the approved building policy, else held for review | S | billing-audit, billing-upgrade int. tests |
| BR-B08 | Policies take effect only after approval, from their effective date | S | billing-audit, billing-upgrade int. tests |
| BR-B09 | Manual invoices start as drafts and are issued by an authorised person (admin self-exception audited); manual rent needs a billing month the agreement covers | S | finance, billing-audit tests |
| BR-B10 | A billed month blocks an earlier agreement end date unless that invoice is fully credited | S (`billedThroughProblem`) | move-out hardening tests |
| BR-B11 | Issued invoices, billing runs and credit notes cannot be changed or deleted | D | integrity-guards tests |
| BR-B12 | Credit notes need a reason, apply to issued invoices, and cannot exceed the outstanding balance | S | finance, finance-ledger int. tests |
| BR-B13 | Invoice total equals the sum of its lines | D/S | integrity rule 1 ✓run |

## Payments and allocation
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-P01 | A payment is recorded PENDING and changes no balance until VERIFIED | S | payment-verification tests |
| BR-P02 | The verifier is not the recorder; single-admin exception only when no other active verifier exists, with confirmation, reason and distinct audit | S | single-operator, payment-verification tests |
| BR-P03 | (method, reference) unique across the system | D | finance, finance-ledger int. tests |
| BR-P04 | Only verified payments can be allocated | S, D-check | integrity rule 4 ✓run |
| BR-P05 | Allocation only to issued invoices of the **same account** | S | integrity rules 5–6 ✓run |
| BR-P06 | Allocation ≤ unallocated amount of the payment and ≤ outstanding balance of the invoice (invoice row locked) | S | integrity rules 2–3 ✓run |
| BR-P07 | Partial allocation allowed; overpayment remains unallocated | S | finance, finance-ledger int. tests |
| BR-P08 | Reversal only of verified payments, with a reason; payments and allocations never deleted | S, D | finance, integrity-guards tests |
| BR-P09 | Verified payments carry a receipt number | S | integrity rule 7 ✓run |

## Account balances
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-A01 | Balance = issued invoices − credit notes − verified payments | S | finance-ledger tests; ✓run (Balances Owed Check 0 disagreements) |
| BR-A02 | Statement balance = invoice balances − unallocated payments | S | reconciliation report ✓run |
| BR-A03 | Dashboard outstanding = Σ account invoice balances = arrears outstanding | S | ✓run (regression baseline §4) |
| BR-A04 | One account per person or company (organization-wide duplicate check) | S | accounts int. tests |
| BR-A05 | Accounts with agreements, invoices or payments are never deleted (archive instead) | S | deletion int. tests |

## Agreements
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-G01 | One non-cancelled agreement of each type per unit over overlapping dates | D (`Agreement_no_overlap`) | integrity-guards tests |
| BR-G02 | Rent only on RENTAL (required there); management fee only on MANAGEMENT; charges never RENT or MANAGEMENT_FEE | D, S | integrity rules 10–13 ✓run |
| BR-G03 | Ownership needs evidence; management needs an ownership record; no rent for owners | S, D-check | integrity rule 14 ✓run |
| BR-G04 | Deposit is recorded only (not invoiced or received); late-fee and allocation terms are recorded only | S | deposit int. tests |
| BR-G05 | Agreement terms are not edited after saving; charges are added or ended with dates | S, U | accounts, account-lifecycle, workflows int. tests |
| BR-G06 | An active rental agreement ends **only** by finalizing its move-out | D (trigger), S | move-out hardening tests |
| BR-G07 | Cancel = entered in error, with a reason; kept as a record | S | accounts, account-lifecycle, workflows int. tests |
| BR-G08 | No agreement in force or starting later on a retired unit, or on an archived account | S | integrity rules 18, 22 ✓run |
| BR-G09 | Agreement creation takes `FOR SHARE` on the unit (race-safe with retirement) | S | integrity-fixes tests |

## Move-out
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-M01 | One open move-out per agreement; a cancelled one is kept beside it | D (exclusion) | move-out int. tests |
| BR-M02 | Finalized and cancelled move-outs are read-only and never deleted; agreement, tenant and unit fixed | D (`MoveOut_guard`) | move-out hardening tests |
| BR-M03 | Finalizing records who, when and the actual date; cancelling records who, when and why | D (checks) | move-out int. tests |
| BR-M04 | Damage is recorded only; a move-out never creates invoices, credits or deposit deductions | S | move-out int. tests |
| BR-M05 | Meter readings are append-only; no utility charge is calculated | D | move-out int. tests |
| BR-M06 | Work orders cannot be opened from a finalized or cancelled move-out | S | integrity-fixes tests |
| BR-M07 | Move-out documents use move-out categories; none attached after cancellation | S | integrity rules 20–21 ✓run |

## Occupancy and readiness
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-O01 | Occupancy is derived from agreements in force: start ≤ date ≤ end (end inclusive), not cancelled; never stored | S (`occupancyOn`) | occupancy.test ✓run |
| BR-O02 | Vacant from the day after the end date | S | occupancy.test ✓run |
| BR-O03 | "Today" is the building's date (Africa/Nairobi) | S (`todayISO`) | dates.test ✓run |
| BR-R01 | Readiness is separate from occupancy and never affects billing | S | units, move-out int. tests |
| BR-R02 | Readiness is set on move-out finalize or on the unit; creating an agreement for a not-ready unit shows a notice but is not blocked | S, U | workflow test |

## Maintenance
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-W01 | Statuses move forward only; completed or cancelled is final; updates row-locked | S | operations int. tests |
| BR-W02 | Assigned needs an assignee; completed needs an outcome and a cost treatment | S | operations int. tests |
| BR-W03 | A quote is decided once by an approver; a changed quote resets the decision | S | approvals int. tests |
| BR-W04 | Maintenance never changes occupancy, agreements, billing or readiness | S | expenses-maintenance tests |

## Expenses and salaries
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-E01 | Draft → submitted → approved or rejected (reason) → paid (date, method, reference); approval is not payment | S | expenses-maintenance tests |
| BR-E02 | Approver ≠ submitter, except roles that may also submit (audited as own) | S | approvals int. tests |
| BR-E03 | Only drafts are editable or deletable (and only without documents); others kept | S, D | expenses-maintenance int. tests; `20261022150000_expense_protection` |
| BR-E04 | Salaries only through Staff → Salary payments; one per staff member and month (unless rejected); restricted to salary roles | S, D | salaries int. tests |
| BR-E05 | A paid expense must have been approved | S | integrity rule 23 ✓run |
| BR-E06 | Expenses never bill a tenant | S | design |

## Permissions and security
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-S01 | Only staff sign in; tenants and owners are records | S | auth |
| BR-S02 | Five roles and the 41-permission matrix as in `permissions.ts`; checked on the server for every page, action and route | S | permissions, admin-authority int. tests |
| BR-S03 | Signed-out requests get a sign-in redirect or 401; uploads need same origin (403 otherwise) | S (proxy, routes) | ✓run (Baseline §5.1) |
| BR-S04 | 5 failed sign-ins lock the login for 15 minutes | S | auth-lockout tests |
| BR-S05 | Sensitive account details (ID numbers) only for `accounts.view_sensitive`; salaries only for salary roles | S | permissions, admin-authority int. tests |
| BR-S06 | Audited self-exceptions (own payment, expense, manual invoice) for administrators only | S | single-operator tests |

## Financial history and audit
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-H01 | Financial records are never rewritten or deleted (invoices, credits, runs, payments, allocations) | D | integrity-guards tests |
| BR-H02 | The audit log is append-only and cannot be truncated, even by administrators | D | audit-probes tests |
| BR-H03 | Every important action writes an audit event in the same transaction | S | audit-probes tests |
| BR-H04 | Report exports are audited | S | reports-module, phase2-reporting int. tests |

## Documents
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-D01 | Only PDF, JPG and PNG (checked by content), within the size limit | S, D | documents int. tests |
| BR-D02 | Attached documents are never deleted, moved or file-swapped; removal is a recorded soft removal | D (`Document_protect`) | documents int. tests |
| BR-D03 | Files are private and served only through the application after a permission check | S | documents tests; ✓run (401 signed out) |
| BR-D04 | Storage keys are random and never overwritten (R2: conditional put) | S | storage tests ✓run |

## Reports
| ID | Rule | Enforced | Protected by |
|---|---|---|---|
| BR-RP01 | Reports are calculated from source records on every request | S | reports-module, phase2-reporting int. tests |
| BR-RP02 | Screen, PDF and Excel come from the same calculation | S | reports-module, phase2-reporting int. tests |

---

### How to use this list in later phases
- Every pull request in the programme states "no BR-… changed", or names the decision that authorizes a change.
- The new multi-property tests (`MULTI_PROPERTY_TEST_STRATEGY.md`) add "within the same property" checks on top of these rules. They never replace the existing tests.
