---
title: Accounting
area: accounting
summary: Your company's books. Write and reverse an entry, keep the chart of accounts, read each statement and check it, close a month, work out a tax return and mark it as filed, and follow what the company owns.
covers: client/src/features/finance/journals.tsx, client/src/features/finance/chart-of-accounts.tsx, client/src/features/finance/statements.tsx, client/src/features/finance/report-view.tsx, client/src/features/finance/tax-center.tsx, client/src/features/finance/assets.tsx, client/src/features/finance/asset-360.tsx, client/src/features/finance/asset-actions.tsx, client/src/features/finance/asset-forms.tsx, src/modules/finance/journal_entry, src/modules/finance/financial_statement, src/modules/finance/tax_declaration, src/modules/finance/asset
---

Accounting holds your company's books: the written record of every franc that comes in, goes out, is owed or
is owned. Praxis writes most of it by itself, from the work people do on the other screens. This chapter says
what it writes, what is left for a person to write, and how to read and check the result.

It has five screens: **Journals**, **Chart of Accounts**, **Statements**, **Tax Center** and **Assets**. You
find them in the **Transact** workflow, under **Accounting**.

A word you do not know, such as debit, journal or depreciation, is in [Accounting Words](#acc-words).

> **Important:** Most of what is posted in the books cannot be erased. A mistake is corrected with a second
> entry, and both stay. This chapter says, before each button, what it changes and whether it can be undone.
> Practise in **TEST** first: nothing you do there reaches your real books.

Where this chapter says "your accountant", it means the person who answers for the company's accounts: your chief
accountant, or the outside firm that prepares them. If that is you, the decision is yours.

## Where to Begin {#acc-begin}

### Before the First Entry {#acc-begin-setup}

These things are done once, in this order.

1. Your company is registered, with its country and its currency, in
   [Master Data · Corporate Entities](/master/corporate-entities). Praxis then opens its accounting months: the
   twelve months of its first year, and each December the twelve of the next year. Nobody has to create a month.
2. Its bank accounts, cash boxes and Mobile Money wallets exist in
   [Master Data · Treasury](/master/treasury-accounts). Each one gets its own account in the books
   ([Add an Account](#mdm-account-new)).
3. Its tax codes are right, in [Master Data · Tax](/master/tax-jurisdictions). They decide which account
   receives the VAT of an invoice ([Tax](#mdm-tax)).
4. Its accounts are complete, in [Accounting · Chart of Accounts](/accounting/chart-of-accounts). The standard
   OHADA accounts are already there. Add the ones your accountant asks for
   ([Add an Account of Your Own](#acc-coa-new)).
5. Its opening balances are written: what the company owned and owed on the day it starts in Praxis
   ([Write the Opening Balances](#acc-opening)).

### Each Day, Each Month, Each Year {#acc-begin-rhythm}

| When | What the accountant does |
|---|---|
| Each day | Look at [Accounting · Journals](/accounting/journals): the newest entries are first. Check that the invoices, receipts and payments of the day are there. Write by hand only what [Praxis does not write](#acc-by-hand) |
| Each week | Check the bank accounts against their statements, in [Treasury · Reconciliation](/treasury/reconciliation) |
| Each month | Post the month's depreciation ([Post a Month of Depreciation](#acc-asset-depreciate)). Check the trial balance. Work out the month's tax returns ([Tax Center](#acc-tax)). Then, and only then, close the month ([Close a Month](#acc-close)) |
| Each year | Write the year-end entries with your accountant. Work out the tax on the profit. Read the **Compte De Résultat** and the **Bilan** of the whole year, then close the last month |

> **Tip:** Start with one month in **TEST**. Write an entry, find it in the trial balance, reverse it, and look
> at the trial balance again. You will have seen the whole of accounting in ten minutes.

## Who Can Do What {#acc-access}

These are the roles a new company starts with. Your company can change them in
[Control · Roles](/control/roles). A button you may not use is not shown, except **Freeze** and **Close** in
Statements, which everybody sees.

| Role | Journals | Chart of Accounts | Statements | Tax Center | Assets |
|---|---|---|---|---|---|
| Accountant | See, write | See, add, change | See, freeze and close months | See, work out, mark as filed, ask for the payment | See, add, change, post depreciation |
| Finance | See | See, add, change | See | See, work out, mark as filed, ask for the payment | See, add, change, post depreciation |
| Super Admin | See | See, add, change | See | See, work out, mark as filed, ask for the payment | See |
| Management | See | See | See | See | See, dispose of an asset |
| CEO | Everything | Everything | Everything | Everything | Everything |

In a new company, two things are for the CEO alone: **Reverse** on an entry in Journals, and **Approve** on a
tax return. If the accountant must do them, the CEO gives their role the right **Approve** on Journals or on Tax
([Change What a Role Can Do](#ctl-role-access)).

Everybody else, such as Sales or Operations, does not see Accounting at all.

## Accounting Words {#acc-words screen=/accounting/journals}

Each word in one plain sentence. The French words are on the English screens because they are the names the
OHADA rules use.

### The Books {#acc-words-books}

| Word | What it is |
|---|---|
| Account | A drawer with a number, where amounts of one kind are added up: one for the bank, one for fuel, one for each client |
| **Chart of Accounts** | The list of all the accounts, with their numbers |
| SYSCOHADA | The accounting rules and account numbers used in Cameroon and the other OHADA countries |
| Class | The first digit of an account's number. It says what kind of account it is ([The Classes](#acc-coa-classes)) |
| Entry | One event written in the books: a date, a few words, and at least two lines |
| **Debit** and **Credit** | The two sides of an entry. The debit says where the money or the value went, the credit says where it came from. They are not "bad" and "good" |
| Balanced | The debits of an entry add up to the same amount as its credits. Praxis refuses an entry that is not balanced |
| Balance of an account | Everything debited to it, less everything credited to it |
| Journal | A list of entries of one kind, in order of date |
| To post, **Validated** | The entry is written in the books for good, and counts in every statement |
| Draft | Saved, but not in the books: no statement counts it |
| Reversal, contra entry | A second entry, the opposite of the first, that cancels it. Both stay |
| **Source Ref** | The paper behind an entry: an invoice, a receipt, a contract |
| General ledger, **Grand Livre** | All the movements of one account, in order of date, with its balance after each |

### The Five Journals {#acc-words-journals}

| Code | Its name | What is written in it |
|---|---|---|
| VT | Ventes (sales) | The invoices and credit notes you send to clients |
| AC | Achats (purchases) | The invoices of your suppliers |
| BQ | Banque (bank) | Money in and money out |
| PAIE | Paie (pay) | The month's payroll |
| OD | Opérations diverses (other operations) | Everything else: depreciation, tax, corrections. Most entries written by hand go here |

### The Statements {#acc-words-statements}

| Word | What it is |
|---|---|
| **Trial Balance** | The list of every account with its total debit and its total credit. It is the first thing to check |
| **Compte De Résultat** | The income statement: what the company earned and spent, and the profit or the loss |
| Charges | What the company spent: fuel, pay, rent, taxes |
| Produits | What the company earned |
| HAO | "Hors activités ordinaires": what is outside the company's usual work, such as selling a truck |
| Result | The profit, or the loss when it has a minus sign |
| **Bilan** | The balance sheet: what the company owns and what it owes, on one day |
| Actif, shown as Active | What the company owns, and what others owe it |
| Passif | Where that money came from: the owners, the lenders, the suppliers, and the result |
| **Cash Flow** | The money that came in and went out of the bank, cash and Mobile Money accounts |
| Period | One month of the books, such as 2027-03 |
| Close | To lock a month, so that nobody can write in it any more |

### Tax {#acc-words-tax}

| Word | What it is |
|---|---|
| TVA | The French name of VAT, the tax added to a price. You collect it for the State |
| VAT collected | The VAT on the invoices you send. You owe it to the State |
| VAT to recover | The VAT on what you buy. The State lets you take it off what you owe |
| VAT credit | More VAT to recover than collected: nothing to pay that month |
| IS | "Impôt sur les sociétés": the tax on the company's profit |
| Minimum tax | The least the company pays on its turnover, even when it makes a loss |
| Turnover | The total of what the company sold, without VAT |
| Return, or declaration | The form that tells the tax office what you owe for a month or a year |
| To file | To send the return to the tax office |
| WHT | Withholding tax: tax you keep back from a salary or a supplier's invoice, and pay to the State for them |
| CNPS, DIPE | The social security fund, and the monthly form that declares the staff's pay to it |
| DSF | "Déclaration statistique et fiscale": the yearly file of a company's accounts for the tax office |
| PATENTE | The yearly tax for having the right to do business |

### What the Company Owns {#acc-words-assets}

| Word | What it is |
|---|---|
| Asset, or fixed asset | Something the company buys to keep and use for years: a truck, a computer, a building |
| Depreciation | The value an asset loses with time, counted as a cost a little each month |
| Residual value | What the asset will still be worth at the end of its life |
| Net book value | Its cost, less the depreciation already posted: what it is worth in the books today |
| Straight line | The same amount every month |
| Declining balance | More at the beginning, less and less after |
| To dispose of | To take an asset out of the register because it was sold or thrown away |

## What Praxis Writes by Itself {#acc-automatic screen=/accounting/journals}

When somebody finishes one of these tasks, Praxis writes the entry at the same moment and validates it. Do not
write it again by hand: the amount would be counted twice.

| What happened | Where it is done | The entry Praxis writes | Journal |
|---|---|---|---|
| A client's invoice is approved and posted | [Billing · Invoices](/billing/invoices) | Debit the client. Credit the sales, the VAT collected, and the account of the costs paid for the client | VT |
| A credit note is posted | [Billing · Credit Notes](/billing/credit-notes) | The opposite of the invoice | VT |
| A client pays an invoice | [Billing · Invoices](/billing/invoices) | Debit the bank, the cash box or the Mobile Money account. Credit the client | BQ |
| A client pays a deposit | [Billing · Proformas & Deposits](/billing/proformas) | Debit the bank. Credit the client's advances | BQ |
| A deposit is used on an invoice | At once, when the invoice is posted | Debit the client's advances. Credit the client | OD |
| A supplier's invoice is posted | [Payments · Payables](/payments/payables) | Debit the expense and the VAT to recover. Credit the supplier | AC |
| A payment request is paid | [Payments · Payment Requests](/payments/requests) | Debit what was paid for. Credit the account the money left | BQ |
| A cash advance is given, then justified | [Payments · Cash Advances](/payments/advances) | Debit the person who holds the cash. Then the expense takes its place when they bring the receipts | BQ, OD |
| A payroll is validated | [People & HR · Payroll](/hr/payroll) | Debit the pay and the company's contributions. Credit the staff, CNPS and the State | PAIE |
| A transfer between two of your accounts is sent, then received | [Treasury · Transfers](/treasury/transfers) | Two entries, through account 585 | BQ |
| A bank statement line is recorded as a payment or a receipt | [Treasury · Reconciliation](/treasury/reconciliation) | The same as a payment or a receipt | BQ |
| A cash count that found too much money is approved | [Treasury · Reconciliation](/treasury/reconciliation) | Debit the cash box. Credit 758 | OD |
| A loan's money arrives, and its interest each month | [Treasury · Financing](/treasury/financing) | Debit the bank, or the interest. Credit the lender | BQ, OD |

One entry waits for you to press a button: an asset's depreciation. Nobody is reminded, so make it part of
each month ([Post a Month of Depreciation](#acc-asset-depreciate)).

To know whether Praxis has already written something, open [Accounting · Journals](/accounting/journals) and
look at **Source Ref**: an entry Praxis wrote names its paper there.

### What a Person Writes by Hand {#acc-by-hand}

Praxis cannot know these. They are written in [Accounting · Journals](/accounting/journals), with the accounts your
accountant gives you.

| When | What is written |
|---|---|
| On the first day in Praxis | The opening balances ([Write the Opening Balances](#acc-opening)) |
| Each month, once the VAT return is filed | The VAT collected and the VAT to recover are emptied into the VAT to pay ([Clear the Month's VAT](#acc-tax-clear)) |
| At the end of the year | The tax on the profit, and the other year-end entries your accountant asks for |
| When an asset is sold or scrapped | Its exit from the books ([Write the Sale of an Asset](#acc-asset-sale)) |
| When an entry was wrong | Its reversal, then the right one ([Reverse an Entry](#acc-journal-reverse)) |

Two things cannot be written by hand, on purpose:

- money leaving a bank, cash or Mobile Money account. It goes out only with an approved payment request, so
  that nobody spends without an approval. Raise one in [Payments · Payment Requests](/payments/requests);
- an account that is followed file by file: 4731, 4732, 6053, 6321 and the sales accounts 706 and 707 with
  the accounts under them. Each of their lines must name an operations file, and the form in Journals has no
  place for it. Use the invoice, the payment request or the credit note of that file.

## Journals {#acc-journals screen=/accounting/journals}

Journals is the list of every entry in the books, whoever wrote it: Praxis or a person.

| Column | What it shows |
|---|---|
| No. | The entry's number. Each journal starts again from 1 every month, so the same number comes back: to name an entry, give its date and its description too |
| Date | The day the entry counts for, not the day it was typed |
| **Description** | What happened, in a few words |
| **Source Ref** | The paper behind it: an invoice number, a payment request, or what the person typed |
| **Status** | *validated*: it is in the books. *draft*: it is not |
| Actions | **Reverse**, for who has the right |

Above the list, **Entries** counts all of them, and **Validated** those that are in the books. **Sort by** puts
them in another order.

An entry that was reversed carries **Reversed by** and a number. The entry that cancels it carries **Reversal
of** and the number of the first.

> **Important:** The list shows one line for each entry. It does not open, and it does not show the debits and
> the credits. Before you post, keep a copy of your lines: you will need them if the entry is wrong.

### Write an Entry by Hand {#acc-journal-post}

- Who does it: the accountant.
- What it changes: the entry counts at once in the trial balance and in every statement.
- Can it be undone? It cannot be changed or erased, but it can be reversed, then written again
  ([Reverse an Entry](#acc-journal-reverse)).

Before you start, check [What Praxis Writes by Itself](#acc-automatic): if your event is in that table, do not
write it here. Have the paper beside you, and know which accounts to use. If you do not, ask your accountant.

1. Open [Accounting · Journals](/accounting/journals) and press **Post entry**.
2. Fill in the top of the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Entity** | The company whose books you write in | Yes |
   | **Journal** | Type `OD`: it is the one for most entries written by hand ([The Five Journals](#acc-words-journals)). The grey *VT* in the empty box is only an example | Yes |
   | **Entry Date** | The day the event happened. Its month must still be open | Yes |
   | **Source Document Ref** | The number on the paper: a contract, a letter, a receipt | Yes, to post |
   | **Description** | What happened, so that somebody else understands it in a year: *Insurance 2027, first half* | No, but always fill it in |

3. Fill in the lines. On each line, choose the **Account…**, then type the amount under **Debit** or under
   **Credit**, never both. Press **Add line** when you need a third one.
4. Look under the lines. It must say *Balanced*, with the same total after *Dr* (debit) and *Cr* (credit). If
   it says something else, it tells you what to correct.
5. Tick **Validate immediately (locks the entry; otherwise saved as a draft)**. The button now reads
   **Validate & post**.
6. Read the date, the accounts and the amounts once more, then press **Validate & post**.

You have finished when *Entry validated and posted* appears and your entry is in the list with the status
*validated*. Nobody is told and nobody has to approve it. To see its effect, open
[the trial balance](#acc-trial-balance): each account has moved by its amount, on the side you chose.

Found a mistake after you posted? [Reverse the entry](#acc-journal-reverse), then write it again.

> **Important:** Do not save a draft. Without the tick, the button reads **Save draft**, and no screen can open,
> finish or delete that draft afterwards. It changes nothing in the books, but it stays in the list. If you made
> one by mistake, write the entry again with the tick.

An example: a supplier's letter says your company owes them 50 000 XAF of sundry charges. Debit 658 with 50 000,
because the cost goes up. Credit 4011 with 50 000, because you now owe that money.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| A journal entry needs at least two lines. | There is only one line with an amount | Add the other side |
| Out of balance by *amount*. | The debits and the credits are not equal | Find the line that is wrong or missing |
| Line 2: enter a debit OR a credit, not both. | The line has an amount on both sides | Clear one of the two |
| Line 2: choose an account. | The line has an amount and no account | Choose it |
| Account *number* is both debited and credited | The same account is on both sides | Keep one line, with the difference |
| A validated entry requires source_doc_ref | **Source Document Ref** is empty | Type the number of the paper |
| The month of *date* is closed in the books. The next open month starts on *date*. | Nobody can write in that month any more | Use the day it gives, and say the real date in the description |
| The books have no month for *date*. The first open month starts on *date*. | The date is before your books began, or is mistyped | Correct the date |
| Money leaves a bank or cash account only through an approved payment request. Raise one for this payment. | You credited an account of class 5 | Raise a payment request in [Payments · Payment Requests](/payments/requests) |
| Account *number* is followed file by file, and this entry names no operations file. | The account needs a file, and this form cannot name one | Use the document of that file, or ask your accountant for another account |
| Account *number* is a heading, so nothing can be recorded on it. Choose an account under it. | Only the detail accounts take entries | Choose one below it |
| Account *number* is kept in *currency*, so its line must be in *currency* too. | The account is in another currency | Record the money as a receipt, a payment or a transfer |

### Reverse an Entry {#acc-journal-reverse}

- Who does it: in a new company, the CEO alone. If you are the accountant, you do not see the button: give the
  CEO the date, the description, the journal and the number of the entry, and say why.
- What it changes: Praxis writes a second entry with the debits and the credits the other way round. Together
  the two add up to nothing.
- Can it be undone? No: a reversal cannot be reversed, and an entry is reversed only once. If you reverse one by
  mistake, write it again by hand.

First, be sure it is the right way to correct it. An entry Praxis wrote belongs to a paper, and the paper is
what should be corrected:

| The entry came from | Correct it with |
|---|---|
| A client's invoice | A credit note, in [Billing · Credit Notes](/billing/credit-notes) |
| A payroll not paid yet | [Cancel a Validated Payroll](#pay-cancel) |
| A loan's money, recorded by mistake | **Take Back What Was Recorded**, on the loan's page |
| A client's receipt or deposit, or a payment, whose money never moved | **Reverse**, here. The invoice or the bill is owed again |
| An asset's depreciation | **Reverse**, here. But the month stays marked **Posted** on the asset, and cannot be posted again from there: write the right amount by hand |
| A person, in Journals | **Reverse**, here, then write the right entry |

1. Open [Accounting · Journals](/accounting/journals) and find the entry. Check its number, its date and its
   description.
2. Press **Reverse** on its row.
3. Choose the **Reversal Date**. It is today unless you change it, and its month must be open. If the month of the
   mistake is still open, use the same day as the mistake: both then fall in one month, and that month is right.
   If it is closed, use a day of the open month.
4. Type the **Reason**. It is kept, and the people who can open Journals read it in their alert.
5. Press **Reverse entry**.

You have finished when the first entry says **Reversed by** with a number, and a new entry says **Reversal of**.
Everybody who can open Journals is told with the bell. Now write the right entry, if there is one
([Write an Entry by Hand](#acc-journal-post)).

#### Messages When You Reverse

| Message | What it means | What to do |
|---|---|---|
| Entry has already been reversed | Somebody reversed it before you | Nothing. Look for its reversal in the list |
| No permission for MOD-55.approve | Your role may not do it | Ask somebody who has the right |

### Write the Opening Balances {#acc-opening}

The opening balances are what the company owned and owed on the day before it started in Praxis. They come from
the last **Bilan** your accountant made.

- Who does it: the accountant.
- What it changes: every statement after that day starts from these amounts.
- Can it be undone? Only with a reversal, so have your accountant check the lines before you post.

1. Ask your accountant for the list of accounts with their balances. The debits and the credits must add up to
   the same amount.
2. Add the accounts that are missing, such as the capital
   ([Add an Account of Your Own](#acc-coa-new)).
3. Press **Post entry** in [Accounting · Journals](/accounting/journals). Use the journal OD and the first day of
   your first month in Praxis.
4. Put one line for each account: what the company owns under **Debit**, what it owes under **Credit**.
5. Tick the box to validate, check the totals, then press **Validate & post**.

Be careful with the bank and the cash. Their opening amount can be in two places, and the two do not do the same
thing:

| Where it is written | Accounts, transfers and payments count it | Statements and bank reconciliation count it |
|---|---|---|
| **Opening Balance**, on the account's page in Master Data | Yes | No |
| A line of the opening entry, in Journals | Yes | Yes |

Written in both places, it is counted twice on [Treasury · Accounts](/treasury/accounts). Ask your accountant
which one your company uses, and keep to it.

## Chart of Accounts {#acc-coa screen=/accounting/chart-of-accounts}

The Chart of Accounts is the list of every account your company can write in. It comes with the standard
SYSCOHADA accounts, and Praxis adds one when you create a bank account, a client or a supplier that needs its own.

| Part of the page | What it is for |
|---|---|
| **All Accounts** | Every account |
| **Postable** | Only the accounts that can take entries. The others are headings that group them |
| **Ask for a File** | Only the accounts whose entries must name an operations file |
| **Class** | One class at a time |
| **Search accounts** | Type a number or a word: `fuel` or `6053` |
| **Columns** | Choose which columns you see |
| **Normal Balance** | The side on which the account normally grows: **Debit** for what you own and spend, **Credit** for what you owe and earn |

Press an account to open it. Tick some accounts, then press **Export Selected**, to get them in a file for Excel.

### The Classes {#acc-coa-classes}

The first digit says what kind of account it is.

| Class | What is in it | Example |
|---|---|---|
| 1 | Money put in for a long time: the owners' capital, the loans | 162, bank loans |
| 2 | What the company buys to keep | 2451, transport vehicles |
| 3 | Stock: goods and supplies | 331, consumables |
| 4 | What others owe you and what you owe them: clients, suppliers, staff, the State | 4111, clients. 4011, suppliers |
| 5 | Money: bank, cash, Mobile Money | 5211, main bank account |
| 6 | What you spend | 6053, fuel |
| 7 | What you earn | 7062, transit commission |
| 8 | What is outside the usual work, and the tax on the profit | 891, tax on the profit |

### Add an Account of Your Own {#acc-coa-new needs="MOD-06 create"}

- What it changes: nothing in the books: a new account is empty.
- Can it be undone? No button deletes an account, so check its number before you create it. Its name can be
  corrected at any time.

Do not create the account of a bank, a cash box, a client or a supplier here. Create the bank account, the client or
the supplier in Master Data, and its account comes with it.

1. Open [Accounting · Chart of Accounts](/accounting/chart-of-accounts). Search for the account first: it may
   already exist under another name.
2. Press **New Account**.
3. Fill in the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Code** | Its number. It begins with the number of the account above it: 6384 goes under 638 | Yes |
   | **Parent Code** | The number of the account above it, which must exist | No, but give it |
   | **Label (FR)** | Its name in French | Yes |
   | **Label (EN)** | Its name in English | No |
   | **Class** | The first digit of its number | Yes |
   | **Normal Balance** | **Debit** or **Credit**: take the same as the account above it | Yes |
   | **Entries can be written on it** | Leave it ticked for an account you will use | |
   | **It asks for an operations file** | Tick it only if each entry must name a file. An entry written by hand can then no longer use this account | |

4. Press **Create Account**.

You have finished when the account is in the list, and in the **Account…** box of Journals.

> **Important:** When you put an account under another, the one above becomes a heading: no more entries can be
> written on it. Do not open an account under one you still use, such as 6051, unless that is what you want.

### Change an Account {#acc-coa-edit needs="MOD-06 edit"}

1. Press the account in the list.
2. Correct its names, or whether it asks for a file.
3. Press **Save Changes**.

The standard accounts that came with Praxis keep their number, their class and their side: a change to those is not
kept, and no message says so. Your own accounts can be changed fully.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Account *number* already exists | Somebody created it before | Search for it, and use it |
| Parent account *number* not found | There is no account with that number | Correct **Parent Code**, or create that one first |
| An account with accounts under it cannot be postable | It is a heading | Write on one of the accounts under it |

## Statements {#acc-statements screen=/accounting/statements}

Statements turns the entries into the papers a manager, a bank or an accountant reads. You do not write anything
here: when a figure is wrong, the entry behind it is wrong, and that is what you correct.

Every figure comes from the validated entries in Journals, in francs. Drafts are never counted.

### Choose What to Look At {#acc-statements-filter}

The same boxes are above each statement:

| Box | What it does |
|---|---|
| **Entity** | One company, or *All entities* to add them together |
| **Period** | One month, or *All periods* |
| **From** and **To** | Any two days. Leave **From** empty to count since the beginning |
| **Apply** | Nothing changes until you press it |
| **Clear** | Puts everything back. It is shown only after **Apply** |

If your group has several companies, always choose the **Entity** first. The list of periods has one line for
each company's month, and does not say whose it is until you do.

### Trial Balance {#acc-trial-balance}

It lists every account that moved, with its total **Debit** and its total **Credit**. It shows the accounts'
numbers only: look a number up in [Chart of Accounts](#acc-coa). An entry and its reversal are both counted, so an
account can show a large amount on each side: what matters is the difference between the two.

How to check it. Under the list, the two totals must be the same, and *Balanced* must say *Yes*. That proves
that nothing is missing on one side. It does not prove that the right accounts were used. Look at these:

| Account | What its balance should be |
|---|---|
| The accounts beginning with 4111 | What your clients still owe, as in [Billing · Ageing](/billing/invoices?view=ageing) |
| The accounts beginning with 4011 | What you still owe your suppliers, as in [Payments · Payables](/payments/payables) |
| The accounts beginning with 52, 538 and 57 | What is in the bank, in Mobile Money and in cash ([Treasury · Accounts](/treasury/accounts)) |
| 422 | Nothing, once everybody has been paid |
| 5811 | The cash advances not justified yet |
| 585 | Nothing, once every transfer has arrived |

To get an account's balance, take its **Credit** away from its **Debit**. For a client, a supplier or a tax, a
balance on the other side is normal only when somebody paid too much.

When one does not agree, look for an entry by hand that did what Praxis had already done, an entry in the wrong
month, or an opening balance written twice. Then [reverse](#acc-journal-reverse) the wrong one.

### Compte De Résultat {#acc-income}

It answers one question: did the company make money in this period?

| Line | What it is | Where it comes from |
|---|---|---|
| Charges | What was spent | The accounts of class 6, and those of class 8 that are costs |
| Produits | What was earned | The accounts of class 7, and those of class 8 that are income |
| Hao net | What the unusual operations brought in | Class 8 alone. It is already inside the two lines above |
| Result | Produits less charges | A minus sign means a loss |

To know whether the company made money this year, choose the **Entity**, leave **Period** on *All periods*, put 1 January
in **From** and today in **To**, press **Apply** and read *Result*. It is right only if every month of the year is
complete: the payroll, the suppliers' bills and the depreciation.

How to check it. Choose the same month twice, this year and last year, and ask why each line changed. A month
with no fuel, no pay or no depreciation is a month where something is not written yet.

When it looks wrong, a profit that is too high usually means that a supplier's invoice, the payroll or the
depreciation is missing. What you pay for a client and bill back at cost is in neither line: it is not your cost,
nor your income.

### Bilan {#acc-bilan}

It shows what the company owns and what it owes, on one day.

| Line | What it is |
|---|---|
| Active | The accounts of classes 1 to 5 whose balance is on the debit side: what the company owns and is owed |
| Passif | Those whose balance is on the credit side: what it owes, with the result added |
| Result | The same as in the **Compte De Résultat** |
| Balanced | *Yes* when the two sides are equal |

> **Important:** Leave **Period** on *All periods* and **From** empty, and put the day you want in **To**. If you
> choose one month, you see only what moved in that month, and not what the company owns.

How to check it. *Balanced* must say *Yes*. Then compare it with the last bilan your accountant made: the
difference must be explained by what happened since. Two checks tell you whether something is missing:

- the money. Add up the accounts on [Treasury · Accounts](/treasury/accounts). If that is more than what the accounts
  beginning with 5 hold in the trial balance, an opening amount was never written in Journals, and the bilan is too low
  ([Write the Opening Balances](#acc-opening));
- the assets. Look at **Acquisition Cost** in [Accounting · Assets](/accounting/assets). If it is more than what the
  accounts beginning with 2 hold, some assets are in the register and not in the books. Tell your accountant.

### Grand Livre {#acc-ledger}

The Grand Livre is meant to show the movements of one account, one by one. Today the screen has no box to choose the
account, so it always says *No rows*. Nothing is wrong with your books.

Until it has one, use these:

| To see the movements of | Open |
|---|---|
| A bank, cash or Mobile Money account | Its page in [Master Data · Treasury](/master/treasury-accounts), then its statement ([A Treasury Account's Page](#mdm-account-page)) |
| A client | Their invoices and receipts in [Billing · Invoices](/billing/invoices) |
| A supplier | Their bills in [Payments · Payables](/payments/payables) |
| Another account | The **Trial Balance**, one month after the other, until you find the month that moved |

### Cash Flow {#acc-cashflow}

It shows the money that really moved: the accounts of class 5, which are the bank, the cash and Mobile Money.

| Line | What it is |
|---|---|
| Opening cash | What there was on the day before **From** |
| Inflows, Outflows | What came in, and what went out |
| Operating | The money of the daily work: clients, suppliers, staff, taxes |
| Investing | The money of the assets: a truck bought or sold |
| Financing | The money of the owners and the lenders |
| Net change | The three lines above, added up |
| Closing cash | What there was on the last day |
| Outflow lines | The money that left for good, without the transfers between your own accounts |

> **Important:** Always choose a **Period**, or fill in **From**. With both empty, *Opening cash* already holds the
> whole balance, and *Closing cash* counts the same money twice.

How to check it. Opening cash plus net change must give closing cash. Closing cash must be the money on
[Treasury · Accounts](/treasury/accounts) on that day, when the opening amounts were written in Journals. An
**Opening Balance** typed on the account's page is not counted here.

### Notes {#acc-notes}

Notes puts the headline figures together, with the balance of each class. Your accountant uses it to begin the notes
that go with the yearly accounts. A minus sign means the balance is on the credit side.

How to check it. *Total active* and *Total passif* are those of the **Bilan**, and *Result* that of the **Compte
De Résultat**, for the same dates.

## Close a Month {#acc-close screen=/accounting/statements needs="MOD-59 view"}

To close a month is to say: this month is right, and nobody changes it any more. You close it once its tax returns
are made and its bank accounts agree.

| Status | What it means | What can be done |
|---|---|---|
| OPEN | Entries can be written in it | **Freeze** or **Close** |
| FROZEN | No entry at all, by a person or by Praxis | **Close** |
| CLOSED | The same, for good. The line says *locked* | Nothing |

> **Important:** No button opens a month again, whether it was frozen or closed. After **Freeze** you cannot even
> correct a mistake in it. Do everything on the list below first.

### Before You Close {#acc-close-check}

Check these for the month, in this order, and for each of your companies. The accountant cannot open every screen:
when one is not in your access, ask the person in the last column.

| Check | Where | It is done when | If you cannot open it |
|---|---|---|---|
| The clients' invoices and credit notes | [Billing · Invoices](/billing/invoices) | None dated in the month is still a draft | Finance |
| The suppliers' bills | [Payments · Payables](/payments/payables) | Every bill received for the month is there and posted. Ask the people who buy whether they still hold one | Finance |
| The payroll | [People & HR · Payroll](/hr/payroll), or an entry of the journal PAIE dated in the month in [Journals](/accounting/journals) | The month's payroll is validated | HR |
| The transfers | [Treasury · Transfers](/treasury/transfers) | Nothing is left under **In Transit** | Finance |
| The bank and Mobile Money accounts | [Treasury · Reconciliation](/treasury/reconciliation) | **Last Reconciled** shows the last day of the month. *Never* means that nobody has checked it, even when nothing is waiting ([Reconcile a Bank Account](#tre-recon-bank)) | Finance |
| The cash boxes | The same screen | A count was made and approved at the end of the month ([Count a Cash Box](#tre-count)) | Finance |
| The depreciation | [Accounting · Assets](/accounting/assets) | On the page of each asset in use, the month says **Posted** | Finance |
| The tax returns | [Accounting · Tax Center](/accounting/tax?tab=declarations) | There is one for each tax your company declares for a month, and its amount was checked. Your tax adviser gives you the list | Finance |
| The VAT | [Statements](/accounting/statements), **Trial Balance** | The accounts beginning with 443 and 445 come to zero ([Clear the Month's VAT](#acc-tax-clear)) | Finance |
| The whole | The same screen | The trial balance is balanced, and the **Compte De Résultat** makes sense: no cost you expect is missing | Finance |

If one is not done, do not close. Nothing in Praxis obliges you to close a month on a given day.

Praxis checks one thing only: that the debits of the month equal its credits. Everything else is for you to check.

### Freeze a Month {#acc-freeze}

- Who does it: the accountant.
- What it changes: nobody can write in the month any more. No figure changes.
- Can it be undone? No.

Freezing is useful when the accountant has finished and somebody else must read the figures before the last
step: they cannot move while that person reads. If nobody has to read them, go straight to **Close**.

1. Open [Accounting · Statements](/accounting/statements), then **Periods / Close**.
2. Find the month, and check its dates. If your group has several companies, the same month is there once for
   each, and the line does not say whose it is. Press on neither until the checks are finished for every company, then
   do all those lines on the same day.
3. Press **Freeze**, then **Freeze period**.

You have finished when the line says *FROZEN*.

### Close It {#acc-close-do}

- Who does it: the accountant.
- What it changes: the month is locked for good. No figure changes.
- Can it be undone? No. A mistake found later is corrected with an entry in the next open month.

1. In **Periods / Close**, find the month and check its dates. With several companies, do as for
   [Freeze a Month](#acc-freeze): every company checked first, then all the lines of that month.
2. Press **Close**, then **Close period**.

You have finished when the line says *CLOSED* and *locked*. Everybody who can open Statements is told with the
bell. They receive the same alert when a month is only frozen.

### What Happens to Somebody Who Still Writes in It {#acc-close-late}

Nothing is lost, and nothing goes in. Praxis refuses, gives the first day that is still open, and the person
chooses it:

| Who | What they see | What to do |
|---|---|---|
| Somebody who posts an invoice, a bill, a receipt, a payment or an entry dated in that month | The month of *date* is closed in the books. The next open month starts on *date*. | Use the day it gives. Write the real date in the description or in the notes |
| Somebody who posts depreciation for that month | Depreciation for *month* could not be posted to the general ledger, then the same words | Write the amount by hand, in the next open month |
| Somebody who validates that month's payroll | The payroll could not be posted: *month* is closed in the books. | Tell the accountant before you do anything: a payroll is posted in its own month |

To correct a mistake in a closed month, [reverse the entry](#acc-journal-reverse) with a day of the open month,
then write the right one on that same day.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Period is already closed | Somebody closed it before you | Nothing |
| trial balance not balanced | The debits and the credits of the month differ | Do not go on. Tell your administrator: Praxis refuses entries that do not balance, so this should not happen |
| No permission for MOD-59.edit | You may read the statements, not close a month | Ask the accountant |
| No accounting periods | Your company has no months yet | Tell your administrator |

## Tax Center {#acc-tax screen=/accounting/tax}

Tax Center works out what your company owes in tax from the books, has somebody approve it, and keeps the proof
that it was filed and paid.

> **Important:** Praxis sends nothing to the tax office. You file on the tax office's own portal, then you tell
> Praxis that it is done. Praxis gives no advice either: your accountant confirms each figure before you file
> it.

| Tab | What it is for |
|---|---|
| **TVA Return** | Look at the VAT of any dates. Nothing is saved |
| **Corporate Tax** | Look at the tax on the profit, for any dates. Nothing is saved |
| **Declarations / Filing** | Make a return, approve it, mark it as filed, ask for its payment |

### Look at the VAT {#acc-tax-vat}

1. Open [Accounting · Tax Center](/accounting/tax).
2. Choose the **Entity**.
3. Fill in **From** and **To**: the first and the last day of the month.
4. Press **Apply**.

> **Important:** Fill in the two dates. **Period Code** changes nothing on this tab and on **Corporate Tax**:
> with the code alone, you see the VAT of every month added together.

| Line | What it is | Where it comes from |
|---|---|---|
| **VAT Collected** | The VAT on your sales | The accounts beginning with 443 |
| **VAT to Recover** | The VAT on your purchases | The accounts beginning with 445 |
| **Difference** | The first less the second | |
| **VAT to Pay** | What you owe, when the difference is above zero | |
| **VAT Credit** | What the State owes you, when it is below zero | |

How to check it. In the **Trial Balance**, for the same company and the same dates, add up the 443 accounts and
the 445 accounts: you must find the same figures. Then look at the papers:

- is every invoice of the month posted? One that is still a draft is not counted;
- does each supplier's bill have its VAT, and did the supplier give a proper invoice?
- did you have a VAT credit last month? Praxis does not bring it forward: the figure is for these dates only.
  Take the credit off yourself, with your accountant.

### Look at the Tax on the Profit {#acc-tax-is}

The **Corporate Tax** tab works out two taxes and keeps the higher one.

| Line | What it is |
|---|---|
| **Taxable Profit** | The result of the **Compte De Résultat**, or zero when it is a loss |
| **Turnover** | The sales: the accounts beginning with 70 |
| **Tax on the Profit** | The profit multiplied by the tax rate |
| **Minimum Tax** | The turnover multiplied by the minimum rate |
| **Tax to Pay** | The higher of the two |
| **Worked Out On** | Which of the two it is |

Fill in **From** and **To** here too. The profit in the books is not always the profit the tax office accepts:
your accountant adds and takes off what the law asks for. Use this figure to prepare, not to file as it is.

### Make a Return {#acc-tax-new}

- Who does it: the accountant or Finance.
- What it changes: nothing in the books. Praxis reads the entries, works out the amount and keeps it.
- Can it be undone? A return cannot be deleted, but it can be worked out again until it is filed.

1. Check that the month is complete: every invoice, bill and payroll is posted.
2. In [Accounting · Tax Center](/accounting/tax?tab=declarations), press **New Return**.
3. Fill in the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Entity** | The company the return is for | Yes, if you have several |
   | **Return Type** | The tax (see the table below) | Yes |
   | **Period** | `2027-01` for a month, `2027` for a year | Yes |
   | **Due On** | The last day to file it | No, but it helps you to see what comes first |
   | **From**, **To** | Leave them empty: Praxis takes the whole period | No |

4. Press **Work Out the Return**.

You have finished when the return is in the list, with its amount and the status **Computed**. Whoever may
approve it is told and finds it in [Control · Approvals](/control/approvals): the CEO, in a new company. You are
told when it is approved.

| Return Type | For | Where the amount comes from |
|---|---|---|
| TVA | A month | **VAT to Pay** |
| IS or MIN_TAX | A year, or the month of an instalment | **Tax to Pay**. The two give the same amount: make one of them, never both |
| WHT | A month | The tax kept back on salaries and suppliers: the accounts beginning with 447 |
| CNPS or DIPE | A month | The contributions in that month's payroll, the person's part and the company's. The two give the same amount: make one of them, never both |
| DSF | A year | No amount: it is a file of accounts, not a payment |
| PATENTE | A year | No amount. Pay it with a payment request of your own, in [Payments · Payment Requests](/payments/requests) |

> **Important:** Check a WHT return by hand. When the tax of the month before was paid during this month, Praxis
> takes that payment off, and the amount is too low. In the **Trial Balance**, for the same dates, the right
> amount is the **Credit** column of the accounts beginning with 447.

How to check a return. Work out the same dates in **TVA Return** or **Corporate Tax**, or in the **Trial
Balance**. For CNPS, compare it with **Who Is Owed What** on the payroll's page.

If the amount is wrong, correct the books first: a missing invoice, a wrong entry. Then make the return again
with the same company, tax and period: it takes the place of the first. If it was already approved, Praxis asks
**Work Out This Return Again?** Choose **Work It Out Again** to lose the approval and ask for it again, or
**Keep the Approved One**.

### Approve a Return {#acc-tax-approve}

- Who does it: in a new company, the CEO alone.
- What it changes: nothing in the books. The return can now be filed and paid.
- Can it be undone? Yes, until it is filed: it is worked out again, and its approval is lost.

1. Open the return from the bell, from [Control · Approvals](/control/approvals), or in
   [Accounting · Tax Center](/accounting/tax?tab=declarations) with **To Approve**.
2. Check the company, the tax, the period and the amount with the person who made it.
3. Press **Approve** on its row, then **Approve** again. If you came through [Control · Approvals](/control/approvals), press
   **Open to Answer** first: it brings you to the return.

Its status is now **Approved**, and the person who made it is told. They file it.

There is no button to refuse a return: if it is wrong, do not approve it, and tell them what to correct.

### File It and Mark It as Filed {#acc-tax-file}

- Who does it: the accountant or Finance, once the return is approved.
- What it changes: nothing in the books: it only records that the return was sent.
- Can it be undone? No. A filed return cannot be worked out again, and no button takes the word "filed" back.
  File on the tax office's portal first, and press the button only when you have the receipt.

1. File the return on the tax office's own portal. Note the number of the receipt.
2. In [Accounting · Tax Center](/accounting/tax?tab=declarations), press **To File**, then **Mark as Filed** on
   its row.
3. Type the receipt's number in **Filing Reference**.
4. Press **Mark as Filed**.

You have finished when its status is **Filed**. The return stays in the list, under **Filed**.

If you marked one as filed by mistake, or if the tax office asks for a correction, Praxis cannot change that
return. Keep the correction with your papers, write the difference by hand with your accountant, and tell
whoever looks after Praxis in your company.

### Ask for Its Payment {#acc-tax-pay}

- Who does it: the accountant or Finance.
- What it changes: a payment request is made. Nothing leaves the bank and nothing is written in the books until
  it is approved and paid.
- Can it be undone? Yes, until it is paid: the request can be rejected, and you can ask again.

1. Mark the return as filed first. Once it is paid, its filing number can no longer be added.
2. On its row, press the three dots, then **Request Payment**.
3. Read the amount, then confirm.

| Next | Who | Where they find it |
|---|---|---|
| The request is checked | The first person in your approval chain for payment requests: your line manager, in a new company | [Control · Approvals](/control/approvals), and their bell |
| It is approved | The next person in the chain: the CEO, in a new company. If the CEO is also the first person, they answer twice | The same place |
| It is paid, and the bank is chosen | Whoever may pay in your company: the CEO alone, in a new company | [Payments · Payment Requests](/payments/requests) |

When it is paid, the return says **Paid**, and Praxis writes the entry: debit what you owed the State, credit
the bank. For VAT, that is account 4441. To follow it, press the three dots, then **Open the Payment Request**.

### Clear the Month's VAT {#acc-tax-clear}

Praxis does not write this entry. Without it, the accounts of VAT collected and VAT to recover go on growing,
and 4441 shows a payment with nothing behind it.

- Who does it: the accountant.
- What it changes: the month's VAT accounts go back to zero, and what you owe is in one account, 4441.
- Can it be undone? With a reversal.

1. Make the month's VAT return, and check it. Do this entry only after: it empties the accounts the return reads.
2. In the **Trial Balance** of the month, note the balance of each account beginning with 443 and with 445.
3. In [Accounting · Journals](/accounting/journals), press **Post entry**: journal OD, the last day of that same
   month, and the return as the source, such as `TVA 2027-01`.
4. **Debit** each 443 account with its balance. **Credit** each 445 account with its balance. **Credit** 4441
   with the difference, which is the **VAT to Pay** of the return. If you have a VAT credit, **Debit** 4449
   instead.
5. Tick the box to validate, then press **Validate & post**.

You have finished when the 443 and 445 accounts add up to zero in the trial balance of that month. **TVA Return** now
shows zero for that month too: that is normal. The amount you declared stays on the return, in
**Declarations / Filing**.

> **Important:** Date it in the month of the return, not in the next month. Dated in the next month, it would
> make the next month's VAT too low. Ask your accountant to confirm the accounts the first time.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Write a month, 2026-06, or a year, 2026. | The period is not written the way Praxis reads it | Type the year, a dash, and the month in two digits |
| Choose the company this return is for. | You have several companies | Choose one |
| **A Tax Is Declared and Paid Once** | Another return already covers this tax and this period | Press **Open That Return**, and go on with that one |
| This return is already filed. It cannot be worked out again. | It was sent to the tax office | See [File It and Mark It as Filed](#acc-tax-file) |
| This return is already paid. It cannot be worked out again. | It was filed or paid, and the money has left | The same |
| This return is being paid with payment request *number*. Reject that request first. | Its payment is already asked for, with the old amount | Have the request rejected, then work the return out again |
| This return is being paid with payment request *number*, and part of it is paid already. | Money has already gone out | Have the request settled at what was paid, then work the return out again |
| This declaration has no amount due. Enter the amount to pay | Nothing is owed, or the return has no amount, as for a DSF | There is nothing to pay from here |
| No returns yet | Nobody has made one | Press **New Return** |

## Assets {#acc-assets screen=/accounting/assets}

Assets is the register of what the company buys to keep: trucks, computers, furniture, buildings. For each one
it says what it cost, what it is worth today, and how much of it is counted as a cost each month.

| Part of the page | What it shows |
|---|---|
| **All Assets**, **In Use**, **Disposed** | How many there are. Press one to see only those |
| **Acquisition Cost** | What the assets in the list cost together |
| **Search assets** | Type a name or a tag |
| The list | Press a line to open the asset's page |

An asset's page shows:

| Part | What it shows |
|---|---|
| The sentence at the top | Where it stands: in use, fully depreciated, or out of the register |
| **Depreciation Posted** | What is already counted as a cost in the books |
| **Net Book Value** | **Acquisition Cost** less **Depreciation Posted** |
| **Asset Details** | How its depreciation is worked out |
| **Depreciation Schedule** | Every month of its life, with the amount, and **Posted** or **To Post** |
| **Payment Request** | The request that pays for it, when there is one |

### Register an Asset {#acc-asset-new needs="MOD-54 create"}

- What it changes: nothing in the books. It opens the asset's page and works out its depreciation, month by
  month. The cost reaches the books when it is paid.
- Can it be undone? No button deletes an asset, and its cost, its method, its life and its date do not change
  afterwards. Have the invoice beside you, and read the form twice.

1. Open [Accounting · Assets](/accounting/assets) and press **New Asset**.
2. Fill in the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Company** | The company that owns it | Yes |
   | **Tag** | The number on its label, or its number plate | No |
   | **Asset** | What it is: *Pick-up truck* | Yes |
   | **Acquisition Cost** | What it cost, in francs. Ask your accountant whether the VAT is part of it | Yes |
   | **Residual Value** | What it will still be worth at the end. Empty is nothing | No |
   | **Depreciation Method** | **Straight Line** is the same amount each month. **Declining Balance** is more at the beginning | Yes |
   | **Useful Life (Months)** | How long you will use it: `48` for four years. Your accountant gives it | Yes |
   | **Acquired On** | The day you got it. Its depreciation starts with that month, counted whole | Yes |
   | **Asset Account** | The account of class 2 it is kept in: 2451 for a truck or a van. The list may show the number without a name: look it up in [Chart of Accounts](#acc-coa) | For its payment |
   | **Depreciation Account** | The account of class 28 where its depreciation adds up. Left empty, it is 2845, which is for vehicles | No |

3. Press **Save**.

You have finished when the asset's page opens, with its **Depreciation Schedule**. Nobody is told.

> **Tip:** For something that is not a vehicle, ask your accountant for its account of class 28, and
> [add it to the chart](#acc-coa-new) if it is missing.

### Pay for an Asset {#acc-asset-pay}

- Who does it: the accountant or Finance.
- What it changes: a payment request is made. The books change when it is paid: debit the **Asset Account**,
  credit the bank.
- Can it be undone? Until it is paid, the request can be rejected.

Pay it one way only. If the supplier's invoice was entered in [Payments · Payables](/payments/payables), pay
that invoice there, and do not press this button: the asset would be paid twice. If it was paid before you used Praxis,
nothing is to be paid: its cost belongs to the [opening balances](#acc-opening).

1. Open the asset's page.
2. Press the three dots, then **Request Payment**.
3. Read the amount, then confirm.

The request goes to the same people as every payment request:

1. It is checked, then approved, in [Control · Approvals](/control/approvals): by your line manager, then by the CEO, in a
   new company.
2. It is paid in [Payments · Payment Requests](/payments/requests), by whoever may pay: the CEO alone, in a new company.
   They press **Disburse**, and choose the bank account and the day.
3. The request then asks for its proof. Attach the supplier's receipt or invoice there with **Justify**.

You can follow it from the **Payment Request** part of the asset's page, which says whom it waits for.

### Post a Month of Depreciation {#acc-asset-depreciate}

- Who does it: the accountant or Finance.
- What it changes: one month of the asset's cost is counted in the books: debit 6813, credit its depreciation
  account, in the journal OD, on the last day of that month. The profit goes down by that amount.
- Can it be undone? Each month is posted once. The entry can be reversed in Journals, but the month stays marked
  **Posted** here.

Do it every month, before you close the month, for each asset that is in use.

1. Open the asset from [Accounting · Assets](/accounting/assets).
2. Press **Post Depreciation**. The first month that is not posted is chosen: post them in order.
3. Read the amount and the accounts, then press **Post Depreciation**.

You have finished when the month says **Posted** in the **Depreciation Schedule**, and **Net Book Value** has
gone down. **Open the Entry** opens Journals, where the entry is in the list. Then do the next asset.

If an asset was bought long ago, post its past months first. A month before your books began, or one that is
closed, cannot be posted: ask your accountant to put that part in the opening balances.

### Dispose of an Asset {#acc-asset-dispose}

- Who does it: in a new company, Management or the CEO. The accountant does not see the button: they ask one of
  them.
- What it changes: the asset leaves the register for good, and no more depreciation can be posted for it.
  Nothing is written in the books: that is the next task.
- Can it be undone? No. If the sale falls through afterwards, the asset has to be registered again as a new one.

Before you press:

- the depreciation is posted up to the month of the sale. What is not posted can no longer be;
- the money of the sale has come in, or you have the signed paper;
- you have noted the three amounts at the top of the page: **Acquisition Cost**, **Depreciation Posted** and
  **Net Book Value**.

1. Open the asset's page and press the three dots, then **Dispose**.
2. Choose the day in **Disposed On**.
3. Type the price in **Sold For**. Leave it empty if the asset was thrown away.
4. Read the gain or the loss, and note it: the page does not show it afterwards. It is the price less the
   **Net Book Value**.
5. Press **Dispose**.

You have finished when the asset says **Disposed**. Everybody who can open Assets is told. Tell the accountant the day, the price
and the gain or the loss: they now [write the sale](#acc-asset-sale). The months after the sale may still say **To Post**
on the page. Leave them.

### Write the Sale of an Asset {#acc-asset-sale}

- Who does it: the accountant, once the asset is disposed of.

First, somebody has taken the asset out of the register ([Dispose of an Asset](#acc-asset-dispose)). The register has let
it go, but the books still hold it. Two entries in [Accounting ·
Journals](/accounting/journals) put this right, both in the journal OD and on the day of the sale. Your
accountant confirms the accounts. These are the ones in the chart Praxis gives you:

| Entry | Debit | Credit |
|---|---|---|
| The asset leaves the books | Its depreciation account, such as 2845, with the **Depreciation Posted**. Then 812, with the **Net Book Value** | Its **Asset Account**, such as 2451, with the **Acquisition Cost** |
| The price is earned | The bank account the money reached, with the price. Or 485, if the buyer has not paid yet | 822, with the price |

An example: a truck that cost 12 000 000 XAF, with 9 000 000 of depreciation posted, is sold for 4 000 000. The
first entry debits 2845 with 9 000 000 and 812 with 3 000 000, and credits 2451 with 12 000 000. The second
debits the bank and credits 822 with 4 000 000. The gain is 1 000 000. If the sale carries VAT, the second entry has a third
line: ask your accountant which account it goes to. In **Source Document Ref**, type the number of the sale's paper.

You have finished when, in the **Trial Balance**, nothing is left of the asset in its two accounts, and Hao
net in the **Compte De Résultat** is the gain or the loss that was read when the asset was
disposed of.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Give the asset its account before paying for it | Its **Asset Account** is empty | Press the three dots, edit the asset, and give it its account of class 2 |
| This month was already posted. | Somebody posted it before you | Nothing. Go on with the next month |
| Depreciation for *month* could not be posted to the general ledger | The books refused. The words after it say why, most often that the month is closed | Do what the words say |
| Asset already disposed | It has already left the register | Nothing |
| No assets yet | Nothing is registered | Press **New Asset** |

#### Related

- [Treasury, Currencies and Tax](#mdm-treasury)
- [Payroll](#pay-payroll)
- [Updating Rates for a New Finance Law](#rates-where)
- [Approvals](#ctl-approvals)
- [Change What a Role Can Do](#ctl-role-access)
