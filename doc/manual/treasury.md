---
title: Treasury
area: treasury
summary: Your company's own money. See what each bank, cash and Mobile Money account holds, move money between them, check them against the bank statement or a cash count, and follow every loan from its approval to its last payment.
covers: client/src/features/finance/treasury-hub.tsx, client/src/features/finance/treasury-accounts-board.tsx, client/src/features/finance/treasury-transfers.tsx, client/src/features/finance/transfer-360.tsx, client/src/features/finance/transfer-forms.tsx, client/src/features/finance/transfer-actions.tsx, client/src/features/finance/transfer-slips.tsx, client/src/features/finance/treasury-reconciliation.tsx, client/src/features/master/treasury/reconciliation-tab.tsx, client/src/features/master/treasury/cash-count-sheet.tsx, client/src/features/finance/financing, src/modules/treasury/treasury_transfer, src/modules/master/reconciliation, src/modules/finance/debt
---

Treasury is your company's own money: what its bank accounts, its cash boxes and its Mobile Money wallets hold
today, how money moves from one to another, and what the company borrowed or lent.

It has four screens: **Accounts**, **Transfers**, **Reconciliation** and **Financing**. You find them in the
**Transact** workflow, under **Treasury**.

A word you do not know, such as overdraft or money in transit, is in [Treasury Words](#tre-words).

> **Important:** Treasury does not pay anybody. Money that leaves the company, for a supplier, a salary, a tax or
> a loan, always goes out through a payment request, in [Payments · Payment Requests](/payments/requests). And
> Praxis does not give orders to your bank: you make the payment or the transfer with the bank, then you record it
> here.

## Where to Begin {#tre-begin}

### Before the First Movement {#tre-begin-setup}

1. Each bank account, cash box and Mobile Money wallet exists in
   [Master Data · Treasury](/master/treasury-accounts) and is verified ([Add an Account](#mdm-account-new)).
2. Each cash box has its custodian, the one person who answers for the cash in it. Only that person can confirm
   cash that arrives in the box, or confirm a count of it. Their role must also have the rights to do it, as the
   accountant's and Finance's have ([Who Can Do What](#tre-access)).
3. Each account starts with the right amount. Your accountant chooses where that opening amount is written
   ([Write the Opening Balances](#acc-opening)). It matters here: a bank can be reconciled only when the amount is
   in the books, as an entry.
4. Somebody other than the person who prepares can approve. Nobody, not even the CEO, approves a transfer that they
   prepared themselves. For a loan it is the same, except for the CEO: Praxis asks them to confirm, and keeps a record
   of it.

### Each Day, Each Week, Each Month {#tre-begin-rhythm}

| When | What the treasurer does |
|---|---|
| Each morning | Open [Treasury · Accounts](/treasury/accounts): is there enough money for the payments of the day? |
| Each day | Look at [Treasury · Transfers](/treasury/transfers), **In Transit**: confirm what arrived. Count the cash boxes at the end of the day, or as often as your company asks |
| Each week | Open [Treasury · Financing](/treasury/financing), **Due Soon**: which loan payments are coming, and is the money there? Import the week's bank statement if your bank gives one |
| Each month | Import the statement of each bank and Mobile Money account, match its lines, and have the reconciliation approved. Do it before the accountant [closes the month](#acc-close) |
| Each year | Compare what is still owed on each loan with the letter of the lender |

## Who Can Do What {#tre-access}

These are the roles a new company starts with. Your company can change them in
[Control · Roles](/control/roles). A button you may not use is not shown.

| Role | Accounts | Transfers | Reconciliation | Financing |
|---|---|---|---|---|
| Accountant | See | See, prepare, send, confirm receipt | See, import, match, count | See, record, ask for a repayment |
| Finance | See | See, prepare, send, confirm receipt | See, import, match, count | See, record, ask for a repayment |
| Super Admin | See | See, prepare, send, confirm receipt | See, import, match, count | See |
| Management | See | See, approve | See | See, approve |
| CEO | Everything | Everything | Everything, and alone to approve | Everything |
| Operations, Sales | No | No | No | No |

In a new company, the CEO alone holds three rights that Treasury needs:

- **Approve** on Reconciliation, for a bank reconciliation or a cash count;
- paying a payment request, and **The Bank Took It** on a loan payment;
- approving a loan, each time it is sent for approval.

If somebody else must do one of them, the CEO gives their role the right
([Change What a Role Can Do](#ctl-role-access)).

## Treasury Words {#tre-words screen=/treasury/accounts}

| Word | What it is |
|---|---|
| Treasury | All the money the company can use: bank, cash and Mobile Money |
| Ledger, the books | What Praxis has recorded. The ledger balance of an account is what it should hold |
| Bank statement | The list of movements the bank or the Mobile Money operator sends you. It is what the account really holds |
| To reconcile | To compare the books with the bank statement, line by line, until every difference has an explanation |
| To match | To say that a line of the statement and an entry of the books are the same money |
| **Unexplained difference** | What is left between the two when everything known has been counted. It must be zero |
| **Deposits in transit** | Money in the books that the bank has not shown yet, such as a cheque put in yesterday |
| **Unpresented payments** | Money your books say has left, and that the bank has not taken yet, such as a cheque nobody has cashed |
| Money in transit | Money that left one of your accounts and has not reached the other. In the books it waits on account 585 |
| Custodian | The person who answers for a cash box |
| Cash count | Counting the notes and the coins of a cash box, to compare them with the books |
| To attest | For the custodian, to say "yes, this is what was in the box" |
| **Float Limit** | The most cash a box should hold |
| **Primary** | The account Praxis proposes first |
| Slip | The paper that proves a movement: the bank's advice, or the receipt of a deposit |
| Overdraft | The bank lets the account go below zero, down to a limit, and takes interest for it |
| Principal | The money borrowed, without the interest |
| Interest | The price of the money borrowed |
| Instalment | One payment of a loan that is repaid in several payments |
| Repayment table | The list of a loan's payments: the date, the principal, the interest and the fees of each |
| Bank guarantee | The bank promises to pay somebody if your company does not. No money moves unless that happens |
| Credit line | An amount the bank keeps ready. You take from it when you need it, and pay interest on what you took |
| Lessor | The company that leases you something, such as a truck, and owns it until the end |

## Accounts {#tre-accounts screen=/treasury/accounts needs="MOD-09 view"}

Accounts shows what each account holds now. It is for looking: you change nothing here.

### Read What the Company Has {#tre-accounts-read}

1. Open [Treasury · Accounts](/treasury/accounts).
2. Read the four figures at the top:

   | Figure | What it says |
   |---|---|
   | **Total Available** | The sum of the accounts in your company's own currency. An account in another currency is not in it: read it on its card |
   | **In Transit** | Money sent by a transfer, not confirmed at the other end yet |
   | **Held in Cash Advances** | Cash given to staff, not justified yet. It has left the accounts |
   | **Not Reconciled in 30 Days** | How many accounts nobody has checked for a month |

3. Under them, the accounts are in groups: banks, cash, Mobile Money. Each card shows the balance, and the lines
   that apply to that account:

   | Line | What it says |
   |---|---|
   | **Last Reconciled** | The day of the last check that was approved. **Never** if there was none |
   | **Gap at That Date** | The difference found that day |
   | **In Transit Out**, **In Transit In** | Transfers on their way from or to this account |
   | **Overdraft Agreed** | How far below zero the bank lets it go |
   | **Float Limit** | The most cash this box should hold |

4. To see the movements behind a balance, press **Open 360** on the card. The account's page opens in Master Data
   ([An Account's Page](#mdm-account-page)).

### Where a Balance Comes From {#tre-accounts-check}

The balance is the **Opening Balance** typed on the account, plus every entry of the books on it since. It is
what your books say, not what the bank says: a payment nobody recorded is still counted as money you have.

If a balance looks wrong, check these, in this order:

1. Is a transfer still on its way? Look at **In Transit Out** and **In Transit In**.
2. Was the opening amount written twice, on the account and in an entry
   ([Write the Opening Balances](#acc-opening))?
3. Is a payment or a receipt missing? [Check the account against its statement](#tre-recon).

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No treasury accounts yet | No account exists, or none that you may see | Ask the person who keeps [Master Data · Treasury](/master/treasury-accounts) |

## Transfers {#tre-transfers screen=/treasury/transfers needs="MOD-82 view"}

A transfer moves your company's own money from one of its accounts to another: from the bank to the cash box, or
from one bank to another. Nothing is spent. It always takes the same road:

| Step | Who does it | What it changes in the books |
|---|---|---|
| Prepare | The accountant, or Finance | Nothing |
| Approve | Somebody else: Management or the CEO | Nothing. The transfer receives its number, which begins with *TRF* |
| Send | The accountant, or Finance | The money leaves the first account and waits on account 585, money in transit |
| Receive | For a cash box, its custodian. For a bank, the accountant or Finance | The money leaves 585 and enters the second account |

The figures at the top count the transfers at each point: **All Transfers**, **Drafts**, **To Approve**, **To Send**,
**In Transit**, **Received This Month**. Press one of the first five to see only those. The box above the list searches
by number, purpose or account. Press a line to open the
transfer. Its page shows the steps, who did each one, its slips and its entries.

> **Important:** To pay a supplier, an employee or another company, do not use a transfer. Use
> [Payments · Payment Requests](/payments/requests). Between two companies of the same group, it is a loan or a
> payment: a transfer stays inside one company.

### Prepare a Transfer {#tre-transfer-new}

- Who does it: the accountant or Finance.
- What it changes: nothing in the books. It is a request.
- Can it be undone? Yes: you can change a draft or cancel it.

1. Open [Treasury · Transfers](/treasury/transfers) and press **New Transfer**.
2. Fill in the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **From** | The account the money leaves. Its balance is shown | Yes |
   | **To** | The account it arrives in, of the same company | Yes |
   | **Amount** | The amount to move | Yes |
   | **Bank Fee** | What the bank charges for it, if anything | No |
   | **Amount That Arrives** or **Agreed Rate** | Only when the two accounts have different currencies. Give one of the two | One of them |
   | **Purpose** | Why: *Cash for the week, head office* | No, but always say it |
   | **Planned On** | The day you want to do it | No |

3. Press **Save as Draft**. The transfer's page opens. It has no number yet: that is normal.
4. Press **Submit for Approval**, then **Submit for Approval** again.

Your part is finished when the page says *Waiting Approval*. The people who can approve transfers are told with the
bell, and find it in [Control · Approvals](/control/approvals) and in [Treasury · Transfers](/treasury/transfers),
under **To Approve**. You are told when they decide.

To correct it before you submit it, press **Edit Transfer**. Once it is submitted, you cannot change it.

### Approve or Refuse a Transfer {#tre-transfer-approve}

- Who does it: somebody other than the person who prepared it: Management or the CEO, in a new company.
- What it changes: nothing in the books. It allows the money to leave.
- Can it be undone? After an approval, the transfer can still be cancelled until it is sent.

1. Open the transfer from the bell, or from **To Approve**.
2. Check the two accounts, the amount and the purpose. A note warns you if the cash box will hold more than its
   limit.
3. To accept, press **Approve**, then **Approve** again. Praxis checks at that moment that the first account holds the
   amount and the fee.
4. To refuse, press **Reject**, write the **Reason for Rejection**, then press **Reject**.

You have finished when the page says *Approved* or *Rejected*. The person who prepared it is told. After an
approval, it waits under **To Send** for the accountant or Finance.

If you prepared it yourself, you see no **Approve** button, whatever your role. Somebody else decides.

### After a Refusal {#tre-transfer-rejected}

- Who does it: the accountant or Finance.

1. Open the transfer. Its page shows the reason.
2. To correct it, press **Reopen as Draft**, and confirm. Press **Edit Transfer**, correct it, then
   **Submit for Approval** again.
3. To give it up, leave it as it is: it moves no money. Or reopen it, then cancel it.

### Send the Money {#tre-transfer-send}

- Who does it: the accountant or Finance.
- What it changes: the amount leaves the first account in the books, and waits on 585.
- Can it be undone? No button takes it back. Do it only when the money has really left.

1. Do the real thing first: take the cash from the bank, or give the bank the order.
2. Open the transfer from **To Send** and press **Send the Money**.
3. Enter **Sent On**: the day the money left. Then press **Send the Money**.

You have finished when the page says *In Transit*. If you gave a **Bank Fee**, Praxis raises a payment request for
it by itself: it is on the transfer's page as **Fee Request**, and it waits for its approval in
[Payments · Payment Requests](/payments/requests).

Between two banks that both show the money the same day, press **Send and Receive** instead, in the menu beside
the button. It does the two steps
at once, with today's date for both. For another day, do the two steps one after the other.

### Confirm That It Arrived {#tre-transfer-receive}

- Who does it: for a cash box, its custodian. For a bank or a wallet, the accountant or Finance.
- What it changes: the amount leaves 585 and enters the second account.
- Can it be undone? No. Count before you confirm.

Cash that arrives in a cash box is confirmed by its custodian, and by nobody else. Nobody sends them a message, so
the person who sent the money tells them. They find it in [Treasury · Transfers](/treasury/transfers), under
**In Transit**.

1. Open the transfer and press **Confirm Receipt**.
2. Enter **Received On**: the day it arrived, never before the day it was sent.
3. For a cash box, count the notes, and enter the total in **Cash Counted**. If it is less than what was sent, Praxis
   shows **Short by** and the amount: say why in **What Happened**.
4. Press **Confirm Receipt**.

You have finished when the page says *Received* and the last step, **Arrived**, is done. The two balances in
[Treasury · Accounts](/treasury/accounts) have moved by that amount.

If cash was missing, Praxis raises a payment request for the missing part. It is on the page as
**Shortfall Request**. Once it is approved, the loss is in the books, in account 658.

Between two currencies, the difference between what left and what arrived goes to an exchange gain (776) or an
exchange loss (676) by itself.

### Attach the Slip {#tre-transfer-slip}

- Who does it: the accountant or Finance.

The slip is the proof. Attach it as soon as you have it: the bank's advice, or the receipt of the withdrawal.

1. Open the transfer and go to **Bank or Deposit Slips**.
2. Press **Attach the Slip**, and choose the PDF or the photo. On a phone, you can take the photo there.

You have finished when the slip is in the list. You can add one at any point of the transfer, except on a cancelled
one.

### Cancel a Transfer {#tre-transfer-cancel}

- Who does it: the accountant or Finance.
- What it changes: nothing in the books.
- Can it be undone? No. Prepare a new one if you change your mind.

A transfer can be cancelled until the money is sent. Open it, press the menu beside the button, then
**Cancel Transfer**. Say why if you wish, then press **Cancel Transfer** again. **Keep It** changes nothing.

### If a Transfer Was Sent by Mistake {#tre-transfer-wrong}

Once it is sent, you cannot cancel it or go back a step. Confirm the receipt, then prepare a second transfer the
other way, for the same amount. Say in **Purpose** which one it corrects. Both stay in the books, and the two
balances are right again. Do not reverse the entry in Journals: the transfer would still say that the money moved.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The source account does not hold the amount and the fee today. It is checked again at approval and when the money is sent. | The first account is too low today | You can save the draft. Put money into the account first, or move less |
| *Account* holds *amount*. It cannot send *amount*. Move money into it first, or send less. | Praxis refuses to go below what the account holds and what its overdraft allows | The same |
| Both accounts must belong to the same company. Money between two companies is a loan or a payment, not a transfer. | The two accounts belong to two companies | Use a payment request, or record a loan |
| Pick two different accounts | **From** and **To** are the same | Change one |
| You raised this transfer, so someone else must approve it. | The two roles are separate | Wait for the other person |
| Only the custodian of *account* can confirm what arrived in it | You are not the custodian | Ask the custodian. They are named on the account's page in Master Data |
| Money cannot arrive before it was sent | **Received On** is before **Sent On** | Correct the day |
| The count is more than was sent. Count again. | More cash than what left the bank | Count again. If it is true, the amount sent was wrong: tell the accountant |
| The receiving cash box will hold more than its float once this arrives. | It passes the **Float Limit** | It is a warning. Move less, or go on |

## Reconciliation {#tre-recon screen=/treasury/reconciliation needs="MOD-83 view"}

Reconciliation checks that your books and the real money agree: a bank or Mobile Money account against its
statement, a cash box against a count.

The figures at the top say what waits: **Lines to Match**, **Counts to Attest**, **Counts to Approve**,
**Reconciliations Open**. Under them, the table has one line for each account, with what is **Waiting** and when it
was **Last Reconciled**.

Press an account in the table. Its work opens below: for a bank or a wallet, the statements and their lines; for
cash, the count.

### Reconcile a Bank Account {#tre-recon-bank}

To reconcile a month has four parts. One person, the accountant or Finance, does the first three. Somebody with the
right to approve does the last.

1. Import the statement ([Import a Statement](#tre-recon-import)).
2. Match its lines with the books ([Match the Lines](#tre-recon-match)).
3. Record what the books were missing ([A Line Nothing Explains](#tre-recon-unexplained)).
4. Build the reconciliation, and have it approved ([Build It and Sign It Off](#tre-recon-approve)).

Before the first one, see that the opening amount of the account is in the books as an entry, not only in
**Opening Balance** on the account's page. Reconciliation counts the entries only
([Write the Opening Balances](#acc-opening)).

### Import a Statement {#tre-recon-import}

- Who does it: the accountant or Finance.
- What it changes: nothing in the books. The lines are kept beside them, to compare.
- Can it be undone? No button removes a statement, so read the preview before you accept it.

1. Download the statement from your bank's site or your Mobile Money portal. Praxis reads CSV, Excel, PDF, camt.053
   and MT940 files. The last two are made for this: choose one of them if your bank offers it.
2. Open [Treasury · Reconciliation](/treasury/reconciliation) and press the account.
3. Under **Import a Statement**, give Praxis the file.
4. The first time, for a CSV, Excel or PDF file, **New Statement Layout** may open. Praxis proposes which column is the
   date, the amount, the description. Check each one, and the order of the day and the month, against the first rows
   shown. Then press **Confirm Mapping and Continue**. Praxis
   remembers your answer, and asks again only when the columns of the file change.
5. Read the preview. What it says at the top decides:

   | What it says | What it means | What to do |
   |---|---|---|
   | **This statement adds up** | The opening balance plus the lines gives the closing balance | Go on |
   | **This statement does not add up** | A line is missing or was read wrongly | Do not go on. Get the file again, or correct the columns |
   | **Could not verify the totals** | The file does not give its balances | Compare a few lines and the total with the paper |

6. Press **Import This Statement**.

You have finished when the statement is in **Statements**, with its period and its number of lines. When there are
several, press the one you want to work on: matching and building are done on that one. It is the newest until you
choose.

### Match the Lines {#tre-recon-match}

- Who does it: the accountant or Finance.
- What it changes: nothing in the books. It says which line is which entry.
- Can it be undone? No button undoes a pair once it is confirmed. Look at the date, the amount and the name first.

1. Under **Match Against the Ledger**, press **Find Matches**. Praxis compares each line with the entries of this
   account. When the reference is exactly the same, it makes the pair by itself. For the others, it proposes.
2. Press **Review** on a line that still waits. Praxis shows the entries it thinks are the same money, and why.
3. If it is right, press **Confirm**. If not, press **Not this one**.
4. Do the same for each line. When something was added to the books since, press **Find Matches** again.

You have finished when **Lines to Match** no longer counts this account. Any line that is left is explained in
[A Line Nothing Explains](#tre-recon-unexplained).

### A Line Nothing Explains {#tre-recon-unexplained}

- Who does it: the accountant or Finance.

*Nothing in the ledger explains this line* means that the bank shows a movement your books do not have. First find
out what it is. Then:

| The line is | What to do |
|---|---|
| Money out, taken by the bank as its charge | Press **Record as Payment**. Praxis raises a payment request at once, already paid on the statement's day and booked as bank charges (631). It changes the books once it is approved, in [Payments · Payment Requests](/payments/requests) |
| Any other money out: a direct debit, an overdraft's interest, a payment nobody recorded | Do not press **Record as Payment**: it would be booked as a bank charge. Raise a [payment request](/payments/requests) that says what it is for, and have it paid with the day of the statement |
| Money in from a client | Press **Record as Receipt**. The list of what clients owe opens: open the invoice and record its payment there, with the day and the reference of the statement |
| Money in that is not from a client, such as interest | Have the accountant write it in Journals: debit the bank account, credit the income account they choose, with the reference of the line ([Write an Entry by Hand](#acc-journal-post)) |
| A movement already in the books on another day or with another amount | The entry is wrong, or the bank is. Correct the paper it came from, or ask the bank |

Once the books have the movement, press **Find Matches** again, then **Confirm** the pair.

> **Important:** Two buttons do not finish the work today. **Propose Draft Entry** makes a draft that no screen can
> post afterwards: have the entry written in Journals instead. **Set Aside** takes the line off your list, but its
> amount stays in the difference, so the reconciliation cannot be approved, and no button brings the line back.

### Build It and Sign It Off {#tre-recon-approve}

- Who does it: the accountant or Finance builds it. In a new company, the CEO alone approves it.
- What **Build Reconciliation** changes: nothing in the books. You can build again as often as you need.
- What **Approve** changes: the reconciliation is locked, with its number and the approver's signature. It cannot be
  undone.

1. Under **Reconciliation Statement**, press **Build Reconciliation**.
2. Read it from top to bottom. It starts from your books and arrives at the bank:

   | Line | What it is |
   |---|---|
   | **Balance per our ledger** | What the entries of your books say on the last day |
   | **Deposits in transit** | In your books, not yet at the bank |
   | **Unpresented payments** | Paid in your books, not yet taken by the bank |
   | **Credits we have not booked** | Money in at the bank, missing from your books |
   | **Charges we have not booked** | Money out at the bank, missing from your books |
   | **Balance per the statement** | What the bank says |
   | **Unexplained difference** | What is left. It must be zero |

3. If the difference is zero, the work of the person who prepares is finished. The people who can approve were told the
   first time it was built, whatever the difference was, so tell them yourself when it is ready. They find it in
   [Control · Approvals](/control/approvals).
4. The approver opens the account in [Treasury · Reconciliation](/treasury/reconciliation). The page does not show what
   somebody else built: they press **Build Reconciliation** again, read the statement, and press **Approve**. Praxis asks them to prove it is them, with a password, a fingerprint or a face: that is their
   signature.

You have finished when it says that it is approved. The account now shows that day under **Last Reconciled**.
**Issue Document** makes the signed paper an auditor asks for, and files
it in the [Library](/library). Press it before you leave the page: the reconciliation is not shown again afterwards. Before
the approval, the paper says *Draft*.

#### When the Difference Is Not Zero

Look at the amount itself. It often says what is wrong:

- It is the opening amount of the account. That amount is only on the account's page, not in the books
  ([Write the Opening Balances](#acc-opening)).
- It is the amount of one line. That line is not matched, or was set aside.
- It is twice an amount that waits under **Deposits in transit** or **Unpresented payments**. Praxis counts these two
  in the wrong direction today. Wait until the bank shows the movement, then import the next statement and build again
  for that day.
- It is an amount and a few hundred francs. Look for a bank charge.

### Count a Cash Box {#tre-count}

- Who does it: the custodian, the accountant or Finance.
- What it changes: nothing in the books until the count is approved.
- Can it be undone? Yes, it can be cancelled until it is approved.

Count with the box open and nobody taking from it. Do it in front of a witness when you can. A phone is enough.

1. Open [Treasury · Reconciliation](/treasury/reconciliation) and press the cash box.
2. Under **Count the Cash**, enter in **Quantity** how many of each note and each coin you have. Praxis makes the total:
   **Counted Total**.
3. In **Witness**, choose the person who watched, if there was one.
4. If you know why the count will not agree with the books, write it in **Explanation, if the count will not agree with
   the books**: *5 000 given to the driver, receipt not filed yet*.
5. Press **Record This Count**.

Praxis then says whether it agrees: *Count recorded and it agrees with the ledger*, or *Over by* or *Short by* an
amount. The count is in **Counts**, as a draft. The custodian now has to attest it.

If there is a difference, look for its reason before anything else: a receipt nobody recorded, a payment made twice, a
transfer not confirmed. If you find it, correct it, press **Cancel** on this count, and count again.

### Attest a Count {#tre-count-attest}

- Who does it: the custodian of the cash box.

The custodian says: this is what was in the box. If the box has a custodian, nobody else can do it.

1. Open the cash box in [Treasury · Reconciliation](/treasury/reconciliation). Nobody sends a message for this: the
   box says what waits, and **Counts to Attest** counts it.
2. Under **Counts**, check the **Counted**, the **Ledger** and the **Difference**.
3. If there is a difference and nobody explained it, write the reason in **Explanation, if the count will not agree with
   the books**, under **Count the Cash**.
4. Press **Attest**.

You have finished when the count says *Attested*. The people who can approve are told, and find it in
[Control · Approvals](/control/approvals).

### Approve a Count {#tre-count-approve}

- Who does it: in a new company, the CEO alone.
- What it changes: the count is locked. If cash was missing or in excess, the books are put right.
- Can it be undone? No.

1. Open the count from the bell or from [Control · Approvals](/control/approvals).
2. Read the difference and its explanation. If it does not convince you, press **Cancel** and say why: the box is
   counted again.
3. Press **Approve**, and prove it is you with your password, your fingerprint or your face.

| What was found | What Praxis does |
|---|---|
| The count agrees | Nothing else |
| Less cash than the books | It raises a payment request for the missing amount. The count shows **Shortfall Payment Request**: open it. Once approved, the loss is in account 658 |
| More cash than the books | It writes the entry at once: debit the cash box, credit 758. The count says **Surplus posted** |

You have finished when the count says *Approved*. **Issue Sheet** makes the count sheet and files it
in the [Library](/library). It can be pressed as soon as the count is attested, but the approver's signature is on it only
after the approval.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| You already imported this exact file on *date*. | It is there already | Press **View Existing Statement** |
| This mapping does not fit the file | A column was chosen wrongly | Read what it says under it, and change the column |
| No usable transaction rows could be read from this file | It is not a statement Praxis can read | Ask your bank for another kind of file |
| This statement does not add up: its declared balances disagree with the sum of its lines. | The file is not complete, or was read wrongly | Import a better file |
| Match or post the remaining lines before approving. | The difference is not zero | See [Build It and Sign It Off](#tre-recon-approve) |
| This reconciliation still has an unexplained difference of *amount*. | The same, when you approve | The same |
| The reconciliation for the period ending *date* is no longer a draft, so it cannot be rebuilt. | It is approved | Nothing. Work on the next month |
| The count is short by *amount*. A variance must carry an explanation before it is attested. | The difference has no explanation | Write it in the box under **Count the Cash**, then press **Attest** again |
| Only the designated custodian can attest this physical cash count | You are not the custodian of this box | Ask them |
| Cash count must be attested before approval | The custodian has not said yes yet | Ask them |
| Over the float limit | The box holds more than it should | Take the excess to the bank, with a transfer |

## Financing {#tre-financing screen=/treasury/financing needs="MOD-53 view"}

Financing keeps every loan: what the company borrowed, from whom, what is still owed, and when the next payment is
due. It also keeps the money the company lent.

Praxis works out the payments, writes the interest each month, warns before a payment is due, and prepares its
payment request. A person approves the loan, records the day the money arrives, and pays.

> **Important:** The contract with the lender is what counts. Compare Praxis's repayment table with the one in the
> contract before you send a loan for approval. If they differ, [enter the lender's](#tre-loan-table).

### Read the List {#tre-loans-list}

[Treasury · Financing](/treasury/financing) opens on the loans that are not finished. The buttons above the list
show others: **Open**, **Due Soon**, **To Approve**, **Running**, **Closed**, **All**.

| Figure | What it says |
|---|---|
| **We Owe** | What is still to repay on all the loans, today |
| **Next Payment**, or **Late Payment** | The first payment to make. It turns into the second when the day has passed |
| **To Approve** | Loans waiting for a decision |
| **Owed to Us** | What others still owe on the money you lent |
| **Guaranteed for Us** | The bank guarantees that are running |

Press a loan to open its page. Its sections are **Terms**, **Repayments**, **Money Moved**, **Files**,
**Reminders** and **History**.

### Choose the Kind of Credit {#tre-loan-kinds}

The first question of the form is what kind of credit it is. Take the word of your contract.

| Kind | In one sentence |
|---|---|
| Term Loan | An amount received once and repaid in several payments, over months or years |
| Bridge Loan | A short loan, until other money that is certain arrives |
| Spot Credit | A short loan for one precise need, repaid at once at the end |
| Customs Duty Advance | The bank pays the customs duties of a file, and you repay when the client pays |
| Invoice Advance | The bank gives now a part of an invoice your client pays later |
| Bill Discounting | The bank buys a bill your client signed, before its date, and keeps its interest at once |
| Credit Line | An amount kept ready, from which you draw when you need it |
| Overdraft | The bank account may go below zero, down to a limit |
| Leasing | The lessor buys the thing, you pay a rent and can buy it at the end |
| Bank Guarantee | The bank promises to pay for you. For customs, a tender or a contract |
| Other Bank Credit | Any other credit from a bank |
| Private Loan | Money from a person or a company that is not a bank: a director, a shareholder, a company of the group, a savings group |

### Record a Loan {#tre-loan-new}

- Who does it: the accountant or Finance.
- What it changes: nothing in the books yet. The loan goes for approval.
- Can it be undone? Yes, until its money arrives: it can be corrected or cancelled.

Have the contract beside you.

1. Open [Treasury · Financing](/treasury/financing) and press **New Loan**.
2. In **The Credit**, choose **We Borrow** or **We Lend**, the **Kind of Credit** and the **Company**. Tick
   **It Was Already Running** if the money came in before you used Praxis: only what is still owed is then recorded, and **Account the
   Balance Sits On Today** asks for the other side of that entry. Your accountant gives it.
3. In **Who Lends**, choose the lender. If it is not in the list, choose **Someone Not Listed Yet** or **A Bank Not
   Listed Yet**, and give its name.
4. In **The Amount**, enter the amount, the **Currency** and the **Account That Receives the Money**. If you do not know
   the account yet, leave **Say later**. The name of the first box changes with the kind: **Amount Borrowed**, **Limit**,
   **Amount Guaranteed**, **Price of What Is Leased**. For a guarantee, say also **What It Guarantees** and who it is
   **Given To**.
5. In **The Interest**, enter what the contract says:

   | Field | What it means |
   |---|---|
   | **How It Is Worked Out** | **Simple Interest**: on the money still owed. **Compound Interest**: also on the interest not paid yet. **No Interest**. The contract says which |
   | **Rate (%)**, **The Rate Is** | The figure, and whether it is for a month or for a year. Read the contract twice here |
   | **Time Is Counted** | By month, or by day on a year of 360 or 365 days. The contract says which |

6. In **The Repayment**, enter **Starts On**, **Runs For (Months)** or the last day, and how it is **Repaid In**:

   | Choice | What it means |
   |---|---|
   | **Equal Payments** | The same amount each time |
   | **Equal Principal, Less Each Time** | The same part of the loan each time, and less and less interest |
   | **Interest Only, Principal at the End** | Only the interest, then the whole loan with the last payment |
   | **One Payment at the End** | Everything at once |
   | **When It Suits Both Sides** | No dates. Often used with a director or a company of the group |

7. Check **How Often** it is repaid, and give **First Payment On** if the first payment is not one period after the start.
   **Months With Interest Only** is for a bank that takes the interest alone at the beginning.
8. In **Reminders**, choose who is warned. At least one person is needed. Praxis proposes 7, 3 and 1 days before.
9. Some groups are closed. Press **Fill In** on those you need: **Fees**, **The Bank's Own Table**,
   **Operations Files That Use It** and **Other Details**.
10. Read the cost beside the form: **Total to Repay**, **Interest**, **What Reaches the Account** and **True Cost a
   Year**, which counts the fees too. Press **See Every Payment** and compare the table with the contract.
11. Press **Send for Approval**.

Your part is finished when the loan's page opens with *Waiting Approval*. In a new company the CEO approves. They are
told, and find it in [Control · Approvals](/control/approvals) and in Financing, under **To Approve**.

Made a mistake? While it waits, open the menu beside the buttons and press **Correct the Loan**.

### Approve or Refuse a Loan {#tre-loan-approve}

- Who does it: in a new company, the CEO.
- What it changes: it depends on the kind, as the table below says. For a loan whose money is still to come, nothing
  moves yet.
- Can it be undone? Until the money arrives, the loan can be cancelled.

1. Open the loan and read **Terms** and **Repayments**.
2. Press **Approve**, then confirm. Or press **Reject** and say why.

The person who recorded it is told. What happens next:

| The loan | What follows |
|---|---|
| Money to receive | It waits for [the money to arrive](#tre-loan-received) |
| A lease | It waits for the day the thing is handed over: **Record the Handover** |
| A credit line, an overdraft, a guarantee | It runs at once. Nothing is written in the books: no money has moved |
| It was already running | Praxis writes what is still owed in the books, and the loan runs |
| Money we lend | Praxis prepares the payment request that hands the money over. The loan runs from the day it is paid |

The person who recorded a loan cannot approve it, except the CEO, who is asked to confirm. After a refusal they press **Correct and Send Again**, or, in the
menu, **Cancel the Loan**.

### Record the Money Received {#tre-loan-received}

- Who does it: in a new company, Management or the CEO.
- What it changes: the money enters the bank account in the books, and what you owe the lender is written. Interest
  runs from that day.
- Can it be undone? Yes, as long as no payment and no fee has been recorded on the loan:
  [Take It Back](#tre-loan-undo).

The accountant tells them when the money is on the bank statement.

1. Open the loan and press **Record the Money Received**.
2. Enter **Received On**: the day on the bank statement. If it is not the day of the contract, Praxis works out the
   table again.
3. Check the **Account That Received It**, and what the bank kept back for its fees.
4. Compare **What Reaches the Account** with the bank statement. They must be the same.
5. Press **Record the Money Received**.

You have finished when the loan says *Running*. **Money Moved** shows the receipt, and the account's balance has gone
up. In the **Bilan**, the loan is on the side of what the company owes.

Do not record this receipt anywhere else. When you reconcile the bank, its line finds this entry.

### Follow What Is Due {#tre-loan-due}

Praxis does this by itself:

- each month, on the loan's day, it writes the month's interest in the books;
- two days before a payment is due, it raises the payment request and sends it for approval. When those two days fall
  on a weekend, it does so on the Friday before;
- it warns the people chosen in **Reminders**, 7, 3 and 1 days before unless you chose other days, and when a payment
  is late.

To see what is coming, press **Due Soon**. Each line says the day, the loan, what is due and the amount. A note says so
when an account does not hold enough for the payments that leave it: make a [transfer](#tre-transfer-new) in time. **How far ahead**
chooses the number of days you see.

### Make a Loan Payment {#tre-loan-pay}

- Who does it: the accountant or Finance asks. Who may pay, pays: in a new company, the CEO alone.
- What asking changes: nothing in the books.
- What paying changes: the money leaves the account. The interest is paid first, then the loan goes down by the rest.
- Can it be undone? Before it is paid, refuse or cancel the payment request. Once it is paid, no button undoes it.

Most payments are asked for by Praxis two days before. To ask for one yourself, or sooner:

1. Open the loan. In **Repayments**, press **Ask for Payment** on its line. Or press **Ask for a Repayment** at the
   top, and choose **One Payment**, **Everything** or **Another Amount**.
2. For **Everything**, choose the **Day It Will Be Paid**: the interest runs until that day. The two others are counted
   today. If it is late, **Penalty for Paying Late** is worked
   out from the contract's rate. Type the lender's own figure if it is another.
3. Read **To Pay**, then press **Ask for the Payment**.

Then it follows the road of every payment:

1. The payment request is approved in [Control · Approvals](/control/approvals).
2. It is paid in [Payments · Payment Requests](/payments/requests), by who may pay. If the lender is a bank and
   it takes the money by itself, do not pay it there: when you see it on the statement, open the loan, go to
   **Repayments**, and press **The Bank Took It** on the approved request, at the top. Enter the day, the account and the amount of the statement, then press
   **Record the Payment**.

You have finished when the line says *Paid* and **Still Owed** has gone down.

### When a Payment Is Late {#tre-loan-late}

The loan says since when, and **Late Payment** shows at the top of the list. The people in **Reminders** are warned.

1. See whether a payment request already waits: the line in **Repayments** shows it. If it does, have it approved and
   paid.
2. If there is none, press **Ask for a Repayment**. Praxis does not raise one by itself for a payment that is more than
   a week late.
3. If the lender asks for a penalty later, after you paid, use **Add a Penalty** in the menu. Somebody else approves
   it, in **Repayments**, and it is paid with the next payment.

### Repay a Loan Early, and Close It {#tre-loan-close}

1. Press **Ask for a Repayment** and choose **Everything**.
2. Enter the day. Praxis adds the interest until that day. If the contract has a fee for repaying early, it is in
   **Fees Paid With It**.
3. Compare **To Pay** with the lender's letter, then press **Ask for the Payment**.

Nobody presses a button to close a loan. When the last payment is paid, it says *Closed* by itself and moves to
**Closed**. Ask the lender for the letter that says nothing is owed any more, and keep it in the
[Library](/library).

A credit line, an overdraft and a guarantee have no last payment. Somebody who approves presses **Close This Credit**
or **Release the Guarantee** in the menu, and gives the day. It cannot be undone.

### Follow the Lender's Own Table {#tre-loan-table}

- Who does it: the accountant or Finance.

When the bank gives a repayment table, it wins over the one of Praxis.

1. Open the loan, then the menu, and press **Enter the Bank's Table**. For a lender that is not a bank, it reads
   **Enter the Agreed Table**. Once a
   table is followed, the button is **Correct the Table**.
2. Press **Paste From a Spreadsheet** and paste the lines: the date, the principal, the interest, the fees. Press
   **Read the Lines**. Or type them with **Add a Line**.
3. Look under the table: the principal of all the lines must be the amount of the loan. Praxis says how much is missing.
4. Press **Follow This Table**.

The payments already made or asked for stay as they are. If somebody pays more than what was due, ask the bank for its
new table and enter it again.

### Change Something on a Running Loan {#tre-loan-change}

- Who does it: the accountant or Finance.

These are in the menu beside the buttons.

| To | Use | Who agrees |
|---|---|---|
| Put a new rate | **Change the Rate**, with the day it starts. Not for a loan that follows the bank's table: enter the new table instead | Somebody else, in **Repayments** |
| Record a debt paid without money: a client paid the bank directly, a debt was given up | **Settle Without Money**. Ask your accountant for the account | Somebody else, in **Repayments** |
| Add what the lender claims for a late payment | **Add a Penalty** | Somebody else, in **Repayments** |
| Say which operations files used the money, so that they carry its cost | **Files That Use It** | Nobody |
| Choose who is warned, and when | **Reminders** | Nobody |
| Correct the reference, the security, the notes | **Loan Details** | Nobody |

What waits for somebody else is at the top of **Repayments**. They press **Approve** or **Refuse**. The person who
recorded it can press **Take Back** before that.

### Take Back Money Recorded by Mistake {#tre-loan-undo}

- Who does it: in a new company, Management or the CEO.
- What it changes: the entry that brought the money in is reversed, with the interest written since. The loan waits for
  its money again.
- Can it be undone? Record the money again, with the right day and amount.

Open the menu beside the buttons, press **Take Back What Was Recorded**, say why, then press **Reverse the Entry**. It
is offered only while no payment and no fee is recorded on the loan.

### Lend Money {#tre-lend}

- Who does it: the accountant or Finance.

1. Press **New Loan** and choose **We Lend**. Fill in the form as for a loan you take, with **Who Borrows**.
2. Once it is approved, Praxis prepares the payment request. When it is approved and paid, the loan runs.
3. When money comes back, open the loan, press **Record Money Received**, enter the day, the account and the amount,
   then press **Send for Approval**. Somebody else approves it in **Repayments**: it enters the books only then.

What others owe you is in **Owed to Us**, and their next payment in **Next Payment to Us**.

### Overdrafts and Credit Lines {#tre-overdraft}

Record an **Overdraft** with its limit and the **Account That May Go Below Zero**. From then on, transfers and payments
can use that money, and [Treasury · Accounts](/treasury/accounts) shows **Overdraft Agreed** on the card. Its page
shows **Below Zero, Month by Month**: an estimate of the interest, to compare with what the bank takes. Praxis does not write it in the books: the bank takes it, and you record it with a payment request that names the
interest account your accountant gives ([A Line Nothing Explains](#tre-recon-unexplained)).

Record a **Credit Line** with its limit. Each time you take money from it, record a loan and choose the line in
**Drawn On a Credit Line**. The line's page shows **Drawn** and **Left to Draw**.

### The Accounts Loans Are Booked On {#tre-loan-accounts needs="MOD-70 edit"}

**Loan Accounts**, at the top of Financing, says which accounts of the books receive loans, interest and fees. Every
account is already filled in. Change one only if your accountant asks, then press **Save Accounts**. It serves the next
entries: nothing already in the books moves.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| You recorded this loan, so someone else must approve it. | The two roles are separate | Wait for the other person |
| Only a bank or a financial institution grants this kind of credit. | The lender is not a bank | Choose **Private Loan**, or correct the lender |
| Only *amount* is left to draw on this credit line. | The line is nearly used up | Ask for less, or repay a part first |
| All of this loan is already repaid, or already asked for | A payment request exists for the rest | Look for it in **Repayments** |
| A payment request already asks for this instalment. | The same, for one payment | Have that request approved and paid |
| This payment request is not approved yet. Have it approved, then confirm what the bank took. | The bank took the money before the approval | Have the request approved first |
| *Amount* was approved. Confirm that, then ask for the rest. | The bank took more than was approved | Do what it says |
| A loan closes by itself once everything is repaid. | There is nothing to press | Repay what is left |
| A repayment or a fee is already recorded on this loan, so its first entry stays. | It is too late to take the money back | Ask your accountant how to correct it |
| *Account* needs *amount* more to make these payments. | The account is too low for what is coming | Prepare a [transfer](#tre-transfer-new) |
| Some interest is not in the books yet. | A closed month or a wrong account stopped it | Press **Record the Interest**: it says what stopped it |

#### Related

- [Write the Opening Balances](#acc-opening)
- [Close a Month](#acc-close)
- [Add a Bank, Cash or Mobile Money Account](#mdm-account-new)
- [Review a Request](#ctl-approval-review)
