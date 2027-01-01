---
title: Master Data · Treasury, Currencies and Tax
area: master
summary: Keep your bank, cash and Mobile Money accounts, their signatories and papers; the currencies you trade in and their exchange rates; and the tax jurisdictions and codes your documents post with.
covers: client/src/features/master/treasury, client/src/features/settings/currencies.tsx, client/src/features/settings/tax-jurisdictions.tsx, client/src/features/settings/tax-codes.ts, src/modules/master/treasury_account, src/modules/master/treasury_category, src/modules/master/treasury-360.service.js, src/modules/master/currency, src/modules/master/tax_jurisdiction
---

Three sections of Master Data hold your company's money settings. **Treasury** holds the accounts money
goes in and out of: bank accounts, cash boxes, petty cash and Mobile Money wallets. **Currencies** holds the
currencies you invoice and pay in, and their exchange rates against your base currency. **Tax** holds the
tax codes your invoices, purchases and payroll post with, by country.

Each treasury account has its own account in the books, created with it. Its balance, its statement and
its reconciliation all read the same figures, so there is nothing to keep in step by hand. In LIVE, the
changes that matter on a treasury account wait for someone to approve them. In TEST everything applies at
once, so you can practise.

## Who Can Do What {#mdm-access}

What you can do on these screens depends on your role. These are the roles a new company starts with;
your administrator can change them in [Control · Roles](/control/roles).

| Role | Treasury | Currencies | Tax |
|---|---|---|---|
| Super Admin, Accountant | See, add, change | See, add, change, delete | See, add, change |
| Finance | See, add, change | See, add, change | See, add, change |
| Management | See | See | See |
| Operations, Sales | Pick an account on a form only | Nothing | Nothing |
| CEO | Everything | Everything | Everything |

A button you cannot use is not drawn. Operations and Sales can choose a treasury account where a form asks
for one, such as a receipt, but cannot open the Treasury screen, its balances, statements, signatories or
papers.

Who approves a change to a treasury account is not a role. It is your company's approval chain for
Treasury, in [Control · Approval Chains](/control/approval-chains): the CEO, until your company changes it
([Treasury Changes That Wait for Approval](#mdm-approvals)).

## Treasury {#mdm-treasury screen=/master/treasury-accounts needs="MOD-09 edit or MOD-55 view"}

Treasury lists every bank, cash and Mobile Money account, with the selected one's page beside the list.

![The Treasury list and an account's page](shot:mdm-treasury)

| Part | What it shows |
|---|---|
| The categories | One chip per category, with how many accounts it holds: Bank, Cash, MTN Mobile Money, Orange Money, Petty Cash, and any your company added. Press one to show only its accounts |
| **New Category** | Adds a category of your own ([Add a Category](#mdm-category)) |
| The search box | Finds an account by its label, bank, IBAN or Mobile Money number |
| **Sort by** | Sorts the list another way, such as by name or by its last change. It opens with the primary account first |
| The list | Every account, with its category, its account in the books and its currency. In grey, the day it was last changed. **Primary** marks the account a category defaults to, and **Verified** or **Unverified** says whether its details were checked against the bank's letter |
| **New Account** | Opens the form to add an account ([Add an Account](#mdm-account-new)) |
| The page | The selected account's page ([A Treasury Account's Page](#mdm-account-page)) |

A link to an account from anywhere else, such as Ctrl+K or an approval, opens this screen on that account.

On a phone, the list fills the screen. Press an account to open its page, and press back to return to the
list. ![Treasury on a phone](shot:mdm-treasury-phone)

[Watch: the Treasury list](video:mdm1-treasury-currencies-tax@00:25)
[Watch: Treasury on a phone](video:mdm1-treasury-currencies-tax@01:37)

### Add an Account {#mdm-account-new needs="MOD-09 create"}

1. Open [Master Data · Treasury](/master/treasury-accounts).
2. Press **New Account**. ![The New Account form](shot:mdm-account-new)
3. Fill in the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Corporate Entity** | Which of your companies holds the account | Yes |
   | **Category** | Bank, Cash, Petty Cash, MTN Mobile Money, Orange Money, or one your company added. It decides which details the form asks for and where its account in the books is created. It cannot change later | Yes |
   | **Label** | The name people will pick it by, such as *Banque du Wouri 521-1* | Yes |
   | **Currency** | The currency the account holds | Yes |
   | **Bank Name**, **Branch**, **Account Number**, **IBAN**, **SWIFT / BIC** | For a bank account, as on the bank's letter | To verify it |
   | **MoMo Network**, **MoMo Number** | For a Mobile Money wallet | Yes, for a wallet |
   | **Custodian**, **Float Limit** | For petty cash: the colleague who answers for the cash, and the most it should hold | Yes, for petty cash |
   | **Opening Balance**, **Opening Date** | What the account held on the day you start using Praxis | No |
   | **Statement Day** | The day of the month the bank closes its statement | No |

4. Press **Create Account**. The account and its account in the books are created, and its page opens.
   While something needed is missing, the button stays unavailable and the form names what is missing.

Tick **Make it the primary account of its category** to make it the account its category defaults to.

[Watch: the New Account form](video:mdm1-treasury-currencies-tax@01:50)

### Change an Account's Details {#mdm-account-edit needs="MOD-09 edit"}

1. Open the account on [Master Data · Treasury](/master/treasury-accounts).
2. Press **Edit** at the top of its page. The same form opens, filled in.
3. Change what you need and press **Save Changes**.

Things to know:

- **Category** is marked **Permanent**. An account created without a category can be given one once, here.
- **Currency** can change until money moves on the account. After that it stays: open another account in
  the other currency.
- Changing the **Opening Balance** of an account that already has entries asks for a
  **Reason for the Change**, which is kept with the change.
- Changing the bank, the account number, the IBAN, the SWIFT code or the Mobile Money number of a verified
  account marks it **Unverified** again: check the new details and verify it again.
- In LIVE, a change to those bank details says **Sent for approval** and waits on the page until it is
  decided ([Treasury Changes That Wait for Approval](#mdm-approvals)). The rest applies at once.

### Add a Category {#mdm-category needs="MOD-09 create"}

The built-in categories cover most companies. Add one when you want a separate group with its own heading
in the books, such as a second Mobile Money operator.

1. Press **New Category** on [Master Data · Treasury](/master/treasury-accounts).
2. Give it a **Code** and a **Label**, choose its **Kind** (bank, cash or Mobile Money) and its
   **Heading Account**, the heading in the books its accounts are created under, and tick what its accounts must
   carry: bank details, Mobile Money details, or a custodian who answers for the cash.
3. Press **Create Category**.

To change or retire a category your company added, press its chip, then **Category Actions**, the ⋮
beside it: **Edit Category** or **Deactivate Category**. The built-in categories cannot be changed.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Treasury account created, Treasury account updated | It is saved | Nothing |
| Saved. The bank details were sent for approval. | The rest is saved; the bank details wait for your approver (LIVE only) | Nothing: you are told when it is decided |
| Fill in MoMo Network first. (for example) | Something the form needs is empty | Fill in what it names |
| The category of this account is fixed once it is set. | The account already has a category | Add a new account in the right category instead |
| Pick a category of the same kind as this account (Bank). | A bank account cannot become a cash box | Choose a category of its kind |
| Money has already moved on this account in XAF, so its currency can no longer change. Open another account in EUR. (for example) | The account already has entries, in the currency it was opened with | [Add an Account](#mdm-account-new) in the other currency |

#### Related

- [Corporate Entities](#mdp-entities)
- [Control · Approval Chains](/control/approval-chains)

## A Treasury Account's Page {#mdm-account-page screen=/master/treasury-accounts needs="MOD-09 edit or MOD-55 view"}

An account's page says what it holds and what it is waiting for.

![A treasury account's page](shot:mdm-account-page)

| Part | What it shows |
|---|---|
| The top | Its label, **Primary**, **Verified** or **Unverified**, **Active** or **Inactive**, its category and its account in the books |
| **Edit**, **Verify**, the ⋮ | Change its details, verify it, and **Account Actions** ([Account Actions](#mdm-account-actions)) |
| The figures | **Balance**, **Opening Balance**, **Debits Posted**, **Credits Posted**, **Net This Month**, **Net This Year**, and how many statement lines are not yet reconciled. Press one to see the lines behind it |
| **Readiness** | What is still missing for the account to be fully set up, such as an IBAN or the bank's letter. It disappears when nothing is |

Its sections:

| Section | What it holds |
|---|---|
| **Overview** | Its bank or Mobile Money details, its last movements and who verified it. **Record Details**, for whoever may approve, says who created and last changed it |
| **Statement** | The latest entries posted to it, with **Posted**, **Draft** or **Reversed** on each |
| **Reconciliation** | The statements imported and matched against the books, or for cash, the counts, to read. The work itself is done in Treasury ([Reconciliation and Cash Counts](#mdm-reconciliation)) |
| **Ledger Account** | Its account in the books and the heading it sits under |
| **Signatories** | Who may sign on it, and the authorisation letter ([Signatories](#mdm-signatories)) |
| **Documents** | The bank's papers: the RIB, the mandate, the account letter ([Documents](#mdm-documents)) |
| **Timeline** | Every change to the account, who made it and when |

[Watch: an account's page and its figures](video:mdm1-treasury-currencies-tax@00:52)

### Signatories {#mdm-signatories needs="MOD-09 edit"}

![An account's signatories](shot:mdm-signatories)

1. Open the account and press **Signatories**.
2. Press **Add Signatory**. Enter the **Full Name**, their **Role or Title**, **Email** and **Phone**.
3. Choose the **Signatory Type** (**Primary Signatory** or **Joint Signatory**) and the **Signing Rule**
   (**Single Signature** or **Joint Signature Required**). A **Spending Limit** is the most they may sign
   for; leave it empty for no limit.
4. Set **Effective From**, and **Effective To** if their mandate ends, then press **Save Signatory**.

**Edit** on a row changes it, and **Remove** takes it off after asking.

**Authorisation Letter** asks who signs for the company (**Signed for the Company By**, optional). Press
**Generate Letter**: the letter for the bank listing the active signatories is written and opens. It waits
for the approver of *Bank Letters* in [Control · Approval Chains](/control/approval-chains), who signs it by
approving it. It then gets its number and is filed under **Documents**. Until then, **Signatories** and
**Documents** show **Bank Letter Waiting for Approval**, with **Open Letter**.

[Watch: an account's signatories](video:mdm1-treasury-currencies-tax@01:12)

### Documents {#mdm-documents needs="MOD-09 edit"}

1. Open the account and press **Documents**, then **Attach Document**.
2. Choose the **Document Type**, such as the RIB or the account letter, give its **Title**,
   **Document Number**, **Issue Date** and **Expiry Date**, and choose the scan.
3. Press **Attach Document**. A preview shows while it uploads, and the percentage until it is done.

Press **Verify** on a row once you have checked the scan against the original. **Remove** asks first; the
file then waits in the [Library's Trash](/library/trash), where it can be restored.

[Watch: an account's papers](video:mdm1-treasury-currencies-tax@01:27)

### Reconciliation and Cash Counts {#mdm-reconciliation needs="MOD-83 edit"}

**Reconciliation** compares what the bank says with what the books say. It is done in
[Treasury · Reconciliation](/treasury/reconciliation), which lists what every account is waiting for:
statement lines to match, counts to attest or approve, reconciliations to sign off. Press an account there
to work on it. On the account's own page, the **Reconciliation** section keeps the same statements,
matches and counts to read, and **Reconcile in Treasury** opens the account there.

- For a bank or Mobile Money account, **Import a Statement**: drop the export from your bank or Mobile
  Money portal (CSV, Excel, PDF, camt.053 or MT940). Nothing is imported until you accept the preview.
  Praxis then proposes a match for each line and says why it thinks so. **Build Reconciliation** prepares
  the **Reconciliation Statement** an auditor asks for, which cannot be approved while anything is
  unexplained.
- A statement line that nothing in the books explains is one of two things. Money in, such as interest:
  **Propose Draft Entry**. Money out, such as a bank charge or a direct debit: **Record as Payment**. Money
  leaves the books only through a payment request, so this raises one already paid, dated on the
  statement, for Finance to approve.
- For cash, nobody issues a statement, so you **Count the Cash**: enter how many of each note and coin you
  see, name a **Witness** if someone watched, explain any difference, and press **Record This Count**.
- When a count is approved, a difference is settled in the books. Cash short of the books leaves through a
  payment request, already paid and dated on the count, for Finance to approve, and **Shortfall Payment
  Request** on the count opens it. Cash over the books is posted to the box as income.
- Whoever approves a reconciliation or a count signs it: Praxis asks them to confirm it is them, with a
  fingerprint, a face or a password.

## Account Actions {#mdm-account-actions screen=/master/treasury-accounts needs="MOD-09 edit"}

**Edit** stays at the top of the page, and **Verify** while the account is unverified. Everything else is
in the ⋮, **Account Actions**. It offers only what applies to this account now, and every action asks
first.

![The Account Actions menu](shot:mdm-account-actions)

| Action | What it does | Offered when |
|---|---|---|
| **Verify** (at the top) | Records that its details were checked against the bank's letter | It is unverified |
| **Set as Primary** | Makes it the account its category defaults to on payments and receipts | It is active and not already primary |
| **Mark Unverified** | Withdraws the check, for example when the bank changes something | It is verified |
| **Activate** | Offers it in pickers again and lets its account in the books take entries | It is inactive |
| **Deactivate** | Takes it out of the pickers; its account in the books takes no new entries. Its history stays | It is active |

[Watch: the Account Actions menu](video:mdm1-treasury-currencies-tax@02:40)

### Verify an Account {#mdm-verify needs="MOD-09 edit"}

1. Check the details on **Overview** against the bank's letter or RIB.
2. Press **Verify** and confirm.

**Verify** is unavailable while a detail it needs is missing: a bank account needs its bank, its account
number, and its IBAN or SWIFT code; a wallet its network and number; petty cash its custodian and float
limit. The ⓘ beside it says which, and **Edit** fills it in.

[Watch: verifying a wallet](video:mdm1-treasury-currencies-tax@02:22)

### Deactivate the Primary Account {#mdm-deactivate needs="MOD-09 edit"}

An account that is primary names its successor first.

1. Press the ⋮ and **Deactivate**.
2. Choose which active account of the same category becomes primary, or none.
3. Press **Deactivate Account**.

In TEST it applies at once. In LIVE, **Verify**, **Set as Primary** and **Deactivate** say
**Sent for approval** and wait for your approver.

[Watch: deactivating the primary account](video:mdm1-treasury-currencies-tax@02:55)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Sent for approval | The action waits for your approver (LIVE only) | Nothing: you are told when it is decided |
| Fill in IBAN or SWIFT / BIC first, using Edit. (for example) | **Verify** needs these details | Press **Edit** and add them |
| An inactive account cannot be the primary account. Activate it first. | The account is inactive | **Activate** it, then **Set as Primary** |
| The new primary account must be another active account in the same category. | The successor you chose cannot take over | Choose another, or none |
| Add at least one active signatory before generating the authorisation letter. | **Authorisation Letter** needs a signatory | **Add Signatory** first |
| Letter sent for approval | The bank letter waits for its approver | Nothing: you are told when it is decided |
| Bank Letter Not Approved | Its approver refused the letter | Press **Open Letter** to read why, then write a new one |

## Treasury Changes That Wait for Approval {#mdm-approvals screen=/master/treasury-accounts needs="MOD-09 edit or MOD-55 view"}

In LIVE, a change that matters on a treasury account is not made by the person who asks for it. It waits
for your company's approver. In TEST nothing waits.

| Waits for approval in LIVE |
|---|
| **Verify**, **Set as Primary** and **Deactivate** |
| A change to the bank, the account number, the IBAN, the SWIFT code, or the Mobile Money network or number |

Who approves is your company's chain *Treasury account change approval*, in
[Control · Approval Chains](/control/approval-chains). It starts with one step, the CEO, and your company
can change it there.

![A Verify waiting on a treasury account](shot:mdm-pending-change)

1. When you raise one of these changes, the screen says **Sent for approval**. The change shows at the top
   of the account under **Changes Waiting for Approval**, with who raised it and who decides it. The action
   is not offered again while it waits.
2. Your approver is told. They see it on the account and in [Control · Approvals](/control/approvals).
3. They press **Approve**, or **Reject** with the reason. The change applies, or not, and you are told.

You never approve your own change. This works as it does for clients and suppliers
([Changes That Wait for Approval](#mdp-approvals)).

[Watch: a Verify approved in LIVE](video:mdm1-treasury-currencies-tax@03:12)

## Currencies {#mdm-currencies screen=/master/currencies needs="MOD-08 view"}

Currencies lists the currencies your company uses, with the selected one's page beside the list. One of
them is your **Base** currency: every amount in the books is kept in it, and every other currency has an
exchange rate against it.

![The Currencies list and a currency's page](shot:mdm-currencies)

| Part | What it shows |
|---|---|
| The sync line | When the exchange rates were last fetched, and anything that went wrong |
| **Sync Now** | Fetches today's rates at once |
| **Add Currency** | Adds a currency from the world list ([Add a Currency](#mdm-currency-add)) |
| **Sort by** | Sorts the list by code or by its last change |
| The list | Each currency, with **Base**, **Fixed** for a rate set by treaty, **Inactive**, and **Most Used** |
| The page | Its format, the countries that use it, its **Rate History**, where it is used, and its sync and overrides |

A link to a currency from Ctrl+K opens this screen on it.

[Watch: the Currencies list and the sync](video:mdm1-treasury-currencies-tax@03:52)

### Add a Currency {#mdm-currency-add needs="MOD-08 edit"}

1. Press **Add Currency** on [Master Data · Currencies](/master/currencies).
2. Choose the **Currency** from the world list. Its **Name**, **Symbol** and **Decimals** fill in; change
   them if you write them differently. **Preview** shows how an amount will look.
3. Press **Add Currency**.

**Decimals** also says how amounts are rounded. The CFA franc has none, so an invoice, a payment and their
entries in the books are in whole francs; the euro and the dollar keep their cents. It is marked
**Permanent** once the currency is used anywhere: changing it would change every amount already stored.

### Exchange Rates {#mdm-currency-rates needs="MOD-08 edit"}

Each night, and whenever someone presses **Sync Now**, Praxis fetches the day's rates for every active
currency from the exchange-rate provider. Your administrator keeps the provider's key in **Settings** at
the top of the screen.

![A currency's exchange rates](shot:mdm-currency-rates)

**Rate in Force** is the rate a document dated today uses, and the table below it is every rate since,
with where it came from. A document always uses the latest rate on or before its own date.

A payment, a receipt or an advance in another currency is written in the books in your base currency, at the
rate of its day. With no rate on or before that day it can be drafted, but not approved, paid or posted:
the message names the currency and the day, and you add the rate here.

To use a rate of your own, for example the rate your bank gave you:

1. Open the currency and press **Set Rate**.
2. Enter the **Rate** against your base currency and the day it is **As Of**.
3. Press **Save Rate**. **Manual Rate Stands** shows on the currency: the nightly sync does not overwrite it.

**Follow the Feed Again** releases your rate, and the next sync takes over. The euro's rate against the
CFA franc is **Fixed Parity**, set by treaty: it is never synced and cannot be set by hand.

[Watch: setting a rate by hand and releasing it](video:mdm1-treasury-currencies-tax@04:14)

### Set the Base Currency {#mdm-base needs="MOD-08 edit"}

A company chooses its base currency when it starts, before anything is posted. **Set as Base** is offered
only until the first entry is posted in the books; after that the currency's page says why it is not. It
asks first, because every amount is then read in the new base.

### Deactivate or Delete a Currency {#mdm-currency-remove needs="MOD-08 edit"}

**Deactivate** stops a currency being offered on new documents; what already uses it is unchanged.
**Delete** is offered only for a currency that nothing uses yet, and asks first.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The exchange-rate provider refused the key. Check it under Settings. | The key saved for the provider is wrong or expired | Ask your administrator to enter it again in **Settings** |
| No exchange-rate key is set. Add one under Settings to sync rates automatically. | No key was ever saved | Ask your administrator to add one |
| The exchange-rate provider could not be reached. Try again in a few minutes. | The provider did not answer | Press **Sync Now** later |
| There is no USD rate for 15/12/2026. Add it in Master Data › Currencies first. (for example) | An amount in this currency has no rate on or before that day | Open the currency and **Set Rate**, or press **Sync Now**, then try again |
| The base currency cannot change once journal entries are posted. | Entries already exist in the base | Nothing: the base stays |
| The decimals cannot change once the currency is used: every stored amount is read with them. | **Decimals** is permanent | Nothing |
| The base currency cannot be deactivated. Set another base first. | It is the base | Nothing, unless your company is still starting |

## Tax {#mdm-tax screen=/master/tax-jurisdictions needs="MOD-07 view"}

Tax lists your tax jurisdictions, usually one per country, with the selected one's page beside the list.
A jurisdiction holds its tax codes in families: **VAT (TVA)**, **Withholding**, **Corporate Tax (IS)**,
**Payroll & Social** and **Other Taxes**. Every invoice, purchase and payslip posts its tax with one of
these codes, at the rate in force on its date.

![The Tax screen](shot:mdm-tax)

| Part | What it shows |
|---|---|
| **Sort by** | Above the list: sorts it by country, by name or by its last change |
| **Overview** | Every code, the family it belongs to, its **Current Rate**, what it **Applies To**, the accounts it **Posts (Debit → Credit)** to, and the day it took effect |
| The family tabs | The codes of one family, each with **Amend Rate** and its **Version History** |
| The figures | How many codes it holds, the standard VAT and corporate tax rates, and how many withholding and payroll codes |

A rate is never typed over. A new rate is a new version from the day it applies, and every earlier day
keeps the old one. How to enter one for a new Finance Law, and what happens to payroll, is
[Updating Rates for a New Finance Law](#rates-enter).

[Watch: the Tax screen and its families](video:mdm1-treasury-currencies-tax@04:56)

### Add a Tax Code {#mdm-tax-code needs="MOD-07 create"}

Add a code for a tax your company did not collect before, such as a new levy.

1. Open the jurisdiction on [Master Data · Tax](/master/tax-jurisdictions) and press **Add Code**.
   ![The Add Tax Code form](shot:mdm-tax-code)
2. Fill in the form:

   | Field | What to enter |
   |---|---|
   | **Code** | A short name your accountant will recognise, such as `TVA_STD` |
   | **Kind** | Its family |
   | **Rate %** | The rate. A payroll tax paid by bands or with a cap has its scale below instead |
   | **Applies To** | What it is charged on, chosen from the list, such as Sales or Salaries |
   | **Base Rule** | The amount it is calculated on, chosen from the list |
   | **Legal Reference** | The article or the Finance Law it comes from |
   | **Debit Account**, **Credit Account** | The two accounts in the books it posts to. Both are needed |
   | **Effective From**, **Effective To** | The days it applies. Leave **Effective To** empty for no end |
   | **Recoverable** | Tick it for input VAT the company can claim back |

3. Press **Add Code**.

[Watch: the Add Tax Code form](video:mdm1-treasury-currencies-tax@05:28)

### Add or Change a Jurisdiction {#mdm-jurisdiction needs="MOD-07 create"}

1. Press **New Jurisdiction**, choose the **Country** and the **Currency**, give it a **Name**, and press
   **Create Jurisdiction**.
2. To change its name or currency later, press **Edit** on its page.

A jurisdiction with tax codes stays active: its page says so in place of **Deactivate**. One with no codes
can be deactivated, after a confirmation.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Choose both the account the tax code debits and the account it credits. A code mapped on one side only posts nowhere. | One of the two accounts is empty | Choose both |
| Both accounts must be postable accounts of the chart of accounts. A heading such as 44 or 52 cannot be posted to. | An account chosen is a heading | Choose an account under it |
| Choose what the tax code applies to from the list. | **Applies To** is empty or unknown | Choose from the list |
| The rate must be between 0 and 100. | **Rate %** is out of range | Correct it |
| This tax code needs a rate or a scale. | Neither is filled in | Enter the rate, or open the scale |

#### Related

- [Updating Rates for a New Finance Law](#rates-where)

```shot mdm-treasury
open: /master/treasury-accounts
as: serge
device: desktop
marks:
  1: button "New Category" | Add a category of your own
  2: searchbox "Search treasury accounts" | Find an account
  3: button "New Account" | Add an account
  4: button "Account Actions" | Everything else you may do to it
```

```shot mdm-treasury-phone
open: /master/treasury-accounts
as: serge
device: phone
marks:
  1: searchbox "Search treasury accounts" | Find an account
```

```shot mdm-account-new
open: /master/treasury-accounts
as: serge
device: desktop
do:
  - click: button "New Account"
  - wait: dialog
  - fill: textbox "Label" = Main Bank Account
crop: modal
marks:
  1: combobox "Category" | Decides the details it asks for; permanent
  2: button "Create Account" | Names what is missing until it can be sent
```

```shot mdm-account-page
open: /master/treasury-accounts
as: serge
device: desktop
do:
  - click: text "MTN Mobile Money"
  - wait: 1500
marks:
  1: button "Verify" | Check its details, then verify
  2: text "Verified against the bank letter" | What is still missing
  3: text "Balance" | Press a figure for the lines behind it
```

```shot mdm-signatories
open: /master/treasury-accounts?tab=Signatories
as: serge
device: desktop
do:
  - scroll: button "Add Signatory"
crop: viewport
marks:
  1: button "Add Signatory" | Add who may sign
  2: button "Authorisation Letter" | The letter for the bank
```

```shot mdm-account-actions
open: /master/treasury-accounts
as: serge
device: desktop
do:
  - click: text "MTN Mobile Money"
  - wait: 1500
  - click: button "Account Actions"
  - wait: menu
marks:
  1: menuitem "Set as Primary" | Make it the category's default
  2: menuitem "Deactivate" | Take it out of use, after a confirmation
```

```shot mdm-pending-change
open: /master/treasury-accounts
as: patrick
env: live
device: desktop
marks:
  1: section[aria-labelledby="pending-approval-title"] | What waits, who raised it and who decides it
  2: button "Approve" | Applies the change
  3: button "Reject" | Refuses it, with the reason
```

```shot mdm-currencies
open: /master/currencies?open=USD
as: serge
device: desktop
marks:
  1: button "Sync Now" | Fetch today's rates
  2: button "Add Currency" | Add a currency from the world list
  3: button "Deactivate" | Stop offering it on new documents
```

```shot mdm-currency-rates
open: /master/currencies?open=USD
as: serge
device: desktop
do:
  - scroll: text "27 Nov 2026, 00:00"
crop: viewport
marks:
  1: text "Rate in Force" | The rate documents use today
  2: button "Set Rate" | Use a rate of your own
```

```shot mdm-tax
open: /master/tax-jurisdictions
as: serge
device: desktop
marks:
  1: button "New Jurisdiction" | Add a country
  2: button "Add Code" | Add a tax code
  3: text "Stays active while it has tax codes." | Why there is no Deactivate
```

```shot mdm-tax-code
open: /master/tax-jurisdictions
as: serge
device: desktop
do:
  - click: button "Add Code"
  - wait: dialog
crop: modal
marks:
  1: combobox "Applies To" | Chosen from the list the books read
  2: button "Debit Account" | Both accounts are needed
```
