---
title: Payments
area: payments
summary: The money that leaves your company. Payment requests from the draft to the receipt, cash advances given to staff, suppliers' invoices, and the report of everything that went out.
covers: client/src/features/finance/payments-hub.tsx, client/src/features/costing/cash-requests.tsx, client/src/features/costing/cash-request-360.tsx, client/src/features/costing/cash-request-buttons.tsx, client/src/features/costing/cash-request-actions.tsx, client/src/features/costing/cash-request-form.tsx, client/src/features/costing/cash-request-lines.tsx, client/src/features/costing/use-request-moves.ts, client/src/features/costing/payment-method.tsx, client/src/features/costing/cash-advances.tsx, client/src/features/costing/cash-advance-360.tsx, client/src/features/costing/regie-detail.tsx, client/src/features/costing/regie-model.ts, client/src/features/costing/request-payment-button.tsx, client/src/features/procurement/supplier-invoices.tsx, client/src/features/procurement/supplier-invoice-360.tsx, client/src/features/procurement/supplier-invoice-actions.tsx, client/src/features/procurement/supplier-invoice-dialogs.tsx, client/src/features/finance/outflows.tsx, src/modules/costing/cash_request, src/modules/costing/regie, src/modules/procurement/supplier_invoice, src/modules/finance/outflow
---

Payments is where money leaves your company. It has four pages: **Payment Requests**, **Cash Advances**,
**Payables** and **Outflows**.

One rule explains the rest: money leaves only through an approved payment request. Whoever asks does not approve,
and whoever approves does not pay. Only the CEO may do both.

If you are new here, read [Where to Begin](#payments-start), then
[An Expense from Start to End](#payments-whole-expense). To choose between a payment request, a cash advance and a
supplier's invoice, read [Which One to Use](#payments-which).

An employee who asks for money for their own work does it in [My Requests](#ws-my-requests). This chapter is the side of
those who check, approve, pay and keep the accounts.

## Who Can Do What {#payments-access}

These are the roles a new company starts with. Your company can change them in [Control · Roles](/control/roles).

| Role | Payment Requests and Cash Advances | Payables | Outflows |
|---|---|---|---|
| CEO | Everything | Everything | Everything |
| Finance | Make and correct requests, record receipts and cash returned. Not check, approve or pay | See, and put an approved invoice in the books | Not opened |
| Management | See, and approve | See, and approve | Not opened |
| Operations | Make and correct requests | See | Not opened |
| Procurement | Not opened | Enter and correct suppliers' invoices, and ask for their payment | Not opened |
| Accountant | See | Not opened | Not opened |
| Warehouse | Not opened | See | Not opened |
| Super Admin | See | See | Not opened |

In a new company, only the CEO can check a request, pay it, or open Outflows. An administrator shares this work out
in [Control · Roles](/control/roles), before you begin:

| So that somebody can… | Give them, in Roles | And on their page in [Users](/control/users) |
|---|---|---|
| Check and approve requests | **Approve** on payment requests | **Signing Authority** |
| Pay | **Pay** on payment requests. It does not let them approve | **Signing Authority** |
| Enter suppliers' invoices | **Work** on suppliers' invoices | |
| Read Outflows | **View** on outflows | |
| Settle what was spent on a file | **Approve** on budget reconciliation | |

**Signing Authority** is a second key, apart from the role: without it, **Approve**, **Reject**, **Disburse** and
**Settle at What Was Paid** do not appear. Nobody can give it to themselves ([Give a Person Access](#ctl-user-access)).

Who checks and who approves is set in [Approval Chains](#ctl-chains). In a new company, a payment request is checked by the
line manager of whoever asked and by the CEO, then approved by the CEO. A supplier's invoice is approved by the CEO. This
chapter says "the approver" for whoever your company chose.

## Where to Begin {#payments-start}

### Before the First Payment {#payments-start-first}

Check these once.

| What | Where | Why |
|---|---|---|
| Who checks, who approves, who pays | [Control · Roles](/control/roles), [Control · Users](/control/users) and [Approval Chains](#ctl-chains) | Without it, every request waits for the CEO |
| Your bank accounts, cash boxes and mobile money accounts, each with its ledger account | [Treasury Accounts](#mdm-treasury) | You choose one to pay from. Praxis refuses to pay more than it holds |
| Your suppliers, active, verified and approved | [Suppliers](#mdp-suppliers) | A supplier's invoice is refused otherwise |
| Your charges, each with its posting rule for a purchase | [Posting Rules](#mds-dict-posting) | Each line needs its account |
| The line manager of each employee | [Employees](/hr/employees) | The first check goes to them |

And for each operations file: its costing must be approved before you ask for money on it ([Costing](/costing/costing)).
The approved costing is the file's budget. Each request draws on it. A draft can be saved without it, but it
cannot be filled from the budget, nor submitted.

### Each Day, Each Week, Each Month {#payments-start-rhythm}

| When | What to do | Where |
|---|---|---|
| Each day | Check, then approve, what waits for you | [Approvals](/control/approvals) |
| Each day | Pay what is approved | [Payment Requests](/payments/requests?stage=to-disburse), **To Disburse** |
| Each day | Enter the suppliers' invoices that arrived | [Payables](/payments/payables) |
| Each day | Check the receipts people handed in. No alert tells you: look | [Payment Requests](/payments/requests?stage=to-check) and [Cash Advances](/payments/advances?stage=to-check), **To Check** |
| Each week | Ask for the receipts of late advances | [Cash Advances](/payments/advances?stage=overdue), **Overdue** |
| Each week | Look at the suppliers' invoices that fall due | [Payables](/payments/payables), **Not Paid**, column **Due** |
| Each month | Clear the advances still open, before the month is closed in the books | [Cash Advances](/payments/advances), **Held by Staff** |
| Each month | Read what went out, and compare it with the cash-flow statement | [Outflows](/payments/outflows) ([The End of the Month](#payments-outflows-month)) |

## The Words of Payments {#payments-words}

| Word | What it means |
|---|---|
| Payment request | The paper that asks for money to leave. It is checked, approved, then paid |
| Beneficiary | Who receives the money |
| Operations, or overhead | For a client's file, or for running the company (rent, fuel, office supplies) |
| Costing | The budget of a file: what its work should cost. It is approved before any money is asked for |
| Validate | The first check: is the request right and complete? |
| Approve | The decision: this money may leave |
| Disburse | Pay: the money leaves the account |
| Instalment | One of several payments of the same request |
| Cash advance | Money given to an employee before they spend it. They owe you the receipts, or the money |
| Justify | Show, with receipts, what the money was spent on |
| Settle short | End a request at what was paid. The rest will not be paid |
| Payable | What you owe a supplier |
| Supplier invoice, or bill | The paper a supplier sends you to be paid |
| Purchase order | The order you gave the supplier before they worked |
| Tax withheld | The part of a supplier's price you keep back and pay to the State for them |
| HT, TTC | Before VAT, VAT included |
| Disbursement | In Billing and on a line, a cost the client will repay at its price. On this page's buttons, **Disburse** simply means to pay |
| Post, or put in the books | Write it in the accounts. It can then only be corrected by another entry |
| Reverse | Write the same entry again the other way round, so that it cancels |
| Write off | Accept that the money is lost, and record it as a loss |
| Outflow | Money that left for good |
| Cash-flow statement | The accountants' report of the money that came in and went out |

## Which One to Use {#payments-which}

| What happens | Use | Why |
|---|---|---|
| A supplier sent an invoice you will pay later | A supplier's invoice ([Enter a Supplier's Invoice](#payments-bill-new)) | The debt is in the books from that day, and its payment request is made by itself |
| A small cost is paid at once, with its receipt | A payment request ([Make a Payment Request](#payments-request-new)) | It never was a debt |
| An employee needs money before they know the exact cost | A payment request marked as a **Cash Advance** ([Cash Advances](#payments-advances)) | They owe you receipts for it |
| You pay a supplier before their invoice | **Request Payment** on the [purchase order](/procurement/purchase-orders) | The advance is taken off their invoice when it comes |
| You give a client their money back | [Give Money Back](#billing-refund), in Billing | The request is made from the credit note or the deposit |
| Salaries, taxes, loans | Their own pages: [Payroll](/hr/payroll), [Tax Center](/accounting/tax), [Financing](/treasury/financing) | The request arrives here ready to be approved |
| You move money between your own accounts | [Transfers](/treasury/transfers) | Nothing leaves the company |

> **Important:** Never ask for the same money twice. If the supplier's invoice is in Payables, do not also make a payment
> request by hand: it has one already.

## Payment Requests {#payments-requests screen=/payments/requests}

Payment Requests lists all the money asked for, and where each request stands.

| Part | What it shows |
|---|---|
| **To Validate** | Waiting for the first check |
| **To Approve** | Checked, waiting for the decision |
| **To Disburse** | Approved, waiting to be paid, in whole or for the rest |
| **Cash Advances** | Paid, and the receipts have not come yet |
| **To Check** | Somebody says what was spent: Finance checks it |
| **Paid This Month** | The total paid since the first of the month |
| **New Request** | Starts one |

| Status | What it means | Who acts next |
|---|---|---|
| **Draft** | Being prepared | Whoever wrote it |
| **To validate** | Submitted. Its lines are locked | Whoever checks |
| **To approve** | Checked | The approver |
| **To disburse** | Approved, with its number | Whoever pays |
| **Part paid** | An instalment was paid | Whoever pays |
| **Disbursed** | All of it was paid | Whoever received it: the receipts |
| **Settled short** | Ended at what was paid | Whoever received it: the receipts |
| **Justified** | The receipts are accepted. It is finished | Nobody |
| **Rejected** | Refused, with a reason | Whoever wrote it |

Press a line to open a request. Its page has one main button: the next step for you. A sentence says who it waits for
when it is not you. The rest is behind the three dots.

### Read a Request's Page {#payments-request-page}

| Part | What it shows |
|---|---|
| **What the Money Is For** | Each line, what the budget has left for it, and what is asked |
| **Amount Requested** | The total to pay |
| **Budgetary Control** | For a file: the budget, what others asked for, what suppliers invoiced, and **Remaining after this** |
| **Disbursement** | What was paid, when, and its receipt |
| **Request** | The beneficiary, whether it is a **Cash Advance**, and how it is paid |

A request that came from elsewhere says so beside **Raised From**: a supplier's invoice, a payroll, a tax, a refund.

### Make a Payment Request {#payments-request-new needs="MOD-49 create"}

What it changes: nothing in the books. Nobody is told until you submit it.

1. Check that the file's costing is approved. If it is not, have it approved first.
2. Open [Payments · Payment Requests](/payments/requests) and press **New Request**.
3. Choose the **Category**: **Operations** for a file, **Overhead** for the company.
4. In **Beneficiary**, write who receives the money.
5. For a file, choose it. For overhead, choose the **Cost Centre** and write the **Justification**.
6. Choose the **Disbursement Method**: **Cash**, **Bank Transfer**, **Cheque** or **Mobile Money**, and fill in what it
   asks for.
7. Press **Create and Open**. The request opens as a draft.
8. For a file, the lines come from its budget. If there is none, press **Load From Budget**. Lower each line to what you
   need now, and remove the others. For overhead, press **Add Line** for each cost.
9. Tick **Receipt** on each line that must come back with a paper.
10. Look at **Cash Advance** in **Request**. **Yes** means that the person who gets the money owes receipts for it.
    **No** means that the cost is recorded at once. A request made by hand starts on **Yes**. Only whoever checks can
    change it, with **Change**, before the approval.
11. Press **Save**.

### Submit a Request {#payments-request-submit needs="MOD-49 edit"}

What it changes: nothing in the books. Its lines are locked, and whoever checks is told. You cannot take it back: ask
the approver to reject it, then press **Reopen and Correct**.

1. Open your draft and press **Submit**.
2. Read the amount, then press **Submit** again.

Two things may stop you:

- **This claims more than the budget has left**. You can write why and press **Submit Anyway**, but it cannot be approved
  like that: ask for the costing to be unlocked and corrected.
- **Its Supplier Already Invoiced This**. The supplier's invoice is in Payables and has its own request. Press **Open the
  Invoice**, and take the line off yours.

### Check a Request {#payments-request-validate needs="MOD-49 validate"}

What it changes: nothing in the books. It goes to the approver, who is told.

1. Open it from the alert or from [Approvals](/control/approvals). In [Payment Requests](/payments/requests) it is under
   **To Validate**.
2. Read the lines, the beneficiary, the method, and **Cash Advance**.
3. Press **Validate**. To refuse it, press **Reject** and say why.

### Approve or Reject a Request {#payments-request-approve needs="MOD-49 approve"}

What it changes: the request gets its number and your signature, and its amount is set aside on the file's budget.
Nothing is in the books yet, and no money leaves. Whoever asked is told, by an alert and an email. The beneficiary is not.
It can still be rejected as long as nothing was paid.

1. Open it from [Approvals](/control/approvals), or from [Payment Requests](/payments/requests), **To Approve**.
2. Read **Budgetary Control**. A line marked **Over budget** blocks the approval.
3. Press **Approve**, and confirm that it is you with your password or your fingerprint. To refuse it, press **Reject** and
   say why: whoever asked reads it.

It now reads **To disburse**. Whoever pays finds it under **To Disburse**. They get an alert in the app.

A rejected request is not lost. Whoever wrote it opens it, presses **Reopen and Correct**, and submits it again.

### Pay a Request {#payments-request-pay needs="MOD-49 disburse"}

> **Important:** What it changes: the books, at once. The money leaves the account you choose. For a cash advance, the
> person who gets it now owes you its receipts. Otherwise the cost, or the supplier's debt, is recorded. The supplier is
> not told. There is no button to undo it: check the account, the amount and the date before you press
> ([Correct a Mistake](#payments-mistakes)).

Praxis does not send the money. Make the transfer at your bank, or hand over the cash, and record it here.

1. Open the request. In [Payment Requests](/payments/requests), it is under **To Disburse**.
2. Press **Disburse**.
3. Choose **Pay From**. Each account shows what it holds.
4. Check the **Date**: the day the money really leaves.
5. Check the **Amount**. To pay a part, type less: the request then reads **Part paid**, and the next time the button reads
   **Pay Instalment**.
6. Read **Balance after payment**, then press **Disburse**.

Under **Disbursement**, the payment has its own **Receipt** to print and have signed. If the person who got the money uses
Praxis, they press **Acknowledge Receipt** on it. Only they can.

What comes next:

| The request | What comes next |
|---|---|
| A cash advance | The receipts ([After the Payment](#payments-request-after)). It is also in [Cash Advances](/payments/advances), with its own number |
| A supplier's invoice | Nothing. The invoice reads **Paid** |
| A payroll | The payslips are emailed to the employees when it is paid in full |
| Another direct payment | Attach its receipt, then close it with **Justify**, or on the file's reconciliation |

> **Tip:** If the rest of a request will never be paid, press the three dots, then **Settle at What Was Paid**, and say why.
> The rest goes back to the budget. It cannot be undone: you would make a new request.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This file has no costing yet | There is no budget to draw on | Make the costing and have it approved |
| This file's budget is not approved | No money can be asked for until it is | Have the costing approved, then submit |
| *n* line(s) are not drawn from the costing. | You added a line the budget does not have | Remove it, or ask for the costing to be unlocked and the line added |
| This request is over budget | It cannot be approved as it is | Have the costing unlocked and corrected, or reject the request |
| You asked for this money, so someone else approves it. | Nobody approves their own request | Leave it to the approver |
| You approved it, so someone else pays it. | Nobody pays what they approved | Ask a colleague who pays |
| You need the Signing Authority to approve it. An administrator gives it on your page in Users, under Signing Authorities. | You have the right, not the second key | Ask an administrator |
| *Account* holds *amount*. It cannot pay *amount*. Pick another account, or move money into this one first. | There is not enough on it | Choose another account, or make a [transfer](/treasury/transfers) |
| The month of *date* is closed in the books. The next open month starts on *date*. | You cannot record in that month | Choose an open date |
| Pick how the money is to be disbursed (cash, bank, cheque or MoMo) before submitting | The method is missing | Press **Choose** beside **Method** |
| This payment request cannot take that step from where it stands now. Open it again to see its status. | A colleague acted before you | Load the page again |

## After the Payment {#payments-request-after screen=/payments/requests}

Money given as a cash advance stays open until somebody shows what it was spent on. There are two ways, and the page offers
the right one.

| The request is for… | Where it is justified |
|---|---|
| An operations file | On the file's [Budget Reconciliation](/costing/reconciliation), opened with **Reconcile the File**. Each line gets what was really spent and its receipt, Operations submits it, and Finance settles it. That closes the request and the advance |
| Overhead | On the request itself, with **Justify**, or by the person in [My Requests](#ws-my-requests-justify). Finance then checks it |

### Record What Was Spent on Overhead {#payments-justify needs="MOD-49 edit"}

> **Important:** What it changes: the cost goes in the books and the advance is cleared. It cannot be undone. Nobody is told.

1. If some of the cash was not spent, record it first: open the advance and press **Return Unspent Cash**
   ([Record Cash Brought Back](#payments-advance-return)). Praxis refuses to justify while a part of the advance is not
   explained.
2. Open the request in [Payment Requests](/payments/requests) and press **Justify**.
3. Type what was **Spent** on each line, and check the **Date**.
4. Press **Justify**. The request reads **Justified**.

> **Important:** Never leave every line at zero. The request would be closed for good, while the whole advance stays open. If
> nothing was spent, have the cash brought back.

### Check What Somebody Says They Spent {#payments-justify-check needs="MOD-49 validate"}

When the person justifies it themselves in [My Requests](#ws-my-requests-justify), nothing is in the books until Finance
agrees. No alert is sent: look under To Check. You cannot check your own.

1. Open [Payment Requests](/payments/requests?stage=to-check), **To Check**, and press the request.
2. Under **Justification to check**, open each receipt and compare it with the amount of its line.
3. Press **Confirm Justification**, check the **Posting Date**, then press **Confirm and Post**. This puts the cost in the
   books and cannot be undone.
4. If something is wrong, press **Send Back** and say why. Tell the person yourself: they get no alert.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| *Amount* of this advance is still open. Record the unspent cash returned (or a write-off) before justifying the request | The receipts do not explain all the money | Record the cash brought back, then justify |
| The holder also returned cash on this advance. Confirm it on the advance first. | They say they gave money back | Open the advance, and press **Confirm** under **Declarations** |
| Someone other than the person who asked for or spent this money checks its justification. | It is your own request | Ask a colleague |
| This request draws on a régie advance for an operations file; the reconciliation settles it. | It is for a file | Use **Reconcile the File** |
| Supporting document needed: *item* | A line was ticked **Receipt** and its paper has not come | Attach it. Nothing is blocked meanwhile |

## Cash Advances {#payments-advances screen=/payments/advances}

A cash advance is money an employee holds and has not yet explained. It is made by paying a payment request whose
**Cash Advance** is **Yes**. You never make one here.

| Part | What it shows |
|---|---|
| **Held by Staff** | Still open |
| **Overdue** | Past their day |
| **Due This Week** | To be explained within seven days |
| **To Check** | The holder says what was spent or gave cash back, and Finance has not checked it |
| **My Advances** | Your own |
| **Held By** | Who has the money |
| **Open** | What is still not explained |

| Status | What it means |
|---|---|
| **Issued** | The money was given, and nothing is explained |
| **Partly Justified** | A part is explained |
| **Justified** | All of it is explained. It is finished |
| **Aged Unjustified** | It is late. In the books, the employee now owes the money |
| **Queried** | Finance asked for an explanation |

A person has seven days from the payment, unless your company chose another number. On the page of an advance, **Balance**
adds up: **Open** is what was **Issued**, less what is **Justified** and what is **Returned**.

### Record a Receipt {#payments-advance-justify needs="MOD-49 edit"}

Use it for a part of an advance on a file, before the file's reconciliation. If the advance is for a file and you can open
its reconciliation, **Reconcile the File** is the main button, and does it for every line at once.

> **Important:** What it changes: the amount goes in the books as spent for the client's file, and the advance goes down. There is no
> button to undo it. Nobody is told.

1. Open the advance in [Payments · Cash Advances](/payments/advances).
2. If it reads **Aged**, press **Un-age** first ([A Late Advance](#payments-advance-late)).
3. Press **Justify**. It may be behind the three dots.
4. Type the **Amount** of the receipt and choose the **Operations File**.
5. Check the **Date**, and add the receipt in **Proof Document**.
6. Press **Record retirement**. It is listed in the **Retirement Ledger**, and **Open** goes down.

An advance for overhead has no file: justify it from its payment request
([Record What Was Spent on Overhead](#payments-justify)).

### Record Cash Brought Back {#payments-advance-return needs="MOD-49 edit"}

> **Important:** What it changes: the money goes back into the cash box in the books, and the advance goes down. There is no button to undo
> it. Count the money first.

1. Open the advance. If it reads **Aged**, press **Un-age** first.
2. Press the three dots, then **Return Unspent Cash**.
3. Choose the **Cash Box**, type the **Amount**, and check the **Date**.
4. Press **Return cash**.

When **Open** is zero, the advance reads **Justified**. You have finished.

*Example.* An advance of `200 000`: a receipt of `150 000`, then `50 000` brought back. **Issued** `200 000`, **Justified**
`150 000`, **Returned** `50 000`, **Open** `0`.

### Check What the Holder Declares {#payments-advance-check needs="MOD-49 edit"}

The person can declare a receipt or cash brought back in [My Requests](#ws-my-requests-advances). Nothing is in the books until you
confirm. You cannot confirm your own.

1. Open [Cash Advances](/payments/advances?stage=to-check), **To Check**, and press the advance.
2. Under **Declarations**, press **Open Receipt** and compare it. For cash, count the money.
3. Press **Confirm**, then **Confirm and Post**. Or press **Send Back**, say why, and tell the person yourself.

### A Late Advance {#payments-advance-late}

Every morning, Praxis looks for advances past their day. It moves each one, in the books, from "advances" to "owed by the
employee", and marks it **Aged**. Nobody gets an alert, the employee included. Nothing is taken from their pay by itself. This happens in
LIVE only.

1. Each week, open [Cash Advances](/payments/advances?stage=overdue), **Overdue**, and ask each person for their receipts or the
   money.
2. {needs="MOD-49 approve"} When they bring them, open the advance and press **Un-age** first. Check the **Date**, write
   the **Reason**, and press **Un-age**. This moves it back to "advances" in the books.
3. {needs="MOD-49 edit"} Then record the receipts or the cash, as for any advance.
4. {needs="MOD-49 edit"} If something is not clear, press **Query** and write what you ask. It changes nothing in the books.
   The person is not told: speak to them.
5. {needs="MOD-49 approve"} If the money is lost, press **Query**, then **Write Off**, check the **Amount** and the **Date**,
   and press **Write off**. It is recorded as a loss of the company and cannot be undone. Agree it with your
   management first.

> **Important:** On an advance marked **Aged**, always press **Un-age** before anything else. If you justify it, return its
> cash or write it off while it is aged, your books still say that the employee owes the money, and **Un-age** is no longer
> offered.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Attach the receipt first. What was spent from a cash advance needs a document. | No receipt was added | Add it, or press **Query** if there is none |
| Cannot retire *amount* against an open balance of *amount* | You typed more than what is open | Lower the amount |
| A receipt must be tagged to an operations file | The file is missing | Choose it, or justify from the payment request for overhead |
| Only an aged advance can be un-aged | It is not late | Nothing |
| An advance must be queried before it can be written off (KB §6.8 step 5) | A loss is recorded only after you asked for an explanation | Press **Query** first |
| This advance is fully justified and closed | Nothing is left on it | Nothing |

## Payables {#payments-payables screen=/payments/payables}

Payables holds the invoices your suppliers send you, from the day they arrive to the day they are paid.

| Part | What it shows |
|---|---|
| **All Invoices**, **Drafts**, **To Approve**, **Not Paid**, **Paid** | How many are at each stage |
| **Still to Pay** | What you owe your suppliers, on the invoices in the books |
| **Number** | Your number, and the supplier's own under it |
| **Due** | The day it should be paid |
| **New Invoice** | Enters one |

On an invoice's page, the bar gives its steps: **Enter**, **Approve**, **Pay**, **Paid**. The cards open its supplier, its
purchase order, its operations file, its **Payment Request** and its **Ledger Entry**.

### Enter a Supplier's Invoice {#payments-bill-new needs="MOD-61 create"}

What it changes: nothing in the books, and nobody is told. A draft can be corrected, **but not deleted**.

1. Look at the paper: who it is from, its number, its date, and the order it answers.
2. Compare it with what was ordered and what was received. Praxis does not stop an invoice for goods that did not arrive:
   see [Goods Received](/procurement/goods-received).
3. Open [Payments · Payables](/payments/payables) and press **New Invoice**.
4. Choose the **Purchase Order**. It fills in the supplier, the file and the lines. Only approved orders are offered. If
   there is none, say **Why There Is No Order** and give the day it is **Due On**.
5. Type the **Supplier's Invoice Number** exactly as printed, and the **Invoice Date**.
6. Check each line: **What Is Billed**, **Before VAT**, **Supplier VAT** and its **Budget Line**. For a file, a
   cost nobody planned is **Not in the Budget**.
7. Check **Tax Withheld**. **To Pay the Supplier** is the total with VAT, less that tax.
8. Read the sentence that compares it with the order. *More than the order* is a warning: it does not stop you, so ask
   before you go on.
9. Press **Create Draft**.

### Submit, Approve and Post It {#payments-bill-post needs="MOD-61 edit or MOD-61 approve"}

1. {needs="MOD-61 edit"} Open the draft and press **Submit for Approval**. The approver is told. While it waits, nobody can change
   it.
2. {needs="MOD-61 approve"} The approver opens it from [Approvals](/control/approvals) or from **To Approve**, compares it with
   the supplier's paper, and checks the **Entry Date**.
3. {needs="MOD-61 approve"} They approve it with **Approve and Post**, or refuse it with **Reject the Invoice** and a reason.

> **Important:** What approving changes: the invoice goes in the books at once, with its number. You owe the supplier that money, and
> the cost is on the file. A moment later, its payment request is made and sent for approval by itself. The supplier is
> not told. To undo it, see [Reverse a Supplier's Invoice](#payments-bill-reverse).

If nobody is asked to approve suppliers' invoices in your company, whoever may approve sees **Post** instead.

Refused, it is a draft again and says *Sent back*, with the reason. Whoever sent it is told: correct it and submit it again.

### Have It Paid {#payments-bill-pay}

The supplier's invoice is paid by its payment request, never from its own page.

1. Open the invoice. The card **Payment Request** opens its request.
2. {needs="MOD-61 edit"} If there is no such card, or if the request was rejected, press **Request Payment**, then confirm.
3. The request is checked, approved and paid like any other ([Pay a Request](#payments-request-pay)).

When all of it is paid, the invoice reads **Paid** by itself. **Paid** and **Still to Pay** follow each instalment.

### When You Enter One Twice {#payments-bill-twice}

Praxis compares the supplier, the number and the year.

| What you read | What to do |
|---|---|
| Invoice *number* from this supplier is already in the books, as *number*. If that one is wrong, reverse it first. | Stop. It was entered before. Open that one |
| It is already entered and is not posted yet | Correct that draft instead, or check the number you typed |
| *Is … another invoice than …?* The two numbers differ by a dash, a space or a year | Compare the two papers. Press **Go Back** if it is the same. Press **Yes, It Is Another One** only if you hold two papers |
| **A Payment Request Already Covers This** | The cost was already asked for. Press **Attach It to That Request**: the invoice becomes its proof |

### Reverse a Supplier's Invoice {#payments-bill-reverse needs="MOD-61 approve"}

Use it when an invoice in the books is wrong, or was entered twice.

> **Important:** What it changes: the entry is written again the other way round, its cost leaves the file, and its payment request is
> withdrawn if it was not paid. You owe nothing on it any more. It cannot be undone: enter the right invoice again. The
> supplier is not told.

> **Important:** If the invoice was already **paid**, its payments are undone in the books too, although your bank did pay.
> Reverse a paid invoice only if the money did not leave, or came back.

1. Open the invoice, press the three dots, then **Reverse the Invoice**.
2. Write the **Reason**, check the **Entry Date**, and press **Reverse Invoice**.
3. Enter the right one again, if there is one. The same supplier's number is accepted once the first is reversed.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Choose the purchase order of this bill, or say why it has none. | One of the two is needed | Choose the order, or the reason |
| *Supplier* is not active, verified and AVL-approved. Complete supplier verification before using it for procurement. | The supplier was not accepted yet | Have them verified ([Suppliers](#mdp-suppliers)) |
| *Order* is not approved, so no bill can be entered on it yet. | The order waits for its approver | Have it approved |
| *Order* is in *currency*. Enter this bill in the same currency. | The currencies differ | Use the order's currency |
| The VAT of the lines comes to *amount*, and the bill's VAT is given as *amount*. Correct one of them. | The lines and the total do not agree | Correct the one that is wrong |
| Nothing is left to pay the supplier once the tax is withheld. Correct the tax withheld. | The tax is as large as the price | Correct **Tax Withheld** |
| This invoice is waiting for approval, so it cannot be changed. Its approver can send it back. | It is locked | Ask the approver to refuse it |
| This invoice is in the books, so it can no longer be changed. Reverse it, then enter it again. | It was approved | Reverse it |

## Outflows {#payments-outflows screen=/payments/outflows}

Outflows is the report of everything that left your company for good. Nothing is paid here: **Disburse** opens the requests
that wait to be paid.

An outflow is not only a payment:

| It counts | It does not count |
|---|---|
| A payment made directly, on the day it was paid | An advance given to an employee: it is not spent yet |
| What a receipt explains on an advance, on the day of that receipt | Cash an employee brought back |
| An advance written off | A transfer between your own accounts |

So an advance given in March and explained in April is an outflow of **April**.

| Part | What it shows |
|---|---|
| **Out This Month**, **Out This Year** | What left. These two do not follow the dates you choose |
| **Held in Advances** | Given to staff and not explained yet |
| **Overdue Advances** | The late part of it |
| **Waiting to Be Paid** | Approved and not paid yet |
| **From**, **To**, **Family**, **Sub-Family** | Choose what the charts and the list show |
| **By Month**, **By Family** | The charts |
| **Top Payees** | Who received the most |

Press a line to read it: who was paid, **How It Left**, from which account, and its payment request.

### The End of the Month {#payments-outflows-month needs="MOD-77 view"}

1. Before you look, pay or reject what is ready, clear the advances you can, and have the suppliers' invoices approved.
2. Open [Payments · Outflows](/payments/outflows). In **From** and **To**, choose the first and the last day of the month.
3. Read **By Family**. If a cost is in the wrong family, correct it
   ([Move an Outflow to Another Family](#payments-outflows-family)).
4. Go to **Against the Cash-Flow Statement**. It compares this report with the accountants' statement, for each section:
   **Operating** (the daily work), **Investing** (equipment, vehicles, buildings) and **Financing** (loans).

   | Column | What it shows |
   |---|---|
   | **Outflows** | What this page counts |
   | **Statement** | What the statement counts |
   | **Explained** | The difference Praxis can explain, with its reason under it |
   | **Unexplained** | What is left |

5. If **Unexplained** reads **Agrees**, you have finished.
6. If it shows an amount, nothing is broken by you, and no button corrects it here. Write down the section, the dates and the
   amount, and give them to your accountant, who looks at the entries of the month in
   [Journals](/accounting/journals).

These differences are normal:

| Reason | Why it is there |
|---|---|
| **Cash Advances Moved to Staff Receivables** | Late advances, now owed by the employees |
| **Transfers Between Accounts** | Money moved between your own accounts |
| **Paid Outside Payment Requests** | Old or manual entries |
| **Loans the Statement Places Elsewhere** | The two reports put a loan in two different sections |

### Move an Outflow to Another Family {#payments-outflows-family needs="MOD-77 edit"}

What it changes: only the label on this page. The books and the comparison with the statement do not move. Nobody is told.

1. Press the line in the list.
2. Choose the **Family** and the **Sub-Family**, and write the **Reason**.
3. Press **Reclassify**. To undo it, press **Reset to Source**.

## An Expense from Start to End {#payments-whole-expense screen=/payments/requests}

Who does what, in order, and where the next person finds it.

A file's expense, paid as a cash advance

| | Who | What they do | How the next person knows |
|---|---|---|---|
| 1 | Operations | Has the file's costing approved | The costing reads **Approved** |
| 2 | Operations or Finance | [Makes the request](#payments-request-new) and [submits it](#payments-request-submit) | Whoever checks gets an alert and an email |
| 3 | Whoever checks | [Validates it](#payments-request-validate) | The approver gets an alert and an email |
| 4 | The approver | [Approves it](#payments-request-approve) | Whoever pays gets an alert, and finds it under **To Disburse** |
| 5 | Whoever pays | [Pays it](#payments-request-pay) | Tell the person: they may get no alert |
| 6 | The person | Spends the money, keeps every receipt, and brings the rest back | They hand them to Operations or Finance |
| 7 | Operations | Opens **Reconcile the File**, records what each line cost with its receipt, and submits it to Finance | Finance sees it on [Budget Reconciliation](/costing/reconciliation) |
| 8 | Finance | Settles it there | The request and the advance read **Justified** |

A supplier who gives you credit

| | Who | What they do | How the next person knows |
|---|---|---|---|
| 1 | Procurement | [Enters the invoice](#payments-bill-new) on its order, and submits it | The approver gets an alert and an email |
| 2 | The approver | [Approves it](#payments-bill-post): it is in the books | Its payment request is made and sent by itself |
| 3 | Whoever checks, then the approver | Validate and approve the request | Alerts, as for any request |
| 4 | Whoever pays | [Pays it](#payments-request-pay) near the day it is due | The invoice reads **Paid** |

## Correct a Mistake {#payments-mistakes screen=/payments/requests}

| The mistake | What to do |
|---|---|
| A draft request is wrong | Open it, correct it, and press **Save**. It cannot be deleted |
| A submitted request is wrong | Ask the approver to press **Reject**. Then press **Reopen and Correct** |
| An approved request is wrong, and nothing was paid | The same |
| A request was paid in part, and the rest is not needed | **Settle at What Was Paid** |
| You paid from the wrong account, or the wrong amount | No button corrects it. Tell your accountant at once: they can undo the entry in the books, but the request still reads as paid. In a new company, only the CEO can undo an entry |
| A receipt was recorded for the wrong amount on an advance | No button corrects it. Tell your accountant |
| A draft supplier's invoice is wrong | Correct it. It cannot be deleted |
| A supplier's invoice in the books is wrong, or entered twice | [Reverse it](#payments-bill-reverse) |
| A supplier sends you a credit note | There is no screen for it here. Speak to your accountant |
