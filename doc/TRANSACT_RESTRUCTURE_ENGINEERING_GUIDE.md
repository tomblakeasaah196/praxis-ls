# Transact restructure and the one exit for money: engineering guide

**Status:** locked decisions, ready to build. **No application code in this document.**
**Date:** 17/12/2026
**Source:** the owner's review of Transact (Finance and Costing screens), the code at `main`, a read of the sister product bureau.lpc.cm (Trésorerie & Banque), and 16 questions answered by the owner on 17/12/2026.
**Scope:** the Transact family (Finance split into four groups), the Costing group moving to Fulfil, the payment request becoming the only way money leaves a tenant, Cash Advances, the Outflows report, Treasury operations (transfers, reconciliation), and the employee's own requests in My Workspace.

Every item carries an ID (`TRX-01`, ...) so a PR can name the rows it closes. This guide never names a tenant's client, supplier or employee.

---

## 0. Decisions at a glance

| # | Question | Decision |
|---|---|---|
| D1 | How many groups does Finance split into? | **Four** under Transact: Billing, Payments, Accounting, Treasury (§3). |
| D2 | Group names | **Billing** (Facturation), **Payments** (Décaissements), **Accounting** (Comptabilité), **Treasury** (Trésorerie). |
| D3 | Purchase orders and payables | **POs stay in Procurement** (Engage). Supplier Invoices moves to Transact › Payments as **Payables**. |
| D4 | Financing | Joins a new **Treasury** group. |
| D5 | Costing, Cost Tracking, Budget Reconciliation | Move to **Fulfil** as a **Costing** group. They follow an operations file. |
| D6 | When is money "spent"? | A payment made directly (supplier, salary, loan, tax) is spent when paid. A **cash advance** is spent only when receipts justify it; the unspent balance is returned and goes back to the company's cash (§2.2). |
| D7 | The Office Expenses page | Becomes **Outflows** (Sorties de fonds): a **read-only report** with KPIs, charts and row detail. No create button. Its main action opens approved requests to disburse, or offers to raise one. |
| D8 | Spend families | **Derived, with an override** by Finance (§6.2). |
| D9 | Side doors (supplier pay, loan repay, Office Expenses form, direct advance issue) | **All routed through payment requests.** Each source gets a one-click "Request payment". |
| D10 | Name of "Cash Request" | **Payment Request** (Demande de décaissement). It is the only exit point for money. |
| D11 | Name of "Régie d'avance" | **Cash Advance** (Avance à justifier). The client-deposit tab is renamed **Proformas & Deposits** (Proformas et acomptes) so "advance" means one thing. |
| D12 | Name and families of the report | **Outflows**, four families: **Operating, Administrative, Investing, Financing** (the cash-flow statement's split, so the report reconciles to Statements). |
| D13 | Money that leaves with no request possible (bank fees, interest, direct debits) | **Request after the fact.** Reconciliation raises a payment request already marked paid; Finance approves it. Internal transfers are not outflows. |
| D14 | Treasury transfers | **Maker-checker with an approval chain, and an in-transit step** on account 585 (§7.2). |
| D15 | Treasury vs Master Data | **Master Data creates accounts and shows their 360. Treasury operates them** (balances, transfers, reconciliation, counts) and links to the 360. Treasury never creates an account. |
| D16 | Delivery | This guide is merged first. Then one chat per PR, from the prompts in §11. |

---

## 1. What exists today (audit)

### 1.1 Navigation

`client/src/app/layout/areas.ts:265-290`.

| Group (area) | Tabs | Family |
|---|---|---|
| Finance | Invoices, Proforma & Advances, Receivables, Credit Notes, Journals, Chart of Accounts, Statements, Tax Center, Assets, Financing, Office Expenses | Transact |
| Costing | Costing, Cost Tracking, Reconciliation, Cash Requests, Régie | Transact |
| Procurement | Requests, Purchase Orders, Goods Received, Supplier Invoices | Engage |
| Master Data | ... Treasury, Expense Rates, Financial Dictionary ... | Configure |

- **An area's family is a vote, not a field.** `ribbon-model.ts` places each area by the family most of its screens' modules hold (`platform.module_catalogue.group_key`, joined through `client/src/app/screen-registry.json`). Moving a group between families is therefore a platform migration on `group_key`, not only a client change. `migrations/platform/0070_module_taxonomy.sql` set the six families; `costing` modules went to `transact` there. The family key is spelled `fulfill` in the database.
- Gating today: Invoices and Credit Notes MOD-51, Proformas MOD-50, Receivables MOD-52, Financing MOD-53, Assets MOD-54, Journals MOD-55, Statements MOD-59, Chart of Accounts MOD-06 and Tax Center MOD-07 (both `configure`), Office Expenses MOD-77, Costing MOD-46, Cost Tracking MOD-47, Budget Reconciliation MOD-76, Cash Requests and Régie both MOD-49, Supplier Invoices MOD-61 (`engage`), Treasury accounts MOD-09 (`configure`).
- The Help Center reads a twin of the area list: `packages/shared/guide/areas.js`.
- The next free module key is **MOD-82** (MOD-80 is the website permission, MOD-81 video viewers).

### 1.2 Cash requests (`src/modules/costing/cash_request/`)

- **States:** DRAFT → SUBMITTED → VALIDATED → APPROVED → PARTIALLY_DISBURSED / DISBURSED → JUSTIFIED. CLOSED_SHORT writes off an unpaid rest. REJECTED reopens to DRAFT. Disbursement status is derived from the sum of payments.
- **Two kinds:** `category` OPS (needs an operations file, draws costing budget lines) or OVH (overhead, needs a free-text `cost_center`). Schema: `migrations/tenant/0342_finance_gaps.sql:65`, then 10719, 10746, 12771, and `10721_procurement_port.sql:177`.
- **Every disbursement issues a régie advance** (`cash_request.service.js:905`): Dr 581 / Cr treasury, whatever was paid for.
- **TRX-01 (bug).** The treasury credit ignores the account that paid. `cash_request.service.js:913` resolves `accountFor(client, "treasury", treasuryCoa)`, the tenant default, not `treasury_account_id.coa_code`. The client's `DisburseForm` (`client/src/features/costing/cash-request-actions.tsx:44`, `client/src/lib/costing-api.ts:1196`) sends neither field. The ledger never knows which bank or cash box paid.
- **No self-service.** There is no `/mine` endpoint for cash requests; `GET /cash-requests` is gated only by MOD-49 `view`.

### 1.3 Régie (`src/modules/costing/regie/`)

- States: ISSUED, PARTIALLY_JUSTIFIED, JUSTIFIED, AGED_UNJUSTIFIED, QUERIED. Self-scoped `GET /regie/mine` exists.
- Postings: receipt Dr 4731 (file) or the overhead account / Cr 581; cash returned Dr 571 / Cr 581; write-off Dr 658 / Cr 581; aged past the window Dr 4211 / Cr 581 (undo with `unage`).
- **TRX-02 (side door).** `POST /regie/issue` issues an advance with no cash request.

### 1.4 The other ways money leaves today (TRX-03)

Each of these credits a treasury account without a cash request. The PR that closes them must re-read each call site.

| Source | Where | What it posts |
|---|---|---|
| Office Expenses | `src/modules/finance/office_expense/office_expense.service.js:83`, `POST /:id/post` | Dr chosen 6xx / Cr treasury or cash |
| Supplier invoice payment | `src/modules/procurement/supplier_invoice/supplier_invoice.service.js:156-198`, `POST /:id/pay` | Dr 4011 / Cr the account's `coa_code` |
| Loan drawdown and repayment | `src/modules/finance/debt/debt.service.js:37, 59`, `POST /:id/repay` | Repay: Dr 162 + Dr 671 / Cr treasury |
| Cost tracking | `src/modules/costing/cost_tracking/cost_tracking.service.js:83` | to be read |
| File reconciliation settlement | `src/modules/costing/dossier_reconciliation/dossier_reconciliation.service.js:727` | to be read |
| Payroll salary advances | `src/modules/hr/payroll/payroll.routes.js:66` (`/advances`) | to be read |
| Salaries, tax payments | payroll `/:id/post`, `tax_declaration` routes | to be read: confirm whether payment is posted or only the accrual |

Receipts (`smart_receivables.service.js:52`, `proforma.service.js:28`) debit treasury; they are money **in** and out of scope.

### 1.5 Office expenses (MOD-77)

`migrations/tenant/13910_office_expense.sql`, `client/src/features/finance/office-expenses.tsx`. Fields: entity, category (RENT, UTILITIES, SUPPLIES, CONNECTIVITY, MAINTENANCE, CLEANING, OTHER), label, supplier, date, amount, currency, `expense_coa`, status DRAFT → POSTED, `entry_id`. No link to cash requests.

### 1.6 Treasury (Master Data, MOD-09)

- `treasury_account` (`0230_treasury_invoicing.sql:7`, `0520_treasury_master_rich.sql`): kind BANK / CASH / MOMO, category, `coa_code`, bank details, opening balance and date, `statement_day`, custodian, location and `float_limit` for cash boxes. **No stored balance:** it is read from the ledger (`src/modules/master/treasury-360.service.js`). This is better than bureau.lpc.cm, which stores a running balance that drifts from its ledger.
- **Bank reconciliation is already built:** `src/modules/master/reconciliation/`, `migrations/tenant/10709_bank_reconciliation.sql` (statements, lines, matches, reconciliations, cash counts), UI in `client/src/features/master/treasury/reconciliation-tab.tsx` and `cash-count-sheet.tsx`. Statement import covers CSV, Excel, PDF, camt.053, MT940 and OCR. It lives as a tab of the account 360.
- **There is no transfer between treasury accounts** anywhere.

### 1.7 Spend taxonomy

`dictionary_item.category` (disbursement, service, overhead, asset, other) and `direction` (REVENUE, EXPENSE, DISBURSEMENT, ASSET) (`0640_disbursement_rename.sql:117-121`). Cash requests only know OPS vs OVH. There is no Operating / Administrative / Investing / Financing dimension.

### 1.8 What bureau.lpc.cm has, and what we take from it

bureau.lpc.cm (`modules/accounting/cashflow.php`, `api/v1/treasury_controller.php`, `includes/classes/JournalPoster.php`) has four tabs: Comptes & Caisse, Opérations & Transferts, Rapprochement Bancaire, Emprunts & Financements.

| Take | Leave |
|---|---|
| One page per job: accounts board, transfers, reconciliation, loans | Instant transfers with no approval, no fees and no in-transit step (`JournalPoster.php:686`) |
| Loan KPIs: what we owe, what is owed to us, waiting for approval, next instalment | A stored balance beside the ledger |
| Director approval before a loan posts; repayment split interest first | A reconciliation that is a single irreversible checkbox |
| Disbursement debits the chosen account in the same transaction as the ledger | "Sortie de caisse": pay and post in one step with no request |

---

## 2. The one-exit convention (TRX-10)

### 2.1 The rule

> **Money leaves a tenant only through an approved payment request.** In ledger terms: a journal line that credits a treasury account (class 5: 52x bank, 53x, 55x mobile money, 57x cash) against an account outside class 5 may be written only by the payment request service. Moves inside class 5 (to a cash advance on 581, a transfer in transit on 585, cash returned to 57x) are not outflows and belong to the payment request and treasury transfer services.

This replaces the broader "anything that posts needs a cash request", which would wrongly catch invoices, depreciation and accruals that move no money.

The text above goes into `doc/BUILD_CONVENTIONS.md` as a new §1 sub-rule ("Every outflow is a payment request"), so any future module that pays something asks for a payment request instead of posting its own credit.

**Enforcement, in two layers:**
1. **Database.** Journal entries carry their source (`source_module` or equivalent; reuse what the ledger already stores). A ledger trigger refuses a class-5 credit whose counter-lines leave class 5 unless the source is `payment_request`. Moves inside class 5 are allowed only from `payment_request` and `treasury_transfer`. Reversals of an allowed entry are allowed.
2. **CI.** `scripts/check-one-exit.js`: fails any `accountFor(..., "treasury" | "cash")` or direct class-5 credit outside the allow-listed services. Wired into `npm run ci` and `scripts/ci/areas.js`.

### 2.2 The accounting, worked through

SYSCOHADA puts cash advances (581, Régies d'avances) and funds in transit (585, Virements de fonds) **inside class 5**, the treasury class. Cash handed to a person is still the company's cash. That is what makes D6 correct: an advance is posted the day it is paid, so the vault count always matches the ledger, but it is a move *within* treasury. The money leaves the company only when receipts show what it bought.

| Event | Posting | Outflow? |
|---|---|---|
| Direct payment: supplier invoice | Dr 401 / Cr 52x or 57x | Yes, on the payment date |
| Direct payment: salaries | Dr 422 / Cr 52x | Yes |
| Direct payment: loan instalment | Dr 162 principal + Dr 671 interest / Cr 52x | Yes (Financing) |
| Direct payment: tax | Dr 44x / Cr 52x | Yes |
| Cash advance paid out | Dr 581 / Cr 52x or 57x | **No**, money is still in treasury |
| Advance justified by receipts | Dr 6xx, 4731 (file) or 2x (asset) / Cr 581 | **Yes**, on the receipt date, for the justified amount |
| Unspent balance returned | Dr 57x / Cr 581 | No, the company's cash goes back up |
| Advance written off | Dr 658 / Cr 581 | Yes (Administrative, "Written off") |
| Advance not justified in time | Dr 4211 staff receivable / Cr 581 | No, the person now owes it |
| Bank charge found at reconciliation | Dr 631 / Cr 52x, through an after-the-fact request | Yes |
| Treasury transfer | Dr 585 / Cr source, then Dr target / Cr 585 | No |

---

## 3. Navigation (TRX-20 to TRX-29)

### 3.1 Target map

**Transact**, in this order:

| Group | Tabs (EN / FR) | Route | Module |
|---|---|---|---|
| **Billing** / Facturation | Invoices / Factures (sub-tabs: All invoices, Ageing) | `/billing/invoices` | MOD-51; the Ageing sub-tab needs MOD-52 |
| | Proformas & Deposits / Proformas et acomptes | `/billing/proformas` | MOD-50 |
| | Credit Notes / Avoirs | `/billing/credit-notes` | MOD-51 |
| **Payments** / Décaissements | Payment Requests / Demandes de décaissement | `/payments/requests` | MOD-49 |
| | Cash Advances / Avances à justifier | `/payments/advances` | MOD-49 |
| | Payables / Fournisseurs à payer | `/payments/payables` | MOD-61 |
| | Outflows / Sorties de fonds | `/payments/outflows` | MOD-77 |
| **Accounting** / Comptabilité | Journals, Chart of Accounts, Statements, Tax Center, Assets | `/accounting/<key>` | MOD-55, 06, 59, 07, 54 |
| **Treasury** / Trésorerie | Accounts / Comptes | `/treasury/accounts` | MOD-09 |
| | Transfers / Virements | `/treasury/transfers` | MOD-82 (new) |
| | Reconciliation / Rapprochement | `/treasury/reconciliation` | MOD-83 (new) |
| | Financing / Financements | `/treasury/financing` | MOD-53 |

**Fulfil** gains **Costing** (Coûts) after Operations: Costing, Cost Tracking, Budget Reconciliation, at their current `/costing/...` addresses.

**Engage › Procurement** keeps Requests, Purchase Orders, Goods Received. A PO's 360 keeps a link to its supplier invoices in Payables.

**Master Data › Treasury** keeps creating accounts and the account 360. The 360's Reconciliation tab becomes a read-only history with "Reconcile in Treasury".

### 3.2 Family moves (platform migration)

- MOD-46, MOD-47, MOD-76: `group_key` → `fulfill`. Check MOD-48 and move it with them if it is a costing module.
- MOD-61: `group_key` → `transact`.
- MOD-82 "Treasury: Transfers" and MOD-83 "Treasury: Reconciliation" are inserted as `transact`. A tenant migration copies every MOD-09 grant to MOD-83, so nobody loses reconciliation access. MOD-82 starts with the grants of MOD-49 `approve` holders for approve, and no one else.
- Votes after the move: Accounting is 3 transact (55, 59, 54) to 2 configure (06, 07), so it stays in Transact. Treasury is 3 transact (82, 83, 53) to 1 configure (09).
- Every migration is numbered, reversible and rerunnable (CLAUDE.md, Migrations).

### 3.3 Addresses

Old addresses redirect: `/finance/<key>` and `/finance/<key>/:id` to the new route, `/finance/receivables` to `/billing/invoices?view=ageing`, `/costing/cash-requests` to `/payments/requests`, `/costing/regie` to `/payments/advances`, `/procurement/supplier-invoices` to `/payments/payables`, `/finance/office-expenses` to `/payments/outflows`. Use `screen-registry.json` `redirects[]` and `app.tsx`. Confirm that parameterised redirects keep the id and query string; add support if they do not. Notification deep links and document links stored with old paths keep working through these redirects.

### 3.4 Everything that names a screen

Each moved or renamed screen updates: `areas.ts`, `packages/shared/guide/areas.js`, `screen-registry.json` (route, area, title, `title_fr`, purpose), ⌘K registration (`check:search`), AI manifests that cite routes, `check:prose` title case, the FR dictionary, and the Help Center chapters that mention it.

---

## 4. Payment Requests (TRX-30 to TRX-39)

The rename is a label and route change; the table, module and API keep their `cash_request` names in this programme to avoid a data migration (the API may gain `/payment-requests` aliases).

- **TRX-30. Source kind.** New column `source_kind`: MANUAL_OPS, MANUAL_ADMIN (today's OVH), SUPPLIER_INVOICE, PAYROLL, SALARY_ADVANCE, LOAN_REPAYMENT, TAX, CLIENT_REFUND, ASSET_PURCHASE, BANK_CHARGE. Plus `source_id`, a link back to the record that asked for payment.
- **TRX-31. The cash-advance flag.** `is_cash_advance`. When set, disbursement posts Dr 581 and opens a Cash Advance. When clear, disbursement posts straight to the settled account (401, 422, 162 + 671, 44x, 631, or a 6xx for an after-the-fact charge). Default: set for a manual request paid in cash to a staff beneficiary; clear for every source kind other than MANUAL_* and for a payment made to a supplier against an attached invoice. Finance can change it before approval, never after.
- **TRX-32. The paying account (fixes TRX-01).** `treasury_account_id` is required to disburse, and the credit uses that account's `coa_code`. The Disburse form picks the account, shows its live balance and refuses an amount above it. A cash box warns when it would fall under its float.
- **TRX-33. One-click requests.** A "Request payment" button replaces each pay button: supplier invoice (Payables), payroll run, salary advance, loan instalment (Financing), tax declaration, client refund (credit note), asset purchase. It creates a SUBMITTED request with the amount, payee and source filled in. The source record shows the request and its state, and becomes paid when the request is disbursed. Partial payments keep working.
- **TRX-34. Close the side doors.** Remove `POST /regie/issue`, `POST /office-expenses/:id/post` and `POST /office-expenses`, the supplier invoice `/pay` posting, and debt `/repay` posting. Their behaviour moves into the request's disburse path. Keep read routes.
- **TRX-35. After the fact (D13).** A reconciliation line with no ledger match that is a bank charge, interest or direct debit gets "Record as payment": it creates a BANK_CHARGE request already marked paid from that account and dated on the statement. It still needs approval; the ledger posts on approval.
- **TRX-36. Approval chains.** Keep `disbursal.requested` and `disbursal.approved`. Add an optional chain per `source_kind` so payroll can have a different approver than office supplies.
- **TRX-37. The Finance queue.** `/payments/requests` is the company-wide queue: stage tabs To validate, To approve, To disburse, Advances to justify, All. Finance can raise a request on behalf of anyone. KPIs: waiting approval, approved not paid, paid this month.

## 5. Cash Advances (TRX-40 to TRX-43)

- `/payments/advances` is today's Régie screen, renamed. States read Issued, Part justified, Justified, Overdue, Queried.
- Justification goes through receipts or the file's Budget Reconciliation, as today. Returned cash is a first-class action: "Return unspent cash" picks the cash box it goes back into.
- KPIs: held in advances, overdue, due this week.
- The holder sees their own advances in My Workspace › My Requests (§8).

## 6. Outflows (TRX-50 to TRX-56)

### 6.1 What it is

A **read-only report of money that left the company for good**, one row per outflow (§2.2): direct payments on their payment date, and justified advance lines on their receipt date. It has no create button.

- **KPIs:** out this month, out this year, held in advances (not an outflow, shown so nothing hides), overdue advances, approved waiting to be paid.
- **Charts:** by month and family (stacked), by family and sub-family, top payees.
- **List:** date, family, sub-family, payee, description, amount, request number, operations file. A row opens the request's 360.
- **Primary action:** "Disburse" opens `/payments/requests?stage=to-disburse`. If nothing is waiting, the empty state offers "Raise a payment request".
- The figures reconcile to Statements: Outflows' total by family equals the cash-flow statement's outflow lines for the same period. A test pins this.

### 6.2 Families (D8, D12)

| Family | Derived from | Sub-families |
|---|---|---|
| **Operating** (Exploitation) | Request linked to an operations file, or a supplier invoice for a file's PO | **Recoverable** (dictionary `direction` DISBURSEMENT: billed back to the client) and **Own cost** |
| **Administrative** (Administration) | MANUAL_ADMIN, PAYROLL, SALARY_ADVANCE, TAX, BANK_CHARGE, write-offs | Salaries, Rent and utilities, Taxes and duties, Bank charges, Written off, Other (from the dictionary or the old office expense categories) |
| **Investing** (Investissement) | ASSET_PURCHASE, or a line whose dictionary item is an asset. Also creates the Asset record | Equipment, Vehicles, Buildings, Other |
| **Financing** (Financement) | LOAN_REPAYMENT, dividends | Principal, Interest |

Finance can override one line's family and sub-family, with a reason kept in the audit log. The override never changes the ledger.

### 6.3 Existing office expenses

Each POSTED office expense is backfilled as a MANUAL_ADMIN request already justified, `origin = LEGACY_OFFICE_EXPENSE`, pointing at its existing `entry_id`. **No new posting.** DRAFT office expenses become DRAFT payment requests. The migration is reversible.

## 7. Treasury (TRX-60 to TRX-69)

Master Data creates and holds the 360 (D15). Treasury is where the money is operated. Every account row has "Open 360".

### 7.1 Accounts (`/treasury/accounts`)

A position board, not a form. One card per account grouped by Bank, Cash, Mobile money: ledger balance, in transit in and out, last reconciled date and the gap at that date, float limit for a cash box. KPIs: total available, in transit, held in cash advances, accounts not reconciled for over 30 days. No "New account" button; an empty state links to Master Data.

### 7.2 Transfers (`/treasury/transfers`, MOD-82)

Moving the company's own money between its accounts: bank to cash vault, bank to bank, cash box to bank deposit, mobile money sweep.

- **States:** DRAFT → SUBMITTED → APPROVED → IN_TRANSIT → RECEIVED. REJECTED returns to DRAFT. CANCELLED from DRAFT, SUBMITTED or APPROVED.
- **Approval:** chain event `treasury_transfer.submitted`. Maker and checker must differ, the CEO included, as the workflow executor already enforces (`src/services/workflow/executor.js:237-260`).
- **Postings:** on send, Dr 585 / Cr source, and a fee Dr 631 / Cr source. On receipt, Dr target / Cr 585. A cash box receipt is confirmed by its custodian with a count. Between two bank accounts on the same day, "Send and receive" does both in one step, still through 585.
- **Currency:** if the currencies differ, the rate is recorded and the difference posts to 676 (loss) or 776 (gain).
- **Checks:** the source balance is checked at approval and at send; the target's float limit warns. Attach the bank slip or deposit slip with `<FilePicker>` + `useUpload`.
- **Search, AI and numbering:** `treasury_transfer.search.js`, `treasury_transfer.ai.js` (reads and drafts only, never approve or send), and a numbering type `TRF`.

### 7.3 Reconciliation (`/treasury/reconciliation`, MOD-83)

The existing engine, moved to a workspace across all accounts: statements to match, counts to attest, reconciliations awaiting approval. Same services (`src/modules/master/reconciliation/`); only the screen and its gate move. Adds "Record as payment" (TRX-35) on unmatched bank lines, and "Record as receipt" for unmatched inflows (a normal receivable flow).

### 7.4 Financing (`/treasury/financing`, MOD-53)

Today's Financing screen, plus bureau.lpc.cm's KPIs (we owe, owed to us, waiting approval, next instalment) and a repayment schedule. Repay becomes "Request payment" (TRX-33). Still behind the `finance.debt` flag.

## 8. My Workspace › My Requests (TRX-70 to TRX-73)

A tab for every signed-in person, ungated, self-scoped like My HR.

- **Payment sub-tab:** raise a payment request for yourself (MANUAL_ADMIN, or MANUAL_OPS on a file you work on), follow its state, see your cash advances, upload receipts, and return unspent cash. Endpoints under `/payment-requests/mine` and `/regie/mine`.
- **Purchase sub-tab:** raise and follow your own purchase requests (Procurement).
- Raising a request needs no module grant: it is a request, and approval is the control. Finance's queue (§4) sees everything.
- This may reuse the request form and lines from the Finance screen; it must not fork them.

## 9. Delivery plan

| PR | Title | Closes | Depends on |
|---|---|---|---|
| 0 | `docs(finance): Transact restructure engineering guide` | this guide | |
| 1 | `refactor(nav): split Finance into Billing, Payments, Accounting, Treasury; Costing to Fulfil` | TRX-20 to 29, TRX-61 (Accounts board) | 0 |
| 2 | `feat(payments): payment requests are the only exit for money` | TRX-01, 02, 03, 10, 30 to 37, 40 to 43 | 1 |
| 3 | `feat(payments): Outflows report replaces Office Expenses` | TRX-50 to 56 | 2 |
| 4 | `feat(treasury): transfers, reconciliation workspace, financing` | TRX-60, 62 to 69, TRX-35 | 2 |
| 5 | `feat(workspace): My Requests for payment and purchase` | TRX-70 to 73 | 2 |

PRs 3, 4 and 5 can run in parallel once PR 2 has merged. PR 1 moves no money logic. Its only server change is the `group_key` migration and the new module rows.

## 10. Defaults taken without a question

The owner can override any of these before its PR starts.

1. Routes change to `/billing`, `/payments`, `/accounting`, `/treasury`, with redirects, so an address says where a screen lives.
2. The group's French name is **Facturation** (the approved list said "Factures", which is the Invoices tab).
3. Table and API names stay `cash_request` and `regie`; only what a person reads changes.
4. The cash-advance flag's default (TRX-31).
5. Every employee may raise their own request (§8).
6. MOD-61 moves to `transact`. MOD-82 and MOD-83 are new, with MOD-83 grants copied from MOD-09.
7. Write-offs count as Administrative outflows. Overdue advances (4211) do not.
8. Interest on loans is a Financing outflow, as the cash-flow statement allows.

---

## 11. Prompts for each follow-up chat

Start each in a new claude.ai/code session on this repository. Each prompt is complete on its own.

### PR 1: navigation

```text
Read doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md in full, then CLAUDE.md. Build PR 1 of §9: the navigation restructure in §3, items TRX-20 to TRX-29, plus the Treasury › Accounts position board (§7.1, TRX-61). No money logic changes.

Do: split the Finance area in client/src/app/layout/areas.ts into Billing, Payments, Accounting and Treasury in the order of §3.1; move Cash Requests and Régie into Payments as Payment Requests and Cash Advances (labels and routes only); move Supplier Invoices to Payments as Payables; fold Receivables into Invoices as an Ageing sub-tab gated on MOD-52; rename Proforma & Advances to Proformas & Deposits; keep Office Expenses under Payments under its current name until PR 3; create a Costing area in Fulfil with Costing, Cost Tracking and Budget Reconciliation. Mirror everything in packages/shared/guide/areas.js, screen-registry.json (titles, title_fr, purpose, redirects with ids and query kept), ⌘K search, AI manifests, the FR dictionary and Help Center chapters that name these screens.

Write the platform migration of §3.2 (group_key moves, MOD-82 and MOD-83 rows) and the tenant migration that copies MOD-09 grants to MOD-83, both reversible and rerunnable. Build /treasury/accounts as a read-only board from the existing treasury-360 balance service, with "Open 360" links and no create button.

Pin the new map in areas.test.ts and the ribbon vote tests. Run npm run ci. Open the PR titled as §9 says, then enable auto-merge (squash).
```

### PR 2: the one exit for money

```text
Read doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md in full (especially §1.2 to §1.4, §2, §4, §5), then CLAUDE.md and doc/OHADA_KB.md on 581, 585 and class 5. Build PR 2 of §9: payment requests become the only way money leaves a tenant. Items TRX-01, 02, 03, 10, 30 to 37, 40 to 43.

First re-read every call site in §1.4 and confirm what each posts today, including payroll salaries, salary advances, tax payments, cost tracking and the file reconciliation settlement; record your findings in the PR description.

Then: add source_kind, source_id and is_cash_advance to cash_request (reversible migration); make disbursement credit the chosen treasury account's coa_code and require it in the Disburse form (fixes TRX-01); post per §2.2 (581 only when is_cash_advance, otherwise straight to the settled account); replace each pay button with a one-click "Request payment" (TRX-33) and remove the side-door routes (TRX-34); add "Return unspent cash" to cash advances. Add the one-exit rule to doc/BUILD_CONVENTIONS.md §1, a ledger trigger that enforces it (§2.1, layer 1) and scripts/check-one-exit.js wired into npm run ci and scripts/ci/areas.js (layer 2). Every write the AI can make forwards the actor; RBAC action is edit, never update. Keep the cash_request and regie table and module names.

Tests: one per row of the §2.2 table, the trigger refusing a direct class-5 credit, and the whole jest suite. Update the Help Center chapters these screens appear in. Open the PR titled as §9 says, then enable auto-merge (squash).
```

### PR 3: Outflows

```text
Read doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md in full (especially §2.2 and §6), then CLAUDE.md and the dataviz rules in client/ for charts. PR 2 of that guide has merged. Build PR 3 of §9: the Outflows report replaces Office Expenses at /payments/outflows (MOD-77, renamed). Items TRX-50 to TRX-56.

Build the outflow read model from payment requests and justified cash-advance lines exactly as §2.2 defines an outflow; derive family and sub-family per §6.2 with a Finance override that is audited and never touches the ledger; build the page per §6.1 (KPIs, stacked monthly chart by family, list with row detail, no create button, "Disburse" primary action and the empty state); backfill existing office expenses per §6.3 with no new postings (reversible migration); remove the office expense create and post UI. Add a test that the Outflows totals by family equal the cash-flow statement's outflow lines for a period. Dates day-first, colours from tokens, no em dashes in anything a tenant reads. Update the Help Center and its pictures. Run npm run ci. Open the PR titled as §9 says, then enable auto-merge (squash).
```

### PR 4: Treasury

```text
Read doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md in full (especially §1.6, §1.8, §7, TRX-35), then CLAUDE.md, doc/RECONCILIATION_ENGINEERING_GUIDE.md and doc/TREASURY_MODULE_AUDIT_2026-09-19.md. PR 2 of that guide has merged. Build PR 4 of §9. Items TRX-60, TRX-62 to TRX-69 and TRX-35.

Build Treasury › Transfers (MOD-82) as a new module per §7.2: states, approval chain event treasury_transfer.submitted with maker and checker distinct, postings through 585 with fees on 631 and FX differences on 676 or 776, custodian count on a cash box receipt, balance and float checks, slip attachment with FilePicker and useUpload, numbering type TRF, transfer.search.js and transfer.ai.js (no approve or send for the AI). Allow treasury_transfer in the one-exit trigger and check for moves inside class 5 only. Move the reconciliation workspace to /treasury/reconciliation (MOD-83) per §7.3, leaving a read-only history with "Reconcile in Treasury" on the account 360 in Master Data; add "Record as payment" on unmatched bank charges (TRX-35). Move Financing to /treasury/financing with the KPIs and schedule of §7.4. Treasury never creates an account. Tests for every posting and state, the whole jest suite, Help Center chapter master-data-money updated. Open the PR titled as §9 says, then enable auto-merge (squash).
```

### PR 5: My Requests

```text
Read doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md in full (especially §4 and §8), then CLAUDE.md and the My HR tab in client/src/features/hr/my-hr.tsx as the model for a self-scoped tab. PR 2 of that guide has merged. Build PR 5 of §9: My Workspace › My Requests, items TRX-70 to TRX-73.

Add an ungated My Requests tab to My Workspace with two sub-tabs. Payment: raise a payment request for yourself (MANUAL_ADMIN, or MANUAL_OPS on a file you work on), follow its state, see your cash advances, upload receipts and return unspent cash. Purchase: raise and follow your own purchase requests. Add self-scoped endpoints under /payment-requests/mine (the session decides whose rows, never a parameter). Reuse the Finance request form and lines; do not fork them. Register the tab for ⌘K with title_fr, update the my-workspace Help Center chapter in English and French, run the whole jest suite and npm run ci. Open the PR titled as §9 says, then enable auto-merge (squash).
```
