# Tenant meeting of 31/12/2026: engineering guide

**Status:** locked decisions, being built. **No application code in this document.**
**Date:** 31/12/2026
**Source:** the tenant meeting of 31/12/2026 (two full transcripts read line by line), the code at `main` (`3c1a11b1c`), read-only checks of LIVE, and 28 answers given by the owner the same evening.
**Goal:** the whole flow, from the lead to the reconciliation, is right and looks the same everywhere before real use starts on 04/01/2027.

The tracker that drives this work stays outside the repository because it holds tenant data. Every row here carries its tracker ID (`CST-22`, `SIG-24`, ...), so a PR can name the rows it closes. This guide never names a tenant, a client, a supplier or an employee.

**This is a SaaS.** Each rule below is for every company on the platform. What one company prefers is a setting, never a line of code.

---

## 1. Locked decisions

| No | Decision | Rows |
|---|---|---|
| D1 | **Every paper gets its number at approval**: quotation, transit order, delivery note, payment request, costing. Refused and sent again, it is still without a number; once given, the number is kept for life. Until then a paper is named in words ("Payment request for file X"), never by a raw id. Invoices keep their number at posting. | ACC-15 |
| D2 | **One planned cost, without our own VAT.** The costing adds no VAT on our services; the quotation adds it by itself, so no client price changes. A charge paid for the client counts with its supplier's VAT. | CST-25 |
| D3 | A supplier's VAT on our own costs has its own box: it is in the cash that can be asked, not in the cost nor the margin, because it is recovered. | CST-33 |
| D4 | Payment request: one person checks (step 1), another approves (step 2), a third pays. Nobody is the only one to approve what they pay. Who they are is each company's setting. | CST-23, ACC-14 |
| D5 | A line more than 1,000 F over its budget asks for the reason at once, whatever the percentage. The amount is a setting. | CST-28 |
| D6 | The reconciliation is grey while nothing was paid for the file AND no supplier invoice or other cost is recorded. | CST-27 |
| D7 | On an operations file the supplier's invoice is the proof on the payment request line. Payables is for a supplier who gives credit, only for a line no payment request covers. A covered line is refused there, names the request, and offers to attach the invoice to it. | INV-61 |
| D8 | **One worksheet for every paper**, taken from the transit order: one main button, View, one icon, the rest behind three dots. Approve and Reject are on the page for whoever decides. All papers before Monday. | APP-50, APP-13 |
| D9 | **One rule for every list**: click the row, the record opens; no action buttons on the row. The 48 lists of the plan (section 5) before Monday. | APP-51 |
| D10 | Approvals: one Review button. A window shows the printed paper and its facts; Approve and Reject are inside it. | APP-52 |
| D11 | **Signatories, strict on every paper that needs a signature.** The typed name must be on the client's list (small spelling differences allowed), and the code goes to that person's own address. A name not on the list is refused and the salesperson is told. The Send windows ask us to name at least one signatory when the list is empty. Each person can be allowed per paper. | SIG-23 |
| D12 | A delivery note is refused at Submit while the steps up to the release of the goods are not done. Only the CEO can pass it, with a reason kept in the history. | DEL-15 |
| D13 | Papers, emails, signing pages and codes follow the client's language. Nothing chosen means **English**, never French. Official accounting and tax papers follow the company's setting. | SIG-24 |
| D14 | Extra Charges print the estimated discount, the new total and "Subject to the agreement of the shipping line". This replaces the decision of 26/12/2026. | CST-19 |
| D15 | The port of loading stays optional in the costing. The client is asked at acceptance, "I do not know it yet" allowed. | OPS-13 |
| D16 | A client becomes Active only when its required papers are checked and not expired. Accepting a quotation and opening a file still work before that. | PPL-29 |
| D17 | When a client signs or accepts: the sender, the officer of the file and the salesperson are told, in the app and by email. | SIG-25 |
| D18 | Cost Tracking shows Budget, Paid Out, Spent, Left. "Received from the Client" is a line of its own. The word Advance goes. | CST-26 |
| D19 | A new container number needs 4 letters and 7 digits. A wrong last digit only gives a warning. Stored numbers never block a save. | OPS-15 |
| D20 | A tick somebody removed stays removed ("Justification required"). A receipt is asked only once the money is paid. | CST-22, CST-21 |

**Turned down in the meeting, do not build:** Excel-like filters on every column of Cost Tracking; printing the currency only once on a quotation; drawing hand-typed places on the map; another wording for "HR has everything it asked for".

---

## 2. Who builds what

Two chats never edit the same files. A chat that needs a file owned by another says so in its PR.

| Chat | Owns | Migrations (tenant) |
|---|---|---|
| 1 Worksheet and Approvals | `client/src/components/worksheet/`, `components/ui/dialog.tsx`, `features/governance/**`, `src/modules/workflow/**`, `src/modules/smartcomm/smartcomm.erp*`, `features/comms/chat/erp-*`, `record-details.tsx` | 16630 to 16639 |
| 2 Costing | `src/modules/costing/costing`, `costing_request`, `shared/finance/line-money.sql.js`, `costing-sheet-360.tsx`, `costing-requests.tsx`, Extra Charges simulation | 16640 to 16649 |
| 3 Payment requests | `costing/cash_request`, `dossier_reconciliation`, `cost_tracking`, `my_payment_request`, `supplier_invoice.service.js`, the other files of `client/src/features/costing` | 16650 to 16669 |
| 4 Signing and quotation | `vault/signature_*`, `document_signature`, `commercial/quotation*`, `features/commercial`, `public-web/src/features/sign`, the acceptance page | 16670 to 16689 |
| 5 Mail and papers | `services/mail-layout.js`, `src/modules/mail`, `vault/compliance*`, `components/mail`, `party-360.tsx`, `features/hr/employee-*`, `features/portal/client-*`, `lead-mails.tsx`, `require-auth.tsx`, the purge children | 16690 to 16699 |
| 6 Operations | `src/modules/operations`, `features/operations`, `features/dashboard`, `container-number.js` | 16700 to 16719 |
| 7 Lists, money side | lists and pages of billing, purchasing, treasury, accounting, sales; `components/document-view.tsx` | 16720 to 16729 |
| 8 Lists, the rest | lists and pages of HR, fleet, warehouse, control, settings, support, library | 16730 to 16739 |
| 9 Click-through tests | nothing: it tries what the others built | none |

**How a chat works.** Small PRs, a failing test first, the tracker rows named in the description, what a person should click to check it. The lead chat reviews every PR and merges it; nobody queues auto-merge before that review. Order: urgent bugs first, then the shared worksheet and list pieces as soon as they are on `main`, then the rest. A row is done when the lead chat has checked it on LIVE.

**Three words used below.** *Débours*: a charge paid for the client at cost. *Service*: a charge of our own, with our VAT on the invoice. *Own cost*: what we pay a trucker or a line for something we resell.

---

## 3. The points, chat by chat

Each row: what happens today and why, then what must be true.

### 3.1 Worksheet and Approvals

| Row | Today, and the cause | Done when |
|---|---|---|
| APP-50 | Transit order and delivery note follow the model. Costing, payment request, reconciliation and file have 10 to 23 buttons in their code and no three dots; the quotation has three dots but no Approve. | One component; every paper's page uses it; nothing a person could do is lost |
| APP-52 | `approvals.tsx` lists a title and an amount, with Approve and Reject on the row. Nobody sees the paper. | The Review window shows the printed paper; the next item opens after a decision; same window from Today |
| APP-46 | `dialog.tsx:63,173-175`: every window closes on an outside click. About 245 windows with text fields are unprotected; 10 use `useCloseGuard`. | Typed text asks "Close without saving?" on outside click, Escape and X. Nothing typed: closes at once |
| ACC-13 | `approval-chains.tsx:308-310`: totals without a click, no search. The dialog says an empty chain lets a request pass; for payment requests a fallback decision opens instead. | Search, clickable totals, a true sentence |
| APP-47 | `erp-picker.tsx:52` offers 5 kinds; the search registry knows about 28. | A dropdown with every kind the reader may open |
| APP-48 | `smartcomm.erp.service.js:154,177,256,274,298,319` link to addresses that are not routes, so the app falls back to Home. | Each card opens its record, old messages too |
| APP-49 | `record-details.tsx:41-44` prints nothing when no person made the change. | "By System" |
| SIG-26 | An approver with no signature image seals the paper with a text block; nothing warns them. | They are told before approving, with a link to My Signature |

### 3.2 Costing

| Row | Today, and the cause | Done when |
|---|---|---|
| CST-25 | Two bases: `COSTING_LINE.ttc` (`line-money.sql.js:45`: costing, approvals, payment request, reconciliation) and `COSTING_LINE.cost` (:46: file, cost tracking). A service line gets our sales VAT by default (`costing.suggest.js:349`, `lib/vat.ts:92`). | One figure everywhere. A test proves that the quotation's total does not move |
| CST-33 | A service or own-cost line cannot hold a supplier's VAT (`upstream_vat_amount` is read for débours only). | The box exists; cash budget = cost + recoverable supplier VAT |
| CST-18 | The sheet draws the approved lines until the new version is approved (`costing-sheet-360.tsx:848-862`). | New lines and total first, a switch "New Version / In Use Now", changes marked |
| CST-17 | `costing.service.js:147` tells the holders of the approve right, not the people of the chain. Same in `purchase_order.service.js:389`. Unlocking a transit order or a delivery note tells nobody. | The chain's people get the alert and the email and can decide from it |
| CST-19 | `extra-charges.js:7-8` leaves the discount out on purpose; `printed()` drops the figures; an estimate from a file does not store its discount. | D14, on the PDF and in the email |
| ACC-15 | The costing is numbered at submission (`costing.service.js:625`). | D1 |

### 3.3 Payment requests, reconciliation, Cost Tracking

| Row | Today, and the cause | Done when |
|---|---|---|
| CST-22 | `replaceLines` calls `applyCatalogueObligations`, which forces the tick back on. | An explicit "no" survives Save, approval and the reconciliation |
| CST-21 | `checkProof` runs on create, edit and import. | The first alert comes after the payment |
| ACC-15 | `cash_request.service.js:953` gives a number only when the screen sends the company; it never does, so a request was approved without one. | D1; the server finds the company by itself |
| CST-23 | Two chains with unclear names. | "Step 1: check", "step 2: approval" |
| CST-20 | A plain list of files (`cash-request-form.tsx:398-405`). | The rich picker, with BL and goods |
| CST-24 | The amount is empty, although empty means everything. | What is left is filled in, in every money window |
| INV-61 | No supplier invoice line knows its budget line. | D7 |
| CST-27 | Nothing checks that money was paid. | D6, on the page and on the server |
| CST-28 | The reason window exists but does not open by itself, and only above 1,000 F AND 2%. | D5; it does not close without a reason; the reason shows on the line |
| CST-29, CST-31 | Each figure saves on leaving the box and nothing says so; the day is typed line by line. | "Saved" appears; "Same Day for All Lines" |
| CST-32 | Five buttons after submission. | One main button, three dots |
| CST-26 | Rows cannot be clicked, the picker is on two tabs, money paid out is not counted before settlement. | D18, for one file, line by line |
| CST-30 | Not a fault: the books start on 01/01/2027. | Disburse, settle and deposit tried with a January date |

### 3.4 Signing and the quotation

| Row | Today, and the cause | Done when |
|---|---|---|
| SIG-24 | The window sends no language and nine places fall back to French. | One `languageFor()`: company limit, paper, contact, client, then English. A Language box on contact and client |
| SIG-23 | The code goes to the address the paper was sent to; the typed name is checked against nothing. | D11 |
| SIG-27 | No upload on the signing page. When staff match a scan, `settleWetParty` never completes the paper. | The client sends the scan from the page; one click confirms; the paper changes status |
| SIG-25 | Only the creator of the request is told; the team only for a portal acceptance. | D17 |
| OPS-13 | The file is created without the port and only Operations are told. | D15 |
| QUO-30 | Three free letters on the quotation and the quote request; fixed lists on purchase orders and contracts. | The company's list everywhere |
| QUO-31 | The quotation reads only the number and status of its costing. | Its notes show, marked internal, with Copy, never printed |

### 3.5 Mail, client and staff papers

| Row | Today, and the cause | Done when |
|---|---|---|
| PPL-30 | Request from Client only writes portal rows; a client who never signed in to the portal is told nothing, and the screen says it was sent. | A real email leaves, or the screen says that nobody can be reached |
| PPL-26 | Gmail replaces our Message-ID, so a reply is not recognised; the Documents tab never lists files received by email; the conversation stays under the lead. | "Received by Email" on the client, one click to match |
| PPL-31, PPL-27 | No View before Accept; Accept adds a line instead of completing the one without a file. | View everywhere; one line with scan, number and dates |
| PPL-29 | `party-lifecycle.service.js:111-122` ignores checked and expired. | D16 |
| PPL-28 | `require-auth.tsx:19` keeps only the pathname, so after a sign-in the first record of the list opens; Add Document does not say whose it is. | The same record is open; the title names the client |
| MAI-40 | Nine windows without sender, copy and conversation. | The same email window everywhere |
| MAI-39 | A typed empty line becomes a small gap. | It stays an empty line |
| DEL-14 | The message box is empty; the server writes its own text unseen. | The text is in the box, in the client's language |
| MAI-41 | No limit on Chase Again. | Once a day per request |
| LED-13 | `lead-mails.tsx:130` hides pictures and does not say so. | Show Images on the lead |
| EML-07 | A staff email left in French for someone who works in English. | The person's language, else the company's |
| CLN-10 | The purge of a lead forgets its quote request and costing. | Nothing is left behind |

### 3.6 Operations

| Row | Today, and the cause | Done when |
|---|---|---|
| DEL-12 | `dossier-prefill.js:313-327` copies the whole shipment into every note. | A note lists only its own containers |
| DEL-13, DEL-16 | The count is loaded but not shown; a note sent for signature says it was not sent. | "Delivered: 2 of 4 containers" at the top and in the list; when and to whom it was sent |
| DEL-15 | No check. "Everything before delivery" would block every job, because the exit from the port comes after the note. | D12, with a flag per stage: sea to the shipping line's release, air to cargo released, hinterland to the carrier's release, inland to truck assigned, warehouse to the release order, end-to-end and project to import clearance; none for sea export, brokerage, representation; rail proposed by the chat |
| OPS-15 | `container-number.js:20` accepts 6 digits. | D19 |
| OPS-14, OPS-11 | The amount is right but its tab shows no receipts; the count includes drafts. | "Paid and Outstanding", invoice by invoice |
| OPS-16 | The Validator line reads a step removed on 17/12/2026. | Gone when empty |
| OPS-13 | The map's count ignores a file with an empty port. | It is counted |

---

## 4. The worksheet

Model: `client/src/features/operations/transit-order-360.tsx` and `transit-order-actions.tsx`. Component: `client/src/components/worksheet/`.

1. **One main button**: the next step for this reader. Somebody else's turn: no strong button, and the page says whose turn it is.
2. **Approve and Reject on the page**, side by side, when the approval waits for this reader.
3. **View** opens the printed paper.
4. **One icon**: the pencil while it can be changed, the open padlock once it is locked.
5. **Three dots** for everything else; what destroys comes last, in red.
6. Moving a button never changes who may press it. The server's check stays as it is.
7. Something typed is never lost: the page warns before it closes.
8. What moves money or a stage always asks first.

---

## 5. The lists

**Rule.** Click the row, the record opens. No action buttons on the row, except the one named below. Search, clickable totals, newest first, page by page. New opens the new record. Every page is registered for search, with its French title. Each PR carries the table "button of today, where it went".

### Step 1: the page exists, clear the row

| Area | List | Buttons on the row today | The row will | Left on the row | Move to the page first | File |
|---|---|---|---|---|---|---|
| Payments | Payment Requests | View, Import Costing, Submit, Validate, Reject, Approve, Disburse, Pay instalment, Justify | Opens the payment request | None | Disburse, Pay instalment and Justify: only on the list today | `features/costing/pages.tsx` |
| Costing | Costing Requests | Start Pricing, or Open Costing | Opens the costing. Before one exists, opens the request. | Start Pricing, only while nobody has started | Nothing. Drop Open Costing: the row does it. | `features/costing/costing-requests.tsx` |
| Operations | Operations Files | Edit, Start, Complete | Opens the file | None | Nothing: Edit, Start and Complete are on the page | `features/operations/operation-files.tsx` |
| Operations | Transit Orders | View (prints the paper) | Opens the transit order | None | Nothing: View is on the page | `features/operations/transit-orders.tsx` |
| Operations | Delivery Notes | View (prints the paper) | Opens the delivery note | None | Nothing: View is on the page | `features/operations/delivery-notes.tsx` |
| Billing | Proformas & Deposits (Deposits) | Record Money, Refund, View | Opens the deposit invoice | None | Refund: only on the list today | `features/finance/deposit-invoice-list.tsx` |
| Billing | Proformas & Deposits (Pro Formas) | Ask for a Deposit, View | Opens the pro forma | None | Nothing: Ask for a Deposit is on the paper | `features/finance/pro-forma-list.tsx` |
| HR | Contracts | View, Delete Draft, Issue Contract, Mark Signed, End, Renew, Edit, Open | Opens the contract (does nothing today) | None | Nothing: every action is on the page | `features/hr/contracts.tsx` |
| HR | Training Sessions | Edit, Open | Opens the session | None | Nothing: Edit is on the page | `features/hr/trainings.tsx` |
| Control | Users | Edit, Access, Confirm New Email, Restore, More menu | Opens the person | None | Edit, Confirm New Email, Restore, Send Invitation, Set Password, Reset Authenticator, Remove User | `features/security/users.tsx` |
| Control | Roles | Open, Delete | Opens the role | None | Delete | `features/security/roles.tsx` |
| Settings | Website Insights | Edit, Publish or Unpublish, Pin, Delete | Opens the article | None | Publish, Unpublish, Delete | `features/settings/website-insights.tsx` |

### Step 2: turn the pop-up into a page

| Area | List | Buttons on the row today | The row will | Left on the row | Move to the page first | File |
|---|---|---|---|---|---|---|
| Payments | Cash Advances | Manage, View | Opens the advance | None | View (prints the paper) | `features/costing/pages.tsx` |
| Treasury | Transfers | None | Opens the transfer | None | Nothing: every action is in the pop-up | `features/finance/treasury-transfers.tsx` |
| Billing | Invoices (Ageing) | Post, or Use on an Invoice | Opens the receipt | None | Post. Use on an Invoice is in the pop-up. | `features/finance/receivables.tsx` |
| Accounting | Assets | Schedule, Depreciate, Dispose, Request Payment | Opens the asset | None | Depreciate, Dispose, Request Payment | `features/finance/assets.tsx` |
| Sales | General Enquiries | Manage | Opens the enquiry (needs Manage today) | None | Nothing: every action is in the pop-up | `features/sales/enquiries.tsx` |
| Sales | Extra-charge Simulation | None | Opens the simulation | None | Nothing | `features/commercial/extra-charge-simulations.tsx` |
| Fleet | Work Orders | Open | Opens the work order (needs Open today) | None | Nothing: every action is in the pop-up | `features/fleet/work-orders.tsx` |
| Warehouse | Outbound | Open | Opens the order (needs Open today) | None | Nothing: every action is in the pop-up | `features/wms/outbound.tsx` |
| Warehouse | Inventory | Manage | Opens the item (needs Manage today) | None | Nothing: every action is in the pop-up | `features/wms/inventory.tsx` |
| HR | Discipline | None | Opens the case | None | Nothing: every action is in the pop-up | `features/hr/discipline.tsx` |
| HR | Procedures | Open | Opens the procedure | None | Nothing: every action is in the pop-up | `features/hr/sops.tsx` |
| HR | Appraisals | Buttons on each round and rating | Opens the review | Those on the round card, to decide | Nothing for the review itself | `features/hr/appraisal.tsx` |

### Step 3: build the page

| Area | List | Buttons on the row today | The row will | Left on the row | Move to the page first | File |
|---|---|---|---|---|---|---|
| Billing | Invoices (All Invoices) | Edit, Submit, Supporting Bills, View | Opens the invoice | None | Edit, Submit, Supporting Bills, View. The Supporting Bills page already has Edit and Submit: start from it. | `features/finance/invoices.tsx` |
| Billing | Credit Notes | View, Edit, Submit, Request Refund | Opens the credit note | None | View, Edit, Submit, Request Refund | `features/finance/credit-notes.tsx` |
| Procurement | Purchase Orders | View, Edit, Issue, Approve, Request Payment, Request unlock, Unlock, Deny | Opens the order | None | View, Edit, Issue, Approve, Request Payment, Request unlock, Unlock, Deny | `features/procurement/purchase-orders.tsx` |
| Payments | Payables | View, Edit, Submit for Approval, Post, Request Payment, Reverse | Opens the supplier invoice | None | View, Edit, Submit for Approval, Post, Request Payment, Reverse | `features/procurement/supplier-invoices.tsx` |
| Procurement | Purchase Requests | View, Submit | Opens the request | None | View, Submit. My Requests already has a pop-up of it: start from that. | `features/procurement/purchase-requests.tsx` |
| Procurement | Goods Received | View, Send to warehouse | Opens the receipt | None | View, Send to warehouse | `features/procurement/goods-received.tsx` |
| Fleet | Dispatch | View, Cancel, Check out, Check in | Opens the trip | None | View, Cancel, Check out, Check in | `features/fleet/dispatch.tsx` |
| Warehouse | Inbound / GRN | View, Reject, Pass QA | Opens the receipt | None | View, Reject, Pass QA | `features/wms/inbound.tsx` |
| Warehouse | Cycle Counts | View | Opens the count | None | View | `features/wms/cycle-count.tsx` |

### Step 4: one button at most

| Area | List | Buttons on the row today | The row will | Left on the row | Move to the page first | File |
|---|---|---|---|---|---|---|
| HR | Leave & Allowances | Reject, Approve or Validate, End Early, Cancel | Opens the request (pop-up) | None | End Early, Cancel | `features/hr/leave.tsx` |
| HR | Payroll (Deductions) | Pause or Resume, Request Payment, More menu | Opens the deduction (pop-up) | None | Pause, Resume, Request Payment, Mark as Paid Out, Cancel Deduction | `features/hr/payroll-deductions.tsx` |
| Control | Approval Chains | Set Up Chain, Needs No Approval, Needs Approval | Opens the chain (pop-up) | Set Up Chain, where there is none | Nothing | `features/governance/approval-chains.tsx` |
| Support | Support & Feedback | Rate the Fix | Opens the ticket (pop-up) | None | Nothing: Rate the Fix is in the pop-up | `features/support/support-page.tsx` |
| Accounting | Chart of Accounts | Edit | Opens the account form (pop-up) | None | Nothing: Edit opens the same form | `features/finance/chart-of-accounts.tsx` |
| Control | Approvals | Open, or Validate, Approve, Reject | Opens the Review window (D10): the paper, its facts, Validate or Approve, and Reject | Review, for every kind of paper | Nothing | `features/governance/approvals.tsx` |
| Accounting | Tax Center (Declarations) | Approve, Submit, Request Payment | Nothing | Approve, then Submit | Nothing | `features/finance/tax-center.tsx` |
| Fleet | Incidents | Start review, Close | Nothing | Start Review, then Close | Nothing | `features/fleet/incidents.tsx` |
| Warehouse | Equipment | Check out, Return, Maint., Available, Retire, Restore | Nothing | The next step only | Nothing | `features/wms/equipment.tsx` |
| Sales | Success Stories | Edit, Sign off, Publish, Unpublish | Opens the edit form | Sign Off, then Publish | Nothing | `features/sales/success-stories.tsx` |
| HR | Recruitment (Talent Pool) | Consider, Edit, Remove | Nothing | Consider | Nothing | `features/hr/talent-pool.tsx` |
| HR | Attendance (Today) | Reopen (Approve and Reject on held clock-ins) | Nothing | Approve, or Reopen | Nothing | `features/hr/attendance.tsx` |
| Control | Portal Access | Edit, Resend Invitation, More menu | Opens the edit form | None | Nothing | `features/portal/portal-access.tsx` |
| Library | Trash | Restore, Delete for Good | Nothing | Restore | Nothing | `features/library/trash.tsx` |
| Control | Compliance Flags | Request, Upload and chase buttons, links | Nothing | The first action only | Nothing | `features/vault/compliance-flags.tsx` |

### No change

Costing, Financing, Quotations, Recruitment (Candidates), Payroll (Run History), Calls, Outflows, Audit Log (Activity), My Requests, Tasks, Accounts, Journals, Vehicle Compliance, Driver Licences, Notifications, Invoices (By File), Reconciliation, Leads, Margins, Vehicles, Fuel Log, Locations, Employees, Recruitment (Vacancies), Clients, Suppliers, Corporate Entities, Treasury, Service Types, Expense Rates, Financial Dictionary, Currencies, Tax, Documents, Module Catalogue.

---

## 6. LIVE: what the lead chat does itself

| Row | What | How |
|---|---|---|
| CLN-11, CLN-06 | Remove the records made during the meeting | Backup checked first, exact list written down, one transaction, counts before and after. Before any real payment, because a client with money paid can no longer be removed |
| ACC-14 | Rights to check and to pay payment requests | Tried in TEST, then set in Settings; old values kept |
| NUM-06 | Costing numbers restart each year | Settings, Document Numbering |
| ACT-23 | Languages of papers | Admin console, Languages |

**For people, not for code:** each approver uploads a signature (ACT-26); the opening balances of 2027 (ACT-28); the company page on LinkedIn (ACT-27).

---

## 7. How it is checked

1. The chat's own tests, then GitHub's.
2. The lead chat reads the change, looking for: rights that moved with a button, an amount computed twice, a text in one language only, a list that lost an action.
3. The click-through chat tries it on a practice copy: computer and phone, light and dark, as each kind of user.
4. After the merge: the app's and the worker's logs, then the screen on LIVE (reading) and in TEST (writing).
5. The owner's own list in My Notes says what to click, in his words.
