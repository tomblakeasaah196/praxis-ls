---
title: Billing
area: billing
summary: Asking clients for money and recording what they pay. Deposits and pro formas, invoices with their supporting bills, sending them, payments received, reminders to clients who pay late, credit notes and refunds.
covers: client/src/features/finance/billing-hub.tsx, client/src/features/finance/invoices.tsx, client/src/features/finance/invoice-360.tsx, client/src/features/finance/invoice-actions.tsx, client/src/features/finance/invoice-forms.tsx, client/src/features/finance/invoices-by-file.tsx, client/src/features/finance/supporting-bills.tsx, client/src/features/finance/supporting-charge.tsx, client/src/features/finance/supporting-bill-add.tsx, client/src/features/finance/invoice-package-send.tsx, client/src/features/finance/receivables.tsx, client/src/features/finance/receipt-360.tsx, client/src/features/finance/receipt-actions.tsx, client/src/features/finance/receipt-forms.tsx, client/src/features/finance/payment-reminders.tsx, client/src/features/finance/proformas.tsx, client/src/features/finance/pro-forma-list.tsx, client/src/features/finance/deposit-invoice-list.tsx, client/src/features/finance/deposit-invoice-dialog.tsx, client/src/features/finance/deposit-steps.tsx, client/src/features/finance/record-deposit.tsx, client/src/features/finance/refund-deposit.tsx, client/src/features/finance/credit-notes.tsx, client/src/features/finance/credit-note-360.tsx, client/src/features/finance/credit-note-actions.tsx, client/src/features/finance/credit-note-forms.tsx, src/modules/finance/final_invoice, src/modules/finance/invoice_package, src/modules/finance/credit_note, src/modules/finance/deposit_invoice, src/modules/finance/proforma, src/modules/finance/smart_receivables
---

Billing is where you ask clients for money and record what they pay. It has three pages: **Invoices**,
**Proformas & Deposits** and **Credit Notes**.

If you are new here, read [Where to Begin](#billing-start), then
[A File Billed from Start to End](#billing-whole-file). To find the right paper, read
[Which Paper to Use](#billing-which).

Money that goes out (payment requests, cash advances, suppliers' invoices) is in
[Payments](/payments/requests).

## Who Can Do What {#billing-access}

These are the roles a new company starts with. Your company can change them in
[Control · Roles](/control/roles).

| Role | Opens | Can do |
|---|---|---|
| CEO | Everything in Billing | Everything, and approves the papers |
| Finance, Accountant | Invoices, Ageing, Deposit Invoices, Credit Notes | Prepare invoices, credit notes and reminders, complete the supporting bills, send papers to the client, ask for a deposit, record a deposit or a payment received |
| Management | The same pages, and Pro Formas | Put a payment received in the books, and use it on an invoice. Approve, where your approval chains name them |
| Finance | Pro Formas too | Read them |
| Sales | Pro Formas and Deposit Invoices | Set what a pro forma asks the client to pay, send it, and ask for a deposit |
| Super Admin | Every page of Billing | Nothing here: they read |

Three things surprise people:

- Finance records a payment, and somebody else puts it in the books. **Post Receipt** and **Use on an
  Invoice** need the right to approve on Ageing, which Finance does not have in a new company. If your Finance
  team should do it alone, ask an administrator for that right
  ([Give a Role Access](#ctl-role-access)).
- A deposit is different. Whoever records it puts it in the books at once.
- Nobody approves their own paper, except the CEO, who is asked to confirm.

Who approves is set in [Approval Chains](#ctl-chains). In a new company it is the CEO, in one step. This chapter says
"the approver" for whoever your company chose.

## Where to Begin {#billing-start}

### Before the First Invoice {#billing-start-first}

Check these once. An invoice is refused, or comes out wrong, when one is missing.

| What | Where | Why |
|---|---|---|
| Your company, with its address, its tax number and its logo | [Corporate Entities](#mdp-entities) | They are printed on every paper |
| Your bank, cash and mobile money accounts | [Treasury Accounts](#mdm-treasury) | A payment is recorded on the account that received it |
| Your VAT | [Tax Codes](#mdm-tax) | It is added to your services |
| Your charges, each with its posting rule for a sale | [Posting Rules](#mds-dict-posting) | A charge without one cannot go in the books |
| Your clients, with **Payment Terms (Days)**, their NIU and an email address | [Add a Client](#mdp-client-new) | The days give the invoice its due date. Without them, and without days on the quotation, the invoice has no due date and is never counted as late |
| Who approves | [Approval Chains](#ctl-chains) | Invoices, credit notes and reminders wait for them |
| Your signature | [My Signature](#ws-my-signature) | The approver signs the paper by approving it |

Then, for each operations file, three things must be done before you can bill it:

1. The client accepted the quotation ([Record the Client's Answer](#sales-quotations-answer)).
2. The file's costing is approved: [Costing](/costing/costing).
3. The file's budget reconciliation is settled: [Budget Reconciliation](/costing/reconciliation). Operations
   sends it to Finance, and Finance settles it. It compares what was planned with what was really spent, so
   that the client repays the real cost.

Without the last two, even a draft invoice is refused. A deposit can be asked for before any of this.

### Each Day, Each Week, Each Month {#billing-start-rhythm}

| When | What to do | Where |
|---|---|---|
| Each day | Answer what waits for you | [Approvals](/control/approvals) |
| Each day | Record the payments received, and check those clients say they made | [Ageing](/billing/invoices?view=ageing) |
| Each day | Send the invoices approved since yesterday | [All Invoices](/billing/invoices): open each one that reads **Posted**. Its step bar stands on **Send** |
| Each week | Invoice the files that are ready | [By File](/billing/invoices?view=by-file), with **Show** on **Not Billed Yet** |
| Each week | Write a reminder to each client who is late | [Ageing](/billing/invoices?view=ageing), under **Payment Reminders** |
| Each week | Look at deposits asked and not paid | [Deposit Invoices](/billing/proformas), figure **Waiting for Payment** |
| Each month | Submit or correct every draft left, before the month is closed in the books | [All Invoices](/billing/invoices), **Drafts**, then [Credit Notes](/billing/credit-notes), **Drafts** |
| Each month | Put every recorded payment in the books | [Ageing](/billing/invoices?view=ageing), **To Post** |
| Each month | Use the money clients have left | [Ageing](/billing/invoices?view=ageing), column **Left to Use**, and [By File](/billing/invoices?view=by-file), **Paid Ahead** |

## The Words of Billing {#billing-words}

| Word | What it means |
|---|---|
| Quotation | Your price, offered before the work. The client accepts it or not |
| Pro forma | The accepted quotation, printed so that the client can pay on it. It is not an invoice |
| Deposit, or advance | Money the client pays before the invoice. You owe it to them until an invoice uses it |
| Deposit invoice | The numbered paper that asks for a deposit |
| Invoice | The real bill, for the work of a file. The screens also call it the final invoice |
| Credit note | The paper that cancels an invoice, or a part of it |
| Receipt | The record of a payment a client made |
| Refund | Money you give back to a client |
| Service | Your own work, on which you earn. VAT is added to it |
| Disbursement | What you paid to others for the client, such as customs duties, and the client repays. It is billed at its cost, with no VAT of yours |
| VAT | The tax added to the price of your services, which you collect for the State |
| HT | Before VAT |
| TTC | VAT included: what the client pays |
| NIU | The taxpayer number of a company |
| Posted, or in the books | Written in the accounts. It can no longer be changed, only corrected by another paper |
| Settled | Nothing is left to pay |
| Supporting bill | The supplier's bill or receipt that proves a disbursement |
| Package | One PDF: the invoice, the list of its charges, then its supporting bills |
| Ageing | The list of what clients owe, sorted by how late it is |
| Reminder | The letter that asks a late client to pay |
| Ledger entry | What is written in the accounts for one paper |

## Which Paper to Use {#billing-which}

| You want to… | Use | In the books? |
|---|---|---|
| Show the client the price they accepted, and how much to pay now | A pro forma ([Pro Formas](#billing-pro-formas)) | No |
| Ask for a sum before the work is billed, with a number the client can pay on | A deposit invoice ([Ask for a Deposit](#billing-deposit-ask)) | No, not until the money comes |
| Bill the work of a file | An invoice ([Make a Draft Invoice](#billing-invoice-new)) | Yes, when it is approved. It takes off the deposits already paid on the file |
| Record money received before the invoice | A deposit ([Record a Deposit Received](#billing-deposit-record)) | Yes, at once |
| Record money received on an invoice | A receipt ([Record a Payment](#billing-receipt-new)) | Yes, once somebody presses **Post Receipt** |
| Lower or cancel an invoice that is in the books | A credit note ([Credit an Invoice](#billing-credit-new)) | Yes, when it is approved |
| Give money back to a client | A refund ([Give Money Back](#billing-refund)) | Yes, when it is paid |

Credit note or refund? A credit note lowers what the client owes: no money moves. A refund gives money back,
and is only for a client who has paid more than they owe. When an invoice was wrong and already paid, you need
both: the credit note first, then the refund.

Deposit or receipt? If the file has no invoice yet, record a deposit. If its invoice is already sent, record a
receipt.

## Invoices {#billing-invoices screen=/billing/invoices}

Invoices lists everything you billed. It has three views, at the top: **All Invoices**, **By File**
([Invoices by File](#billing-by-file)) and **Ageing** ([Who Owes You, and How Late](#billing-ageing)).

| Part | What it shows |
|---|---|
| **All Invoices**, **Drafts**, **To Approve**, **Not Paid**, **Paid** | How many are at each stage. Press one to see only those |
| **Billed (TTC)** | The total of the invoices in the books, VAT included |
| The search box | Finds an invoice by its number, its client or its file |
| **Number** | Its number. It reads *Draft* until it is approved |
| **Total TTC** | What the client has to pay, VAT included. A draft shows its lines before VAT |
| **Still to Pay** | What is left after deposits, payments and credit notes |
| **Due** | The day it should be paid. **Overdue** is added once that day has passed |
| **New Invoice** | Starts a draft |

Press a line to open the invoice.

### Read an Invoice's Page {#billing-invoice-page}

The bar at the top gives the five steps, and the sentence under it says what comes next.

| Step | What happens |
|---|---|
| **Prepare** | It is a draft. Complete it and its supporting bills |
| **Approve** | It waits for its approver, and nobody can change it |
| **Send** | It is in the books with its number. Send it to the client |
| **Collect** | The client has it. Wait for the money |
| **Paid** | Nothing is left to pay |

| Part | What it shows |
|---|---|
| **Invoice** and **Supporting Bills** | The two tabs: the bill itself, and what proves it |
| **Total TTC**, **Paid**, **Credited**, **Still to Pay** | Where its money stands |
| **What Is Billed** | Its lines and totals. On a draft, **Advance to Deduct** is the deposit that will come off |
| **Invoice Details** | Your company, its dates, and **Why It Differs from the Quotation** when somebody gave a reason |
| **Payments** | Each deposit and receipt used on it. Press one to open it |
| The cards | Open its client, its operations file, its quotation, its credit notes and its **Ledger Entry** |

One main button is always the next step for you. **View** shows the paper. **Print** and **History** are behind
the three dots ([The Buttons of a Record](#gs-worksheet)).

### Make a Draft Invoice {#billing-invoice-new needs="MOD-51 create"}

What it changes: nothing in the books. The client is not told. You can correct a draft as often as you like,
but you cannot delete it: a draft left behind counts as already billed when you make the next invoice of the
file. Correct it and use it.

1. Open [Billing · Invoices](/billing/invoices) and press **New Invoice**.
2. Choose the client, then the operations file. **Entity** is your company that bills, filled in from the file.
3. Read the lines. They come from the quotation the client accepted. What was billed before is left out, and a
   sentence says how many lines. If the client accepted no quotation, press **Add Line** and pick each charge.
4. Check each line: the quantity, the price, and **VAT**. If you choose **No VAT** for a service, write why.
5. On a **Disbursement**, compare *Quoted* with *Real cost on the file*. Press **Bill the Real Cost** to bill what
   was really spent: it needs no reason.
6. Add the supplier's bill of a disbursement with **Add a Bill**, now or later.
7. Read **Totals**, then press **Create Draft**.

The draft's page opens. Next, complete its supporting bills ([Supporting Bills](#billing-bills)), then
[submit it](#billing-invoice-submit).

When the invoice differs from the quotation. Billing less than was quoted is free: a file can have several
invoices. Billing more, or a second time, needs a reason of at least 10 characters in **Reason for the
Difference**. Another price, or a charge the client did not accept, can only be saved with a reason by somebody who
approves invoices.

> **Tip:** **This file cannot be invoiced yet** comes with a button that opens what is missing: its costing, or
> its reconciliation. The invoice is refused until the reconciliation is settled.

### Correct a Draft {#billing-invoice-edit needs="MOD-51 edit"}

1. Open the invoice. It must read **Draft**.
2. Press the pencil, **Edit**.
3. Change the client, the file or the lines, then press **Save Changes**.

Once submitted, it is locked, and you cannot take it back yourself: ask the approver to reject it. It returns to
you as a draft with their reason. Once it is in the books, only a credit note corrects it.

### Submit an Invoice for Approval {#billing-invoice-submit needs="MOD-51 edit"}

What it changes: nothing in the books yet. The approver is told. The client is not. You cannot take it back.

1. Open the draft and press **Submit for Approval**.
2. Check the **Invoice Date**. It dates the invoice, its entry in the books and its due date, whenever it is
   approved.
3. Read **Before posting**: the total, the advance taken off, and **Still to Pay**.
4. Correct what is marked. **This invoice is not ready to submit** has **Edit Draft**. **Its supporting bills are
   not complete** has **Open Supporting Bills**.
5. Press **Submit for Approval**.

The invoice now reads that it waits, and for whom. The approver finds it in
[Approvals](/control/approvals), with an alert and an email. You get an alert with their answer.

If nobody is asked to approve invoices in your company, the button reads **Submit Invoice**, and pressing it puts
the invoice in the books at once.

### Approve or Reject an Invoice {#billing-invoice-approve needs="MOD-51 approve"}

> **Important:** What approving changes: the invoice gets its number, your signature, and goes in the books at once. The deposits
> paid on its file are taken off. If the client uses your client portal, they are emailed "Your invoice" at that
> moment, before anybody sends the supporting bills. It cannot be undone: after that, only a credit note corrects it.

1. Open it from the alert, from [Approvals](/control/approvals), or from
   [Invoices](/billing/invoices), **To Approve**.
2. Read the invoice, then its **Supporting Bills** tab.
3. Press **Approve**, and confirm that it is you with your password or your fingerprint. To refuse it, press
   **Reject**, write the **Reason for Rejection**, and press **Reject Request**.

Approved, it reads **Posted**, and whoever prepared it sends it to the client
([Send the Invoice to the Client](#billing-send)). Rejected, it is a draft again: its author is told, reads your
reason on its page, corrects it and submits it again.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This file cannot be invoiced yet | Its costing is not approved, or its reconciliation is not settled | Press the button under the message, and have that step finished |
| This file's reconciliation is not settled yet. Operations sends it to Finance, and Finance settles it. Then the invoice can be made. | The real costs of the file are not agreed | Open [Budget Reconciliation](/costing/reconciliation) for the file |
| Correct it, or ask someone who approves invoices to save it with a reason. | A price or a line is not what the client accepted | Put the accepted price back, or ask that person |
| Say why the invoice differs from the quotation, in at least 10 characters. Whoever approves it reads the reason. | **Reason for the Difference** is too short | Write a full sentence |
| No NIU on Record | The client has no taxpayer number | Add it there if the window lets you, or submit without it |
| NIU Waiting for Approval | The number is typed, and its approval is not given | You can submit: the invoice prints it once it is approved |
| Choose Another Date | The month of that date is closed in the books | Press the button that offers the next open day, or type an open date |
| Line *name* has no Sale rule, so it cannot be posted on this document. Add a Sale rule to it in the Financial Dictionary. | Praxis does not know which account this charge goes to | Ask your accountant to set it ([Posting Rules](#mds-dict-posting)) |
| Its approval was refused. | The approver sent it back, for the reason given | Correct it, then submit it again |

#### Related

- [Supporting Bills](#billing-bills)
- [Credit an Invoice](#billing-credit-new)
- [Approvals](#ctl-approvals)

## Supporting Bills {#billing-bills screen=/billing/invoices}

A client who repays a disbursement wants to see the supplier's bill. The **Supporting Bills** tab of an invoice puts
each bill beside its charge, and builds the package the client receives. An invoice whose disbursements have neither
a bill nor an explanation cannot be submitted.

Open an invoice from [Billing · Invoices](/billing/invoices), then press **Supporting Bills**.

| Part | What it is for |
|---|---|
| **Charges the Client Repays** | The disbursements. The ticked bills of each one must come to the amount on the invoice |
| **Our Own Services** | Your own work. No bill is needed, and nothing is ticked |
| **Other Documents of This File** | Other papers you may add at the end of the package |
| **Charges to Repay**, **Bills**, **Documents in the Package** | The count, in the box at the side |
| **Preview the Package** | Opens the PDF as the client will get it |
| **Sent to the Client** | Each time it was sent, when and to whom, once it has been |

Most bills are there already: they come from the file's reconciliation.

Each charge says how it stands:

| State | What it means | What to do |
|---|---|---|
| **Matches** | Its bills come to the amount invoiced | Nothing |
| **Does Not Match** | The bills come to more or less | Correct the amount, tick another bill, or explain |
| **Amount Missing** | A bill is ticked and its amount is not given | Type **Amount on the Bill** |
| **No Bill** | Nothing proves this charge | Add a bill, or say why there is none |
| **Explained** | Somebody wrote why | Nothing |
| **No Bill Needed** | It is your own service | Nothing |

### Complete the Supporting Bills {#billing-bills-complete needs="MOD-51 edit"}

What it changes: nothing in the books. A bill you upload here also goes on the file's reconciliation, where
Operations sees it.

1. Open the invoice and press **Supporting Bills**.
2. For a charge marked **No Bill**, press **Add a Bill**.
3. Choose **Upload New** and pick the file (a PDF, a photo, Word or Excel, up to 15 MB), or choose **Already in
   This File** and pick one.
4. Type **Amount on the Bill**. Add a **Note for the Client** if the bill has another name than the charge. Press
   **Add Bill**.
5. If there is no bill, press **There Is No Bill for This Charge**, write why in at least 10 characters, and press
   **Save Reason**. If the amounts differ for a good reason, press **Explain the Difference**.
6. Untick a bill to leave it out. **Take Off This Invoice** removes it from the invoice.
7. When the box at the side says **Everything agrees, and every file opens.**, press **Preview the Package** and
   read it as the client will.

> **Important:** The client reads the reasons and the notes you write here. They are printed in the package.

The bills are approved with the invoice: there is nothing else to send.

### Change the Bills After the Approval {#billing-bills-change needs="MOD-51 edit"}

The invoice itself cannot change any more, but its bills can. The new set is approved again before it goes to the
client.

1. Open the invoice, press **Supporting Bills**, and make the change. The page now says **Needs Approval**.
2. Press **Send the Bills for Approval**, then **Send for Approval**. The approver is told.
3. To change something more while they wait, press **Withdraw**, then **Take Back**.
4. Once approved, send the package again.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The supporting bills are not complete. | A charge has no bill, no amount or no reason. The message names it | Open **Supporting Bills** and complete it |
| This PDF is protected by a password. Save it without the password, then upload it again. | The file cannot be joined to the others | Do as it says |
| This file is damaged and cannot be opened. Scan it again, or ask for another copy. | The file is broken | Scan it again |
| That document is an internal paper. It cannot be sent to a client. | It is one of your own working papers | Choose another |
| This invoice is waiting for approval. Its bills can be changed once it comes back. | The approver is reading it | Wait for the answer, or ask them to reject it |
| This document comes from the file's reconciliation. Untick it to leave it out. | It belongs to the file, not to this invoice | Untick it |

## Send the Invoice to the Client {#billing-send screen=/billing/invoices}

Once an invoice is approved, its package goes to the client as one PDF: the invoice, the list of its charges, then
every ticked bill.

> **Important:** What it changes: nothing in the books. The client receives an email at once. An email cannot be called back.
> You can send it again, and you can take the bills off the client portal.

### Send to Client {#billing-send-do needs="MOD-51 edit"}

1. Open the invoice from [Billing · Invoices](/billing/invoices) and press **Send to Client**.
2. Check **To** and **Cc**. The client's own address is filled in.
3. Check **Language of the email and the PDF**, the subject and the **Message**.
4. Press **Send to Client**.
5. Read the answer. **Invoice Sent** means the email left. If the PDF is too heavy for an email, the client gets a
   private link to it, good for 60 days.

The step bar moves to **Collect**. The sending is listed on the **Supporting Bills** tab, under **Sent to the Client**,
with **Download What Was Sent**. To send it once more, press the three dots, then **Send Again**.

In TEST no email leaves: the window says **No Email Was Sent**, and the invoice moves on so that you can practise.

### Take the Bills off the Client Portal {#billing-send-stop needs="MOD-51 edit"}

1. Open the invoice, press **Supporting Bills**, and find **Sent to the Client**.
2. Beside **Shared on the client's portal**, press **Stop Sharing**, then confirm with **Stop Sharing**.

The client no longer sees the bills on their portal. They still see the invoice, they keep the email, and they are
not told. Send again to put the bills back.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The email could not be delivered, so nothing was sent or shared. Send it again. | The mail service refused it | Check the address, then send again |
| You cannot send from this company's mailboxes. Send a new email instead. | You may not write from that mailbox | Choose a new email instead of the conversation |
| The supporting bills changed while the package was being made. Read them again, then send. | A colleague changed a bill at that moment | Read the tab again, then send |
| These supporting bills are not approved yet. Send them for approval first. | They changed after the approval | Press **Send the Bills for Approval** |
| A Word or Excel file is still being converted. Try again in a minute. | It is being turned into a PDF | Wait a minute |
| They are not on the portal yet. | The email left, the portal did not get the bills | Press **Send Again** |

## Invoices by File {#billing-by-file screen=/billing/invoices?view=by-file}

By File answers one question for each operations file: what was accepted, what was billed, what came in, and what is
left. Use it to find the files you forgot to bill. Nothing is changed here.

| Column | What it shows |
|---|---|
| **Accepted Quotation** | The price the client accepted |
| **Billed** | The invoices in the books, less the credit notes. *Not billed yet* when there is none |
| **Received** | Deposits and payments |
| **Left to Pay** | What the client still owes on the file |
| **Paid Ahead** | What they paid beyond what was billed: a deposit that waits for its invoice, or too much money |

1. Open [Billing · By File](/billing/invoices?view=by-file).
2. Under **Show**, choose **Something Left to Pay**, **Not Billed Yet** or **Paid Ahead**.
3. Press a line to read the file's figures, then open the paper you need.

**Received** counts only money that is in the books. A receipt that still reads **Draft** is not in it.

## Who Owes You, and How Late {#billing-ageing screen=/billing/invoices?view=ageing}

Ageing shows what clients still owe and how late it is. Open [Billing · Ageing](/billing/invoices?view=ageing).

| Part | What it shows |
|---|---|
| **Not Due Yet** | Owed, and the day to pay has not passed. An invoice with no due date is counted here |
| **1 to 30 Days Late** to **Over 90 Days Late** | Owed and late, by how many days |
| Payments clients say they made | Proofs sent from the client portal. It is there only when one waits |
| **Payment Reminders** | The clients who are late ([Payment Reminders](#billing-reminders)) |
| **Payments Received** | Every receipt ([Payments Received](#billing-receipts)) |

Each figure counts what is **left** to pay. An invoice of `1 250 000 XAF` of which half is paid counts for
`625 000 XAF`.

### Answer a Payment a Client Says They Made {#billing-proof needs="MOD-52 create"}

A client can send a proof of payment, such as a bank slip, from their portal. Everybody who records payments gets a
task, *Confirm the payment from …*.

> **Important:** What confirming changes: the client is emailed at once that their payment is confirmed. It cannot be undone. But
> nothing is in your books yet: a draft receipt is made, and somebody still has to post it. So check your bank account
> first.

1. Open [Billing · Ageing](/billing/invoices?view=ageing). The proofs are at the top.
2. Press **Open receipt** and read the proof. Check that the money is on your account.
3. Then choose:

   | The client… | Press | What follows |
   |---|---|---|
   | Paid invoices they named | **Confirm**. In **Received Into**, choose the account, then press **Confirm payment** | A draft receipt is made. Somebody presses **Post Receipt** on it ([Put a Payment in the Books](#billing-receipt-post)) |
   | Paid a deposit, with no invoice | **Record as a Deposit** | The deposit is recorded, in the books at once, and the proof is confirmed with it |
   | Did not pay, or the slip is wrong | **Reject**, and say why (it needs the right to edit) | The client is emailed your reason, and can send another proof |

> **Important:** If the client named no invoice, do not press **Confirm**: it makes no receipt. Press **Record as a
> Deposit**.

## Payment Reminders {#billing-reminders screen=/billing/invoices?view=ageing}

A reminder is a letter that lists every late invoice of one client and asks for payment. Praxis never writes or sends
one by itself: you write it, the approver signs it, then somebody sends it.

Clients with a late invoice are listed under **Payment Reminders** in [Billing · Ageing](/billing/invoices?view=ageing),
with how many days late they are and the date of the last reminder.

### Write and Send a Reminder {#billing-reminder-write needs="MOD-52 create"}

What it changes: nothing in the books. The client reads nothing until the last step.

1. Before you write, check under **Payments Received** that their money has not already come in.
2. Beside the client, press **Write Reminder**.
3. Read the late invoices. Leave **Your Message (Optional)** empty for the usual polite words, or write your own: it
   replaces them.
4. Press **Create Letter**. The approver is told, and finds it in [Approvals](/control/approvals).
5. {needs="MOD-52 edit"} When it is approved, open it with **Open Reminder**, press **Send**, check the address and
   press send in the message window. The client gets it by email.

The letter gets its number and its signature when it is approved. Until then it cannot be sent.

If it was wrong. A refused reminder stays refused: write a new one. If the client paid something in the meantime,
the approver is told that it is out of date: they reject it, and you write a new one. A letter already sent cannot be
called back.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This client has no late invoice, so there is nothing to remind them of. | Everything was paid, or is not due yet | Nothing |
| A letter like this one is already waiting for approval. | You wrote one that nobody has approved yet | Press **Open Reminder** and see who it waits for |
| Something was paid or credited on these invoices since this reminder was written. Reject it and write a new one. | Its amounts are no longer right | Do as it says |
| This reminder has no effect until it is approved. It cannot be sent yet. | It waits for its approver | Wait for the answer |

## Payments Received {#billing-receipts screen=/billing/invoices?view=ageing}

A receipt records one payment from a client: a transfer, cash, mobile money or a cheque. The receipts are at the
bottom of [Billing · Ageing](/billing/invoices?view=ageing), under **Payments Received**.

| Status | What it means |
|---|---|
| **Draft**, counted in **To Post** | It is written down and is not in the books. The invoice still asks for the money |
| **Posted** | It is in the books, and it has paid invoices |
| **Reversed** | Its money never came, or it was a mistake. The invoices ask for it again |

**Left to Use** is the part of a payment that has paid no invoice yet.

### Record a Payment {#billing-receipt-new needs="MOD-52 create"}

Use it for money paid on an invoice: all of it, or a part. For money paid before the invoice, see
[Record a Deposit Received](#billing-deposit-record).

> **Important:** What it changes: nothing in the books yet. The client is not told. Check the amount, the client and the date
> before you press Create Receipt: a receipt cannot be corrected or deleted afterwards.

1. Open [Billing · Ageing](/billing/invoices?view=ageing) and press **New Receipt**.
2. Choose the **Client**. The amount they still owe is proposed.
3. Choose the **Method**: **Bank Transfer**, **Cash**, **Mobile Money** or **Cheque**.
4. Choose the **Receiving Account**: the bank account, cash box or mobile money account the money is on.
5. In **Amount**, type what was **really received**. For half of an invoice of `1 250 000 XAF`, type `625 000`.
6. Check **Received On**.
7. Add the **Bank Slip** if you have it, then press **Create Receipt**.

The receipt opens as a draft. Nothing is paid yet: the next step is **Post Receipt**. Nobody is told by an alert. If
you do not see that button, tell a colleague who has it (the CEO or Management in a new company), and give them the
client's name: they find the receipt under **To Post**.

If you made a mistake in a draft, leave it as a draft, do not post it, and record the payment again.

### Put a Payment in the Books {#billing-receipt-post needs="MOD-52 approve"}

> **Important:** What it changes: the money enters the account you chose, and the client owes that much less. It pays their
> invoices by itself, the one due first being paid first: you do not choose. The client is not told. To undo it,
> see [Undo a Payment](#billing-receipt-undo).

1. Open the receipt. Under **Payments Received**, **To Post** lists those that wait.
2. Compare it with the bank slip.
3. Press **Post Receipt**.
4. Check the **Entry Date**, type the slip's number in **Source Document Ref**, then press **Post Receipt**.

**Invoices Paid** names each invoice it paid and how much. Then:

- If the client paid everything, the invoice reads **Paid**.
- If they paid a part, the invoice stays in **Not Paid**, and **Still to Pay** is the rest.
- If they paid too much, the rest stays on the receipt, in **Left to Use**, for their next invoice.

### Use What Is Left on an Invoice {#billing-receipt-use needs="MOD-52 approve"}

> **Important:** What it changes: the invoice owes less. No new money is recorded. It cannot be undone alone.

1. Open a receipt with something in **Left to Use**.
2. Press **Use on an Invoice**.
3. Choose the **Invoice**, check **Amount to Use**, and press **Use This Amount**.

**No Unpaid Invoice** means the client owes nothing at present: the money waits for their next invoice.

### The Receipt as a Paper {#billing-receipt-paper needs="MOD-52 edit"}

The receipt you can give the client has its own approval, for the signature only. The money counts already, whatever
the approver answers.

1. Open the receipt. If it offers **Send for Approval**, press it, and **Send for Approval** again.
2. Once it is approved, press **View**, then **Send** on the paper. The client gets it by email.

To add a slip later, press the three dots, then **Attach the Bank Slip**.

### Undo a Payment {#billing-receipt-undo needs="MOD-09 approve or MOD-55 approve"}

Use this when a cheque bounced, or when a payment was posted on the wrong client or for the wrong amount. Undoing it
writes the same entry again the other way round. The invoices it paid ask for their money again.

In a new company, only the CEO can do it.

1. Open the receipt, and note its account and its amount.
2. Open [Treasury · Accounts](/treasury/accounts), press that account, then **Statement**.
3. Find the line, press **Reverse**, and write why.
4. Record the payment again, correctly, if the money did come.

Money put on the wrong invoice cannot be moved on its own: the whole payment has to be undone.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Only a DRAFT receipt can be posted | Somebody posted it already | Nothing |
| This receipt names no client. Record it again and choose who paid. | It was saved with no client | Record a new one |
| The receipt was saved, but its slip did not upload. Attach it again from the receipt. | The payment is recorded, without its slip | Open the receipt, then **Attach the Bank Slip** |
| This Receipt Was Reversed | Its money never arrived | When it does, record a new receipt |
| A payment request asks to give money of this receipt back to the client. Reject that request first, then reverse the receipt. | A refund of this money is being asked for | Have that request rejected in [Payment Requests](/payments/requests) |
| Choose Another Date | The month is closed in the books | Use the open day the button offers |

## Deposits {#billing-deposits screen=/billing/proformas}

A deposit is money the client pays before the invoice. [Billing · Proformas & Deposits](/billing/proformas) opens on
**Deposit Invoices**: every deposit asked for, and what became of it.

| Part | What it shows |
|---|---|
| **All Deposits**, **Unpaid**, **Part paid**, **Paid**, **Cancelled** | How many are in each state. Press one to see only those |
| **Waiting for Payment** | What clients were asked for and have not paid |
| **Left to Deduct** | What they paid and no invoice has used yet |
| **Deducted** | What invoices have already taken off |
| **Ask for a Deposit** | Makes a deposit invoice |
| **Record a Deposit Received** | Records the money |

A deposit is not income. You owe it to the client until the invoice of the file uses it, which happens by itself when
that invoice is approved.

### Ask for a Deposit {#billing-deposit-ask needs="MOD-50 create or MOD-27 create"}

What it changes: nothing in the books. The paper gets its number at once, with no approval, and it cannot be
edited. The client is not told until you send it. If it is wrong, cancel it and make another.

1. Open [Billing · Proformas & Deposits](/billing/proformas) and press **Ask for a Deposit**.
2. Choose the operations file. Its client is filled in.
3. Type the **Amount**. If the pro forma asks for one, it is proposed.
4. Check the **Date**, then read **What This Deposit Covers**: disbursements first, then your services. If the file has
   no accepted quotation, type **Part for Disbursements** yourself, or `0`.
5. Press **Make the Deposit Invoice**. The paper opens.
6. {needs="MOD-50 edit or MOD-27 edit"} Press **Send**, check the address, and send it. The client gets it by email.

It now reads **Unpaid**, and counts in **Waiting for Payment**.

### Record a Deposit Received {#billing-deposit-record needs="MOD-50 create"}

> **Important:** What it changes: it is in the books at once, with no draft and no approval. The money enters the account you
> choose, and you owe it to the client. If the file already has unpaid invoices, it pays them at once. The client is not
> told. To undo it, see [Correct a Deposit](#billing-deposit-correct).

1. Open the deposit invoice and press **Record Money**. Or press **Record a Deposit Received** on the list: if nothing
   was asked for, a deposit invoice is made for it.
2. Check the client, the file and the **Deposit Invoice**.
3. Type the **Amount** really received.
4. Choose the **Treasury Account** it is on.
5. Check the **Entry Date**, and type the number of the bank slip in **Source Document Ref**.
6. Read it once more, then record it.

The deposit invoice reads **Paid**, or **Part paid** if they paid less. Under **Where It Stands**, **Left to Deduct** is
what the next invoice of the file will take off.

If the amount is more than was asked, you are asked first: **Record It All**, or **Change the Amount**.

The receipt of the deposit is a paper of its own. It waits for its approver's signature, but the money counts already.

### Correct a Deposit {#billing-deposit-correct}

| What is wrong | What to do | Who can |
|---|---|---|
| The deposit invoice is wrong, and nothing was paid on it | Open it, press the three dots, then **Cancel the Deposit Invoice**, and write **Why**. It keeps its number, marked **Cancelled**. Tell the client yourself if it was sent | Whoever may edit deposits |
| The money was recorded wrongly, or never came | Open its account in [Treasury · Accounts](/treasury/accounts), then **Statement**. Press **Reverse** on the line, and say why. Then record it again | Whoever approves on treasury accounts: in a new company, the CEO |
| The client wants their deposit back | [Give a Deposit Back](#billing-deposit-refund) | Whoever may edit deposits |

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Money is recorded on this deposit invoice, so it cannot be cancelled. | The client paid something on it | Give the deposit back, or correct the payment |
| This file has a deposit that is not paid yet | A deposit was already asked for on this file | Open it before you ask for another |
| This deposit invoice was cancelled, so it cannot be sent. | It is no longer valid | Make a new one |
| Money of this deposit was given back to the client, so it did arrive and cannot be reversed. | It was refunded | Nothing |
| A payment request asks to give this deposit back to the client. Reject that request first, then reverse the deposit. | A refund is being asked for | Have that request rejected first |

## Pro Formas {#billing-pro-formas screen=/billing/proformas?view=pro-formas}

A pro forma is the quotation a client accepted, printed so that they can pay on it. You do not create it: every
accepted quotation is listed in [Billing · Pro Formas](/billing/proformas?view=pro-formas) by itself, under the
quotation's own number.

It changes nothing in the books, and nobody is told until you send it.

| Column | What it shows |
|---|---|
| **Total** | The price accepted |
| **To Pay Now** | What the pro forma asks the client to pay before the work. *Not chosen yet* when nobody said |
| **Deposit Invoices** | The deposits asked on it, and their state |

**No Deposit Asked**, **Waiting for Payment** and **Deposit Paid** show only those at that stage.

1. Press a line. The pro forma opens as a paper.
2. {needs="MOD-27 edit"} Choose how much the client pays now: a percentage, an amount, the disbursements only, or the
   whole ([Ask the Client to Pay on a Pro Forma](#sales-quotations-pro-forma)). In a new company, Sales does this.
3. {needs="MOD-27 edit"} Press **Send**, check the address, and send it.

If the client needs a numbered paper for the exact sum, make a deposit invoice too
([Ask for a Deposit](#billing-deposit-ask)). A pro forma is enough for a client who only wants to see the accepted
price.

## Credit Notes {#billing-credit-notes screen=/billing/credit-notes}

A credit note cancels an invoice that is in the books, or a part of it. It is the only way to correct one.
[Billing · Credit Notes](/billing/credit-notes) lists them: **All Credit Notes**, **Drafts**, **To Approve** and
**Posted**.

Use it when a price or a quantity was wrong, when something was billed twice, or when the whole invoice should not
exist. If the invoice was too low, do not credit it: make another invoice for the difference.

### Credit an Invoice {#billing-credit-new needs="MOD-51 create"}

> **Important:** What it changes: a draft changes nothing. Once approved, the credit note is in the books: the client owes less, and
> your income and its VAT go down. The client is not emailed: send it yourself. An approved credit note cannot be
> cancelled: bill the client again if it was wrong.

1. Open [Billing · Credit Notes](/billing/credit-notes) and press **New Credit Note**.
2. In **Invoice to Credit**, find the invoice by its number, its client or its file. Read **Left to Credit** and
   **Still to Pay**.
3. The invoice's lines are copied. Keep only what you take back: remove the lines that stay billed, and lower the
   others to the amount you take back. To cancel the whole invoice, leave them all.

   | Example | What to leave |
   |---|---|
   | A service billed `300 000`, and it should be `250 000` | That line alone, with `50 000` |
   | One line billed by mistake | That line alone, as it is |

4. Press **Create Draft**.
5. {needs="MOD-51 edit"} Read it, then press **Submit for Approval**. Check the **Credit Note Date** and **Left to
   credit on** the invoice, then press **Submit for Approval**.

The approver is told, and finds it in [Approvals](/control/approvals). You cannot take it back once submitted: they can
reject it, and it returns to you as a draft. If nobody approves credit notes in your company, the button reads
**Post**, for somebody who approves invoices.

### After the Approval {#billing-credit-after}

The page stands on **In the Books**. On the invoice, **Credited** shows the amount and **Still to Pay** goes down.

- The invoice was not paid. The client owes less, and that is the end.
- It was already paid. The client has now paid too much. Praxis first uses that money on other unpaid invoices of
  the same file. What is left is **To Give Back** on the credit note: keep it for their next invoice, or give it back
  ([Give Money Back](#billing-refund)).

To send the credit note to the client, press **View**, then **Send** on the paper.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This credit note comes to *amount* with its VAT, and only *amount* of *number* is left to credit. Lower its lines, then post it. | You take back more than was billed, VAT included | Lower the lines, then submit it again |
| *Number* is already credited in full, so nothing is left to credit. | Other credit notes cancelled all of it | Read the credit notes on the invoice's page |
| This invoice is not posted yet, so there is nothing to credit. Edit the invoice itself. | It is still a draft | [Correct the draft](#billing-invoice-edit) |
| This credit note is waiting for approval. It is posted when it is approved. | The approver has it | Wait for the answer |
| Nobody is asked to approve credit notes here, so somebody who approves invoices posts it. | Your company has no approval chain for them | Ask that person to press **Post** |

## Give Money Back {#billing-refund screen=/billing/credit-notes}

Giving money back never happens by itself. You ask for it here. It becomes a payment request, which is approved and
paid like any other money that leaves ([Payments](/payments/requests)).

| Why you give money back | Where you ask |
|---|---|
| An invoice was credited after it was paid | **Request Refund** on the credit note |
| The client paid a deposit and the work will not be done | **Give a Deposit Back** on the deposit invoice |
| The client simply paid too much, with no credit note | There is no button for this. Keep the money for their next invoice: it waits in **Left to Use** on the receipt ([Use What Is Left on an Invoice](#billing-receipt-use)). If they want it back now, speak to your accountant before you do anything |

### Refund a Credit Note {#billing-refund-credit needs="MOD-51 edit"}

What it changes: nothing in the books until the request is **paid**. The client is not told. Before the payment, it
is undone by rejecting the request.

1. Open the credit note from [Billing · Credit Notes](/billing/credit-notes). **To Give Back** says how much.
2. Press **Request Refund**, read the amount, then press **Request Payment**.

The request goes to its approvers. Once approved, somebody who pays presses **Disburse** on it. The
**Payment Request** card on the credit note opens it, so you can follow it. When it is paid, tell the client yourself.

### Give a Deposit Back {#billing-deposit-refund needs="MOD-50 edit"}

What it changes: nothing in the books until it is paid. Until it is paid or refused, no invoice can use this money.

1. Open the deposit invoice from [Billing · Proformas & Deposits](/billing/proformas).
2. Press the three dots, then **Give a Deposit Back**.
3. Check the amount: it is what no invoice has used. Then press **Request Refund**.

It is then approved and paid like any payment request.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The client has paid nothing beyond their invoices, so this credit note has nothing to refund: it lowers what they owe. | They have not overpaid | Nothing to give back |
| This credit note gave *amount* back to the client's deposits. Refund them from Billing, Proformas & Deposits. | The invoice had been paid with a deposit | [Give the deposit back](#billing-deposit-refund) |
| The client's money was used on another invoice since this refund was asked for. Reject this request, and ask again for what is left. | The amount is no longer right | Do as it says |

## A File Billed from Start to End {#billing-whole-file screen=/billing/invoices}

Who does what, in order, and where the next person finds it. The roles are those of a new company.

| | Who | What they do | How the next person knows |
|---|---|---|---|
| 1 | Finance or Sales | [Ask for the deposit](#billing-deposit-ask), and send it | The client gets the email |
| 2 | Finance | [Record the deposit](#billing-deposit-record) when it is on the account | It is in the books. Nobody is told: say it to Operations |
| 3 | Operations | The work, then the file's [Budget Reconciliation](/costing/reconciliation), sent to Finance | Finance sees the file there |
| 4 | Finance | Settles the reconciliation | The file can be invoiced. It is under **Not Billed Yet** in [By File](/billing/invoices?view=by-file) |
| 5 | Finance | [Makes the draft invoice](#billing-invoice-new), [completes its bills](#billing-bills-complete), [submits it](#billing-invoice-submit) | The approver gets an alert and an email |
| 6 | The approver | [Approves it](#billing-invoice-approve): it is in the books, the deposit taken off | Finance gets an alert |
| 7 | Finance | [Sends the package](#billing-send-do) | The client gets the email |
| 8 | Finance | [Records the payment](#billing-receipt-new) when it comes | Nobody is told: tell whoever posts receipts |
| 9 | CEO or Management | [Posts it](#billing-receipt-post): it pays the invoice | The invoice reads **Paid** |

The amounts, on an example. A quotation of `1 000 000` is accepted, VAT included, and a deposit of `400 000` is
paid. The invoice comes to **Total TTC** `1 000 000`, **Paid** `400 000`, **Still to Pay** `600 000`. The client pays
`600 000`, somebody posts the receipt, and **Still to Pay** is `0`.

You have finished when the invoice reads **Paid** and, in [By File](/billing/invoices?view=by-file), **Left to Pay** is
zero for the file.

## Correct a Mistake {#billing-mistakes screen=/billing/invoices}

| The mistake | What to do |
|---|---|
| A draft invoice is wrong | [Correct it](#billing-invoice-edit). It cannot be deleted |
| A submitted invoice is wrong | Ask its approver to reject it, then correct it |
| An invoice in the books is too high, or should not exist | [Credit it](#billing-credit-new) |
| An invoice in the books is too low | Make another invoice for the difference |
| A wrong supporting bill went to the client | [Change the bills](#billing-bills-change), have them approved, and send again |
| A credit note in the books is wrong | It cannot be cancelled. Bill the client again for what it took off by mistake |
| A deposit invoice is wrong | [Cancel it](#billing-deposit-correct) if nothing was paid on it |
| A draft receipt is wrong | Do not post it. Record the payment again |
| A posted receipt is wrong, or the cheque bounced | [Undo it](#billing-receipt-undo) |
| A reminder is wrong | Have it rejected, then write another |

> **Important:** Never undo the ledger entry of an invoice or of a credit note from the journals. The invoice would
> still ask for its money while your books no longer hold it. A credit note corrects both.
