# BAKAAL Real Estate Management System

**Business presentation of the current system, November 2026**

*A centralized digital platform for property operations, tenant accounts, rental agreements, financial management and property maintenance.*

> The polished version of this document is `BAKAAL_CURRENT_SYSTEM_BUSINESS_PRESENTATION.html`; this file holds the same content for editing.
> Screens are from the current application, shown with **fictional sample data**. Images are in `presentation-assets/`.

![Dashboard](presentation-assets/01-dashboard.jpg)

---

## 1. Executive overview

BAKAAL is the management system for a BAKAAL property. Staff record each unit, tenant, owner, agreement, bill, payment, expense and repair in the same system. Management sees the position of the building from those records, instead of from separate spreadsheets, notebooks and messages.

- **What it manages:** units and their occupancy, tenant and owner accounts, rental, ownership and management agreements, monthly billing, payments, expenses, maintenance, move-outs, staff and documents.
- **What management sees:** a live dashboard and fifteen reports (balances owed, collections, arrears, occupancy, vacant units, expenses, month-on-month results), all calculated from the records themselves.
- **How it keeps control:** each person signs in with a role that decides what they can see and do. Money steps need a second person. Important records are kept rather than deleted, and every important action goes into an audit log that cannot be edited.
- **Recordkeeping:** each fact is entered once and linked to its unit, account and agreement.
- **Accountability:** every record shows who created it, decided it and paid it, and when.
- **Visibility:** what tenants and owners owe, and what has been received, is visible today, not at month end.
- **Less manual work:** the system produces each month's invoices from the agreements, and staff confirm them.

## 2. The business challenge

These are challenges common to building management that BAKAAL is designed to address. They are general, not measured results:

- **Fragmented records:** tenant details, agreements, receipts and invoices sit in different files and places.
- **Agreements are hard to track:** start and end dates, rent and agreed charges are easy to lose track of.
- **Unclear balances:** without a running record it is hard to know who owes what, and for how long.
- **Payments are hard to confirm:** mobile-money, bank and cash payments need to be confirmed and matched to the right bill.
- **Inconsistent expense control:** costs can be paid without clear approval, a reference or supporting documents.
- **Maintenance falls through the cracks:** requests, who is handling them and what they cost are often recorded only in conversation.
- **Occupancy is unclear:** knowing which units are let, vacant or ready often requires walking the building.
- **Reports come late:** management reports must be compiled by hand.
- **No single line of accountability:** it is hard to see who did what and when, and hard to find older records.

## 3. System overview

**Core: Units → Accounts → Agreements → Billing → Payments**

- **Units:** the building's units, occupancy and readiness.
- **Accounts:** tenants and owners, with one account per person or company.
- **Agreements:** rental, ownership and management terms.
- **Billing:** monthly invoices from the agreement terms.
- **Payments:** recorded, verified and applied to invoices.

**Supported by:** Expenses · Maintenance · Move-Out · Documents · Reports · Staff

- **Occupancy comes from agreements.** A unit is occupied when an agreement is in force on that date; nobody sets it by hand.
- **Balances come from records.** What an account owes is its issued invoices, less credit notes, less verified payments.
- **Costs stay separate from charges.** Recording an expense or repair never bills a tenant.

### Staff roles

Only staff sign in; tenants and owners do not have logins. These five roles are the system's current, provisional set; the final set of permissions is still an open decision.

| Role | Main responsibilities |
|---|---|
| System administrator | Everything, including user management, settings and the audit log |
| Building manager | Units, accounts, agreements, move-outs, recording payments, maintenance (including approving quotes), staff and tasks, operational reports |
| Finance officer | Issuing bills and manual invoices, credit notes, verifying and allocating payments, approving and paying expenses, salaries, financial reports |
| Operations staff | Maintenance work orders, service tasks, submitting expenses |
| Read-only auditor | Reviewing records and the audit log, without changing anything |

## 4. Dashboard

![Dashboard](presentation-assets/01-dashboard.jpg)

What management can see, for this month or another chosen period:

- **Building summary:** units registered, occupied and vacant.
- **Unpaid tenant balance:** owed from earlier months, billed this month, total outstanding, and verified payments not yet applied to an invoice.
- **Monthly payments:** amount billed, verified payments, payments awaiting verification, and the collection rate.
- **Occupancy:** occupied versus vacant, split into rented, owner-occupied and managed-for-owner units.
- **Arrears overview:** unpaid balances by age (1–30, 31–60, 61–90 and over 90 days), and the accounts most past due.
- **Needs attention:** overdue accounts, payments to verify, expenses to approve, open or urgent work orders, agreements ending within 30 days, overdue staff tasks, billing held for review.
- **Monthly expenses:** costs approved compared with amounts paid out.
- **Quick actions:** create an invoice, record a payment, open a maintenance request, add a unit or account, run monthly billing, prepare reminders.

Every screen also works on a phone or tablet (`presentation-assets/34-mobile-dashboard.jpg`).

## 5. Unit management

![Units & Accounts](presentation-assets/02-units.jpg)

- **Register a unit:** number (unique in the building), floor and type (1–5 bedroom, shop, store, or a type added by staff). A unit and its tenant or owner can be registered in one step, or the unit alone as vacant.
- **Status:** Rented, Purchased (owner), Purchased (managed by BAKAAL) or Vacant. Vacant units also show their readiness.
- **Filters and search:** vacant, occupied, renting, owners, managed units, units without an account, retired units; search by unit, type, tenant or owner.
- **Unit page:** agreements and occupancy history, recent invoices, maintenance work orders and documents.
- **Retire, never erase:** a unit taken out of use is retired with a reason and can be returned to use.
- **Building settings:** name, address and total number of units.

## 6. Accounts management

![Account page](presentation-assets/06-account-detail.jpg)

- **Three account types:** Rent-paying tenant; Purchased unit owner; Purchased unit managed by BAKAAL.
- **One step to register:** the account and its agreement are saved together, or not at all.
- **Account page:** balance, unpaid invoices, unallocated payments, agreements in force, contact details, documents, invoices, payments, maintenance and activity history.
- **Duplicate protection:** one account per person or company.
- **Kept, not lost:** archive an account entered by mistake. An account with agreements, invoices or payments cannot be deleted.
- **Sensitive details:** ID and registration numbers are visible only to roles with access to sensitive details.
- Accounts are records, not logins.

## 7. Rental agreements

![Agreement page](presentation-assets/09-agreement-detail.jpg)

- **Rental agreement:** monthly rent, agreed deposit (recorded, not invoiced), start date, optional end date (or open-ended), due day, grace period, reference, and the late-fee and payment terms as written in the contract.
- **Ownership record:** owner, the date ownership started, purchase date, ownership evidence (required). An owner is never billed rent.
- **Management agreement:** dates and monthly management fee. If no fee is entered, the agreement is flagged for review and nothing is billed.
- **Approved recurring charges:** service, shared and other charges, each with an amount per month and dates.
- **Statuses:** Active · Scheduled to end · Ended · Cancelled (only for an agreement entered in error).
- **Ending soon:** filters for agreements ending today, in 7 or 30 days, or that ended in the last 30 days; the dashboard counts those ending within 30 days.
- Rental agreements end through a **move-out**.
- A **readiness notice** is shown when a new agreement is created for a unit that is not ready.

## 8. Billing management

![Generate Bills](presentation-assets/10-billing-generate.jpg)

**Choose → Preview → Confirm.** Nothing is created until staff confirm.

- **Never billed twice:** a charge already billed for a month is skipped.
- **Eligibility follows the dates:** an agreement is billed only for whole months it covers, never before it starts or after it ends. Ended agreements are listed but not billed.
- **Part months are held for review,** not calculated automatically.
- **Manual invoices** start as drafts and are issued by an authorised person; **credit notes** correct an invoice and keep the original.
- **History:** past billing runs, and each invoice with its lines, due date and payment status.
- Due dates come from the agreement, or from a building policy once it is approved.

## 9. Payment management

![Payments](presentation-assets/13-payments.jpg)

- **Methods:** M-Pesa, bank, cash, each with a reference and date.
- **Statuses:** Pending verification · Verified · Rejected · Reversed.
- **Independent verification:** the person who verifies a payment is normally not the person who recorded it. A narrow, separately recorded exception exists for a building with a single administrator.
- **Allocation:** a verified payment is applied to specific invoices; money not yet applied shows as unallocated.
- **Reversal** needs a reason and keeps the original record.
- **Receipts** for verified payments.
- **Amounts Owed Ledger:** every invoice, credit, payment and reversal.

## 10. Expense management

![Expenses](presentation-assets/16-expenses.jpg)

**Record → Submit → Approve or reject → Mark as paid → Kept on record**

- **Statuses:** Draft · Awaiting approval · Approved · Rejected · Paid.
- **Categories:** water, electricity, security, cleaning, garbage, salaries (through Staff only), repairs, maintenance, administration, other.
- **Separation of duties:** normally approved by someone other than the person who recorded it. The exception is roles that may also record expenses (System administrator, Finance officer), and it is noted in the audit log.
- **Rejecting needs a reason. Paying needs a date, method and reference.** Supporting documents can be attached.
- **Approved versus paid** are reported separately.
- **Linked to maintenance:** a repair's actual cost is an expense linked to its work order.
- Expenses never create a charge to a tenant.

## 11. Maintenance management

![Work order](presentation-assets/19-work-order.jpg)

**Open → Assigned → In progress → Completed** (or Cancelled). Priorities: Low · Medium · High · Urgent.

- Work orders are for a unit or a common area, with how the request was reported.
- Assigned to a staff member or a named contractor.
- **Quotes:** approved or rejected once by a manager; a revised quote needs a new decision.
- **Completion** requires an outcome and a cost treatment; a closed work order cannot be reopened.
- **Costs:** the actual cost is recorded as a linked expense.
- Photographs and quotes can be attached.
- Maintenance does not change occupancy, agreements or billing.

## 12. Move-out management

![Completed move-out](presentation-assets/21-move-out-completed.jpg)

Started from a rental agreement and recorded on one form:

- **Notice and reason:** relocating, lease expiry, tenant request, mutual agreement, non-renewal, owner request, other.
- **Inspection:** condition checklist by area, damage found (recorded only, never charged automatically), condition summary.
- **Final meter readings:** kept as history and cannot be changed; no utility charge is calculated.
- **Keys and handover.**
- **Unit readiness** and outstanding items; work orders can be opened from the move-out.
- **Financial summary:** read-only from the account; a move-out creates no charges or deductions by itself.
- **Finalising** ends the agreement on the actual move-out date and makes the record permanent. A move-out started in error can be **cancelled** with a reason and is kept.
- One open move-out per agreement; billing stops after the end date.

## 13. Unit readiness & occupancy

- **Occupancy** comes from the agreements in force. **Readiness** says whether a vacant unit can be let now.
- **Ready:** can be let now. **Inspection pending:** needs inspection. **Maintenance required:** repairs first. **Cleaning required:** needs cleaning.
- Shown under each vacant unit in the register; the **Vacant Units Report** lists vacant units with their readiness.
- Readiness never changes occupancy or billing.

## 14. Staff management

![Service tasks](presentation-assets/24-tasks.jpg)

- **Staff records** for service staff (cleaners, guards, caretakers), current and former. They are not system users.
- **Service tasks** with due dates, assigned to current staff, closed as done or cancelled; overdue tasks appear on the dashboard.
- **Salaries** are visible only to salary roles. Monthly salary payments (gross, allowances, deductions) are approved, then marked paid with date, method and reference, with one per staff member per month.
- **System users:** administrators create logins, assign one of five roles, deactivate users and reset passwords. Permissions are enforced by the system on every action; repeated failed sign-ins lock the login temporarily.

## 15. Reporting

All reports are calculated from the records when generated, can be exported to PDF and Excel, and are shown according to role.

| Group | Report | What it answers |
|---|---|---|
| Financial | Tenant Statement | An account's invoices, payments, credits and reversals, with a running balance |
| Financial | Property Statement | A unit's billing, payments, credits and expenses |
| Financial | Collections Report | Verified money received in a period |
| Financial | Arrears Report | Unpaid invoices by days overdue |
| Financial | Balances Owed Check | Statement balance compared with invoices, per account |
| Financial | Rent Roll and Owner Charges | Agreements in force, with rent, fees and charges |
| Financial | Amounts Owed Ledger | Every invoice, credit, payment and reversal |
| Property | Occupancy Report | Every unit's occupancy on a date |
| Property | Vacant Units Report | Vacant units and their readiness |
| Property | Property Grouping Report | Building and units: occupancy, agreements, billing |
| Management | Month on Month Report | Billed, received, credits, expenses, arrears and occupancy by month |
| Management | Year on Year Report | Calendar years compared |
| Transactions | Expenses Report | Expenses by category and unit; approved versus paid |
| Transactions | Salary Payments | Salary payments with approval and payment |
| Documents | Documents | Every document a person may see |

![Month on Month](presentation-assets/28-report-month.jpg)

## 16. Document management

- Documents are attached to accounts, agreements, units, payments, expenses, work orders, staff records and move-outs.
- PDF, JPG and PNG, checked by their content, with a size limit (10 MB by default); stored privately and opened only through the system by people allowed to see them.
- Removing a document keeps it in the audit trail.
- **Current limitation:** the permanent, secure storage for documents in the live system is still being set up. Until it is switched on, documents should not be uploaded in the live system.

## 17. Business workflows

- **Rental lifecycle:** Unit → Account → Agreement → Billing (preview, confirm) → Payment (recorded, verified, applied) → Ongoing management (arrears, reminders, maintenance) → Move-out (agreement ends, readiness set)
- **Expense lifecycle:** Expense recorded → Awaiting approval → Approved, or rejected with a reason → Paid (date, method, reference) → Historical record
- **Maintenance lifecycle:** Work order (open, priority) → Assigned → In progress (quote decided) → Completed (outcome, cost treatment) → Cost recorded as a linked expense
- **Move-out lifecycle:** Active rental agreement → Move-out started (notice, reason) → Inspection, meter readings, keys → Finalised (agreement ends) → Unit readiness

## 18. Business value

- **Centralization:** one system, with records linked to each other.
- **Visibility:** balances, collections, arrears, occupancy and pending decisions as they are today.
- **Accountability:** roles, second-person verification and approval, and an audit log that cannot be edited.
- **Financial monitoring:** billing, verified payments, and approved and paid expenses.
- **Operational control:** structured agreement, maintenance and move-out steps.
- **Recordkeeping & decision support:** history that is kept and easy to find, turned into reports.

## 19. Current system capabilities

| Module | What it does | Benefit | Status |
|---|---|---|---|
| Dashboard | Live overview, items needing attention | Instant management overview | Implemented |
| Units | Register, classify, filter, retire; occupancy and readiness | Know every unit's status | Implemented |
| Accounts | Tenants, owners, managed owners; one account each | One complete record per client | Implemented |
| Agreements | Rental, ownership, management; charges; ending-soon tracking | Terms always to hand | Implemented |
| Billing | Monthly preview and confirm; manual invoices; credit notes | Consistent billing, never twice | Implemented |
| Payments | Record, verify, allocate, reverse; receipts; ledger | Only confirmed money counts | Implemented |
| Expenses | Record, approve or reject, pay with reference | Controlled spending | Implemented |
| Maintenance | Work orders, priorities, quotes, completion, linked costs | Repairs tracked to completion | Implemented |
| Move-Out | Notice, inspection, meters, handover, readiness | Orderly tenancy endings | Implemented |
| Staff & Tasks | Staff records, tasks, restricted salaries | Duties and payroll on record | Implemented |
| Reports | Fifteen reports; PDF and Excel | Decisions on current figures | Implemented |
| Documents | Files attached to records | Proof kept with the record | Partially implemented (live storage pending) |
| Notices & reminders | Past-due accounts with suggested text | Faster arrears follow-up | Partially implemented (no automatic sending) |
| Users, settings & audit | Logins and roles, settings, an audit log that cannot be edited | Security and accountability | Implemented |

## 20. Current system scope

**In scope:** one building; rent, management fees, and service and shared charges billed monthly; M-Pesa, bank and cash payments recorded and verified by staff; expenses, maintenance, move-outs, service staff and salaries; reports, documents and audit history; use on desktop, tablet and phone.

**Not currently available:**

- Multiple properties.
- A tenant or owner portal (only staff sign in).
- Sending SMS or e-mail (reminder text is prepared for manual sending).
- Automatic import of M-Pesa or bank payments.
- Late-fee calculation and part-month (prorated) rent.
- Deposit invoicing or tracking of deposits received (the agreed amount is recorded as a term).
- Utility billing from meter readings.
- Salaries other than monthly.
- Documents in the live system, until permanent storage is switched on.

## 21. The Future of BAKAAL

*These are possible directions for the system. They are not part of the current system.*

- Managing multiple properties from one system.
- Centralized portfolio management and comparisons between properties.
- Expanded reporting.
- Further operational automation.
- Improved management visibility.

---

*Screens shown use fictional sample data. Names, amounts and "Bakaal Residences (sample)" are illustrative; no real tenant or financial data appears in this document.*
