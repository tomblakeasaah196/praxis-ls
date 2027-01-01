---
title: Master Data · Your Services, Costs and Rates
area: master
summary: The services you sell and their milestone chains, the dictionary of every charge and cost with its OHADA posting, the rates costing reads by carrier and container type, and Operating Standards, the lists every form picks from.
covers: client/src/features/masterdata/service-types.tsx, client/src/features/masterdata/service-type-dossier.tsx, client/src/features/masterdata/service-type-commercial-tab.tsx, client/src/features/masterdata/service-type-fields-tab.tsx, client/src/features/masterdata/financial-dictionary.tsx, client/src/features/masterdata/financial-dictionary-form.tsx, client/src/features/masterdata/financial-dictionary-spend.tsx, client/src/features/masterdata/financial-dictionary-import.tsx, client/src/features/masterdata/dictionary-register.ts, client/src/features/masterdata/expense-rates.tsx, client/src/features/masterdata/rate-modals.tsx, client/src/features/masterdata/expense-rates-import.tsx, client/src/features/masterdata/operating-standards.tsx, client/src/features/masterdata/operating-standards-lists.ts, client/src/features/masterdata/standard-value-dialog.tsx, client/src/features/masterdata/rate-provider-dialog.tsx, packages/shared/schemas/standard-list.js, src/modules/operations/service_type, src/modules/master/financial_dictionary, src/modules/master/expense_rate, src/modules/master/rate_provider
---

Four screens describe what your company sells and what it costs. **Service Types** are the services
you sell (sea freight import, customs brokerage, warehousing): every operations file is opened against
one, and each carries the milestone chain a new file starts with. The **Financial Dictionary** is every
charge and every cost you deal in, each with the OHADA posting rules that say how it reaches the ledger.
**Expense Rates** holds what a line costs you, by carrier and container type, which is what a costing sheet
reads. **Operating Standards** holds the lists every form picks from, such as the customs regimes, the
container types and the carriers.

They feed each other: a service type lists the dictionary lines it is sold with, a quotation and a
costing sheet pick their lines from the dictionary, and costing prices each line from its expense rate.

## Who Can Do What {#mds-access}

What you can do on these screens depends on your role. These are the roles a new company starts with;
your administrator can change them in [Control · Roles](/control/roles).

| Role | Service Types | Financial Dictionary | Expense Rates | Operating Standards |
|---|---|---|---|---|
| Super Admin | See, add, change, archive | See, add, change, deactivate | See, set, import | See |
| Accountant | See | See, add, change, deactivate | See, set, import | See |
| Finance | See | See, add, change | See, set, import | See, add, change, deactivate |
| Operations | See, and change the milestones | See | See | See |
| Sales, Management and the other roles | See | See | See | See |
| CEO | Everything | Everything | Everything | Everything |

A button you cannot use is not drawn. Someone who can only see a register finds the list and every page,
with no **New Service Type**, **New Item**, **Edit** or **Import**, and a rate cell shows its figure
without opening anything.

The milestones of a service belong to Operations: changing them is the milestone grant, not the service type
one, so an operations lead keeps the stages without changing the services themselves.

## Service Types {#mds-service-types screen=/master/service-types}

Service Types lists the services you sell, with the selected one's page beside the list.

Service types are changed in LIVE. TEST shows the same ones and takes every change by itself, so a
practice file asks for exactly what a real file asks for ([LIVE and TEST](#gs-live-test)).

![The Service Types list and a service's page](shot:mds-service-types)

| Part | What it shows |
|---|---|
| The search box | Finds a service by its name or its key |
| **Show archived** | Lists the archived services too, marked **Archived** |
| **Sort by** | Sorts the list another way, such as by its last change |
| The list | Every service, by name, with its key, its status and, in grey, the day it was last changed. **No Milestones** marks a service with no stages |
| **Scheduling Policy** | Opens the policy every service follows, with who is told that work is late ([Choose Who Hears That Work Is Late](#mds-st-late)) |
| **New Service Type** | Opens the form to add a service ([Add a Service Type](#mds-st-new)) |
| The page | The selected service: its name, its key, its pills, the readiness line, the figures and the tabs |

The pills beside the name say whether the service is **Active** or archived, whether it is a **System**
service that shipped with the product, and its territory, such as **International Import**.

The readiness line says what a service has: milestones, at least one dictionary line, a first file, a first
final invoice. A service with no stages shows **No Milestones** instead, with **Add the Stages** for whoever
may add them. Once they exist, it reads **Ready** and ticks the rest as they come.

When two active services have the same card and the same territory on the website's quote form, a notice above
the list says **Quote requests cannot tell these apart** and names them. Change the card or the
territory of one of them, or press **Dismiss** to close the notice.

The figures under it are the service's files (and how many are still live), its number of stages, the
dictionary lines it is sold with and what it has billed, in your company's base currency. Press a figure to open the tab behind it.

The **Overview** tab shows its identity, its usual duration and what the website's quote form offers for it.

A search moves the page to the first service it finds. A link to a service from anywhere else, such as
Ctrl+K, opens this screen on it. On a phone, the list fills the screen: press a service to open its page, and
press back to return to the list.

[Watch: the Service Types list and a service's page](video:mds1-services-costs-rates@00:31)

### Add a Service Type {#mds-st-new needs="MOD-79 create"}

1. In LIVE, press **New Service Type**.
2. Fill in the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Key** | The service's code in capitals, such as `RAIL_TRANSIT`. It cannot be changed later | Yes |
   | **Territory** | Where the service runs: an import, an export, local or end to end | No |
   | **Name (FR)** | The name in French, as documents print it | Yes |
   | **Name (EN)** | The name in English | No |
   | **Usual Duration** | How long one job of this service takes, in **Working Days**, **Calendar Days** or **Months** (up to 365). It dates a new file when nobody types a date on it | Yes |
   | **Reference Code** | Two letters or digits that go into the file references, such as `SM` | No |
   | **Quote Form Asks For** | What the website's quote form asks a visitor for this service | No |
   | **Quote Form Card** | The words on the service's card on the quote form | No |
   | **Incoterms Offered** | The incoterms a visitor may pick for it, from the active ones in [Operating Standards](#mds-standards) | No |

3. Press **Create**.

A new service has no stages and no dictionary lines yet, so its readiness line says **No Milestones**.
Give it both before the first file is opened ([Change the Milestones of a Service](#mds-st-chain),
[The Dictionary Tab](#mds-st-dictionary)). Its **Details** tab already has a short form, made from the way it
travels: change it to suit the service ([The Details Tab](#mds-st-details)).

### Change, Archive or Restore a Service Type {#mds-st-edit needs="MOD-79 edit"}

1. In LIVE, select the service in the list.
2. Press **Edit**, change what you need and press **Save**. The **Key** cannot be changed.
3. {needs="MOD-79 delete"} To stop using a service, press **Archive**, read what it does and press
   **Archive Service Type**.
4. To use an archived service again, tick **Show archived**, select it and press **Restore**.

> **Important:** An archived service is hidden from every picker, so no new file, costing or quotation can
> use it, and its page on your website is taken offline. Files already opened keep it.

A new **Usual Duration** gives the next files their dates. Files already open keep theirs. A service that
shipped with the product stays counted in days, and an agreement, such as business representation, in months.

A **System** service cannot be archived: it shipped with the product and other screens rely on it. You can
still rename it.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Service type '<key>' already exists | Another service already has that key | Choose another key |
| A system service type cannot be archived | The service shipped with the product | Rename it if the name does not suit you, or stop selling it in your quotations |
| Two characters, letters or digits, like SM | The reference code is not two letters or digits | Enter two, such as `SM` |
| 365 at most. | The usual duration is too long | Enter a number from 1 to 365 |
| Service type not found | The service was removed while the page was open | Press refresh and select it again |
| Service types are the same in Live and Test, and are changed in Live. Switch to Live to make changes. | You are in TEST, where service types can only be read | Switch to LIVE and make the change there: TEST follows by itself |

## The Milestones Tab {#mds-st-milestones screen=/master/service-types?tab=Milestones}

The Milestones tab shows the stages every new file of this service starts with, in order: each one's name, its
share of the time, about how many days that makes and who owns it.

![The milestones of a service](shot:mds-st-milestones)

| Part | What it shows |
|---|---|
| The stages | What the next file starts with |
| **Edit** and the three dots | Change a stage, move it, add one beside it or take it off ([Change the Milestones of a Service](#mds-st-chain)) |
| **Scheduling Policy** | This service's own policy: what happens to the dates when a stage finishes early or late, and how soon before its date a stage shows as **Due Soon** |

The same list is on [Operations · Milestones](/operations/milestones), in **Every Service**.

On a file, each stage says where it stands:

| It shows | What it means |
|---|---|
| **On Plan** | Its date is not close yet |
| **Due Soon** | Its date is within two working days, or the time set in **Scheduling Policy** |
| **At Risk** | A stage before it is late, so its own date may slip |
| **Late** | Its date has passed and it is not done |

When a stage is completed, the window names the next one with **Start the next one** already ticked. Untick
it to start the next stage later.

### Give a Service a Policy of Its Own {#mds-st-policy needs="MOD-70 edit"}

1. On the service's **Milestones** tab, press **Scheduling Policy**.
2. Tick **Give this service a policy of its own** and set what differs from the policy every service follows.
3. Press **Save Policy**.

| Setting | What it decides |
|---|---|
| **When a Stage Finishes Early** | **Hold the promise**: the date given to the client does not move. **Always pull the promise forward**: it moves earlier with the work |
| **When a Promised Date Can No Longer Be Met** | **Hold the date and raise the breach**: the date stands, and the person in charge and the CEO are told. **Release the lock and move the date**: it moves with the work, and the same people are told |
| **Due Soon Within (Working Hours)** | How long before its date a stage shows **Due Soon**: 19 working hours, about two days, from the start |
| **Empty Container Back After (Days)** | How many days after the delivery an empty container is expected back: 1 from the start |

### Choose Who Hears That Work Is Late {#mds-st-late needs="MOD-70 edit"}

Praxis looks at every open file of LIVE twice a day, in the morning and in the evening, and tells people
what became late since the last time, by the bell and by email.

| Who | What they are told |
|---|---|
| The person in charge of the file | Each stage of their files that became late, and a promised date that can no longer be met |
| The roles ticked under **Also Tell** | The same, for every file, and the day a container starts to cost extra at the port |
| The CEO | Only a promised date that can no longer be met, and the day a container starts to cost extra at the port |

The person in charge is also warned before a container starts to cost extra at the port, and reminded of an
empty container that is due back.

Each person gets one message at a time, with a list when several stages are late, and is told each thing
once. Work completed in the meantime is not mentioned.

1. Press **Scheduling Policy** at the top of **Service Types**, beside **New Service Type**.
   ![The scheduling policy of every service](shot:mds-st-late)
2. Under **Also Tell**, tick your company's roles. Each one says how many people hold it. Operations and
   Sales are ticked from the start.
3. Under **Remind of an Empty Container**, tick the days on which the person in charge is reminded: from
   **3 Days Before** to **The Same Day**.
4. Tick **Show the client our estimated dates too** if the client portal should show them beside the
   promised dates. It is not ticked from the start.
5. Press **Save Policy**.

Each person chooses whether these messages also come by email: the row is **Files & Deadlines** in
[Choose How Notifications Reach You](#ws-notifications-preferences).

### Change the Milestones of a Service {#mds-st-chain needs="MOD-31 create"}

1. In LIVE, open the service's **Milestones** tab.
2. Press **Edit** on a stage, change it and press **Save Changes**. The three dots beside it move it, add a
   stage before or after it, or take it off.
   ![Changing a stage of a service](shot:mds-st-chain)

There is nothing to publish: each change is saved at once, and the next file starts with it. Files already open
keep the stages they were given. The shares always add up to 100 %, because the other stages adapt. The whole
window, with its rules, is explained in [The Stages of a Service](#ms-services).

A service has between 1 and 15 stages. Most have one list, **Main**. Two kinds of service have several parts,
because they do not end on a delivery date:

| Service | Its parts | When its stages are due |
|---|---|---|
| Warehousing | **Inbound**, **Steady (Cadence)**, **Outbound** | Inbound counts from the opening of the file. Outbound has no dates until the release order is completed, then counts from it |
| An agreement counted in months, such as business representation | **Mandate**, **Steady (Cadence)**, **Renewal** | Mandate counts from the opening of the file. Renewal is decided the day the agreement ends |

**Steady (Cadence)** stages repeat every day, week, month, quarter or year, so they have no date and are
never late.

A stage completed when the file is completed cannot be completed by hand: it closes with the file.

If files of this service were opened before it had any stages, the page says how many. Press **Give the
Milestones** and confirm. Completed and cancelled files are left alone, and a file that already has milestones
is not touched.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| A service keeps at least one stage. | You tried to take off the last one | Add another stage first |
| This service has no stages yet. Add them first. | You pressed **Give the Milestones** and somebody has just taken the stages off | Add the stages, then press it again |
| Service types are the same in Live and Test, and are changed in Live. Switch to Live to make changes. | You are in TEST, where the stages can only be read | Switch to LIVE and change them there: TEST follows by itself |

## The Details Tab {#mds-st-details screen=/master/service-types?tab=Details}

The Details tab sets what a file of this service records. It is changed in LIVE, and TEST follows by itself.

- **Equipment on the File**: tick **This service moves containers** when it does. Its files then count their
  containers by type and have a place for each container's number.
- The fields: each field a file of this service asks for, its label in French and English, its type,
  what it **Means**, whether it is **Required** and whether the client sees it. Press a label to correct it in
  place, and **Add a Field** to add one.
- **Client Sees** prints the field on the client's papers once it is filled in, and shows the main ones in the
  client portal. A paper already issued does not change.
- The choices of a field such as the customs regime, the incoterm or the weight unit are the same for every
  service. The field's window lists them, with a link to change them in
  [Operating Standards](#mds-standards).
- **Filled Automatically** marks a field nobody types: the file fills it. Marks and numbers comes from
  the containers, such as `02*40'HC`, or from the package count where there is no container, such as
  `24*PKG`.
- The live version is read-only. **New Version from Live** starts a new one from it, so a change never
  alters files already open. Change the new one, then press **Publish**: the next files ask for the new version.

A field the service shipped with can be retired (**Retire**) but not deleted; a field you added can be deleted
(**Delete**) while no file has used it. Both ask first.

## The Dictionary Tab {#mds-st-dictionary screen=/master/service-types?tab=Dictionary}

The Dictionary tab lists the dictionary lines this service is sold with: these are the lines a quotation
or a costing sheet of this service offers first.

![The lines a service is sold with](shot:mds-st-dictionary)

| Column | What it shows |
|---|---|
| **Code** | The line's code. Press it to open the line in the Financial Dictionary |
| **Label** | The line's name |
| **Core** | Ticked for a line every quotation of this service carries; unticked for an extra |
| **Category**, **Shipping Line**, **Default Price**, **Currency** | The line's category, its carrier, its standard rate and its currency |
| **State** | Whether the line is active |

{needs="MOD-79 edit"} To add a line, find it under **Add a Line to This Service** and pick it. To take one
off, press **Remove** on its row and confirm: the line stays in the dictionary, only this service stops
offering it.

Lines that apply to any operation are listed under the table, behind **Also Applicable to Any Service**, and
cannot be removed here.

[Watch: the lines a service is sold with](video:mds1-services-costs-rates@01:59)

## The Files, Commercial and Automation Tabs {#mds-st-files screen=/master/service-types?tab=Files}

**Files** lists the 25 most recent operations files of this service: reference, client, status, milestone
progress, current stage, what was billed and the day it opened. **See all in Operations →** opens
[Operations · Files](/operations/files) filtered on this service. Who does not see finance figures sees
no billed amount.

**Commercial** gathers the money around the service, in your base currency: what was quoted, the win rate,
the planned and actual cost, what was billed and the realised margin. Under it, **Sell**, **Bill** and
**Spend** list the quotations, proforma invoices, extra charges, final invoices, credit notes, collections,
costings, payment requests and supplier invoices of its files, each opening its own screen. What was billed is
counted after credit notes.

![A service's commercial figures](shot:mds-st-commercial)

**Automation** says what happens on its own for this service: the milestones a new file opens with, what Praxis
AI may do with service types, and who may change them.

**Assumptions** holds the scheduling assumptions shown to a client beside the forecast dates, in French and
English. It is shown, like **Milestones**, only to whoever may see milestones. **Website**, where your company has the website, holds the service's public page.

[Watch: a service's commercial figures](video:mds1-services-costs-rates@02:19)

## Financial Dictionary {#mds-dictionary screen=/master/financial-dictionary}

The Financial Dictionary lists every charge and cost you deal in, with the selected line's page beside the
list. Every quotation, costing sheet, purchase order, payment request and invoice line comes from it.

![The Financial Dictionary and a line's page](shot:mds-dictionary)

| Part | What it shows |
|---|---|
| The search box | Finds a line by its code or its name in either language. It searches every line, not only those shown |
| **All**, **Revenue**, **Expense**, **Disbursement**, **Asset** | Shows one direction only |
| **Show Inactive** | Lists the deactivated lines too, marked **Inactive** |
| **Sort by** | Sorts the list another way, such as by its last change |
| The list | Every line, by code, with its direction and, in grey, the day it was last changed. More than a page of lines pages at the bottom |
| **New Item** | Opens the form to add a line ([Add a Dictionary Line](#mds-dict-new)) |
| The gear | Opens **Dictionary Settings** ([Dictionary Settings](#mds-dict-settings)) |
| The ⋮ beside the gear | Holds **Import** ([Import Dictionary Lines](#mds-dict-import)) |

A line's code says its direction: `#R` for a revenue, `#E` for an expense, `#D` for a disbursement
(paid for the client and passed through) and `#A` for an asset, such as a deposit that comes back.

A service you buy and resell, such as ocean, inland or air freight, has two lines under one name. `Ocean
Freight` (`#R`) is what the client is billed, with your margin and your VAT. `Ocean Freight (Own Cost)`
(`#E`) is where the carrier's bill is posted. A carrier's rate can be set on either.

The line's page shows its names, its pills (direction, **Active** or **Inactive**), how many costings, payment
requests, invoices, purchase orders and rates use it (press one to open them, if your role may), and its
tabs:

| Tab | What it shows |
|---|---|
| **Overview** | Its identity and its commercial settings: standard rate, client heading, unit, whether it is billable, provider kind |
| **Spend** | What was spent on it over a period ([The Spend Tab](#mds-dict-spend)) |
| **Cost & Evolution** | Its rates over time, by carrier |
| **OHADA Posting** | Its posting rules ([Posting Rules](#mds-dict-posting)) |
| **Service Tiers** | The services it is sold with, and whether it is core or an extra for each |
| **Compliance** | The proof a payment against it needs |

On a phone, the list fills the screen: press a line to open its page, and press back to return to it.

[Watch: the Financial Dictionary and a line's page](video:mds1-services-costs-rates@02:38)
[Watch: a line's page on a phone](video:mds1-services-costs-rates@05:15)

### Add a Dictionary Line {#mds-dict-new needs="MOD-05 create"}

1. Press **New Item**. The form has three steps: **Basics**, **Details** and **Review**.
   ![The new line form](shot:mds-dict-new)
2. Choose its **Direction**: **Revenue**, **Expense**, **Disbursement** or **Asset**. The code follows it.
3. Fill in the basics:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Name (FR)** | The name in French, as an invoice prints it | Yes |
   | **Name (EN)** | The name in English | No |
   | **Category** | Service, disbursement, overhead, asset or other | Yes |
   | **Sub-Category** | A finer group, from your list in [Operating Standards](#mds-standards) | No |
   | **Client Heading** | The heading it is printed under on an invoice | No |
   | **Applicability** | **Service-Scoped** (offered with its services), **Any Operation**, or **Overhead / Admin** (never on a file) | Yes |
   | **Service Types**, or **Suggested On** for an **Any Operation** line | The services on which **Suggest Charges** offers it. Tick **Core** when almost every file of that service needs it. **Apply as Core** adds many at once: **All Services**, **All Sea**, **All Air** or **All Land** (road and rail) | For a **Service-Scoped** line |

4. Set its posting rules under **OHADA Posting** ([Posting Rules](#mds-dict-posting)).
5. Press **Next** and fill in the details: its unit, whether it is **Billable**, whether
   **Justification Required**, its **Receipt Requirement**, and its **Standard Rate** if your role may set
   rates.
6. Press **Next**, check the **Review** and press **Create Item**.

A line you do not re-bill to a client (bank charges, office supplies, your own staff transport) is not
**Billable**: a costing counts it, and a quotation or an invoice refuses it. A billable line needs a Sale
rule, or no invoice can carry it.

[Watch: the new line form](video:mds1-services-costs-rates@03:16)

### Change or Deactivate a Line {#mds-dict-edit needs="MOD-05 edit"}

1. Select the line and press **Edit**.
2. Change what you need and press **Save Changes**.
3. {needs="MOD-05 delete"} To stop using a line, press **Deactivate**, read what still uses it and press
   **Deactivate Line**.

Changing a line's **Direction** gives it a new code, and asks first: its old number is given back. Making a
line an **Overhead / Admin** one takes it off the services that offer it, and asks first too. A deactivated
line is no longer offered on new documents; documents that already carry it keep it. If a new line of a
costing sheet, a quotation or an invoice still names it, saving is refused and the message says which line to use instead.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| A billable line needs a Sale rule, or no invoice can carry it. Add a Sale rule, or untick Billable. | The line is billable and has no Sale rule | Press **+ Rule** and add a Sale rule, or untick **Billable** |
| Every posting rule needs a debit and a credit account. | A rule is missing an account | Pick both accounts |
| Add at least one posting rule. | The line has no rule at all | Press **+ Rule** |
| Account <code> cannot be posted to: it is a heading or is not in your chart of accounts. Pick an account under it. | The account is a heading | Pick an account under it |
| Account <code> belongs to one client or supplier, and this line is used for all of them. Choose the general account: 4111 for clients, 4011 for suppliers. | A rule names one party's own account | Pick the general account: 4111 for clients, 4011 for suppliers |
| That client heading is no longer in use. Pick another heading, or leave it empty. | The heading was deactivated in Operating Standards | Pick another heading |
| That provider kind is not in your list. Add it in Operating Standards first. | The provider kind is not one of yours | Add it in [Operating Standards](#mds-standards), in the list **Provider Kinds** |
| The line could not be given a code just now. Please save again. | Two lines were saved at the same moment | Press **Save Changes** again |

### Posting Rules {#mds-dict-posting needs="MOD-05 edit"}

A posting rule says which accounts a line is posted to in one context: **Sale** (on an invoice to the
client), **Purchase** (on a supplier's bill) or **Disbursement** (paid for the client and passed through).
A line has at most one rule per context.

![A line's posting rules](shot:mds-dict-posting)

1. On the line's form, press **+ Rule**. The next free context is chosen for you.
2. Pick the **Debit** and **Credit** accounts. The list shows the class a context usually posts to; press
   **browse all** for any other account. For what clients owe and what you owe suppliers, pick the general
   account, 4111 or 4011, never the account of one client or one supplier.
3. Pick its **Tax Code** when the line carries VAT. A **Sale** rule lists the VAT you charge; a **Purchase**
   rule lists the input VAT you recover on a supplier's bill.
4. Press **Save Changes**.

The form suggests rules for a new line from its direction and its category, and for a billable line it
proposes the Sale rule too. Check them before you save. Someone who keeps the dictionary without the chart
of accounts still picks accounts from the list; **Create Account** is offered only to whoever may add one.

> **Tip:** An invoice that refuses a line names it: "Line #E002 Bank Charges has no Sale rule, so it cannot
> be posted on this document." Open that line here and add the rule.

[Watch: a line's posting rules](video:mds1-services-costs-rates@03:09)

### The Spend Tab {#mds-dict-spend}

Spend shows what was spent on a line over a period, in your base currency: what is **Estimated** on costing
sheets, what is **Committed** on purchase orders and payment requests not yet posted, and what is **Actual**
in the ledger.

1. Choose the period: **This month**, **Quarter**, **12 months** or **Custom**.
2. To narrow it to one file, search for it in **Operations file**.
3. Press a figure to list its documents under **Underlying Documents**.

You see only the documents of screens you may open: costing sheets with Costing, purchase orders with
Procurement, payment requests with Payment Requests, ledger figures with finance visibility. When something is
left out, the tab says so. A document in a currency with no rate on its day is left out of the totals and
counted apart.

### Import Dictionary Lines {#mds-dict-import needs="MOD-05 create"}

1. Press the ⋮ beside the gear, then **Import**.
2. Press **1 · Download Template** and fill it in, one line per row.
3. Press **2 · Upload Filled Sheet** and choose the file.
4. Check the preview: each row is valid or refused, with the reason. A name already in the dictionary is
   pointed out, so the same sheet is not imported twice.
5. Press **3 · Commit**, which counts the valid rows. **Export Rejected Rows (.xlsx)** downloads the refused rows to correct.

Only the first 2,000 rows of a sheet are read. The template's example row is skipped. A price in the sheet
is imported only if your role may set rates; otherwise the lines are imported without it, and the preview
says so.

### Dictionary Settings {#mds-dict-settings needs="MOD-05 edit"}

The gear opens **Dictionary Settings**, which has two tabs:

| Tab | What it is for |
|---|---|
| **Lines to Pair** | Links the two lines of one service: the one billed to the client and your own cost. Pick the other line, or press **Stands alone** when there is none |
| **Posting Review** | Compares the accounts of every line with the ones Praxis suggests. Press **Start the review**, then **Open in edit** on a line to correct it |

The sub-categories, the units, the client headings and the other lists the dictionary's forms pick from are in
[Operating Standards](#mds-standards). A link in the window opens them.

## Expense Rates {#mds-rates screen=/master/expense-rates}

Expense Rates holds what each dictionary line costs you, by carrier and container type. A costing sheet
reads it: for a line, a carrier and a container type, it takes the newest rate in force on the costing's
day, and falls back to the line's standard rate.

![The rate grid of a line](shot:mds-rates)

| Part | What it shows |
|---|---|
| The search box, the directions and **Sort by** | Find a line, as in the dictionary. The list pages at the bottom |
| **Rate History** | Opens the line on the dictionary's **Cost & Evolution** tab |
| **Standard Rate** | The rate when no carrier's rate applies |
| **Sea Carriers**, **Air Carriers**, **Land**, **Authorities**, **Other** | One grid per kind of carrier: a row per carrier, a column per container type for a line that varies by container type |
| A cell | The rate in force, or **Set** when there is none. A rate set for later shows under it, such as From 01 Jan 2027: 1,720,000 |
| **Apply One Rate to All** | Sets one rate for many carriers at once ([Apply One Rate to Many Carriers](#mds-rate-apply)) |
| **Add Carrier** or **Add Authority** | Adds the one that is missing, under its kind, for whoever may add to Operating Standards |
| The gear, **Carriers & Authorities** | Opens the carriers and authorities the grids list, in Operating Standards ([Carriers and Authorities](#mds-carriers)) |
| The ⋮ | Holds **Import** ([Import Expense Rates](#mds-rate-import)) |

A line marked **Varies by Container Type** has a column per container type, after **Any Type**. Only the
carriers that are active are listed.

[Watch: the rate grid of a line](video:mds1-services-costs-rates@03:38)

### Set a Rate {#mds-rate-set needs="MOD-10 edit"}

A rate is never edited once it has started: a new one closes it the day before, so the history stays
whole.

1. Select the line and open the tab of the carrier's kind.
2. Press the cell of the carrier and container type. The dialog shows the **Current Rate**, and the
   **Next Rate** if one is set for later.
   ![Setting a rate](shot:mds-rate-set)
3. Enter the **Rate**. Pick another currency with **Other Currency** if it is not your base currency.
4. Tick **Price includes VAT** if the figure you have includes VAT: the rate kept is the figure before VAT.
   A disbursement has no such box, because it carries no VAT of yours.
5. Choose **Effective From**, the day the rate starts. Under it, the dialog says what happens to the
   current rate.
6. Add a **Note** if it helps, and press **Save Rate**.

Saving a rate with the same start day as the current one replaces it: this corrects a rate typed the same
day. A rate set for a later day closes the current one the day before.

To take back a rate set for later, open its cell and press **Withdraw Rate**, then confirm. The current
rate stays in force after that day. A rate that has started cannot be withdrawn: set a new one instead.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| A rate from <date> is already set here. Withdraw it first, or start this rate after that day. | A rate set for later is in the way | Withdraw it, or start yours after that day |
| This rate has been in force since <date> and cannot be changed. Set a new rate from a later day. | You chose the start day of a rate that has already started | Choose a later **Effective From** |
| This rate has been in force since <date>, so it cannot be withdrawn. Set a new rate instead. | Only a rate set for later can be withdrawn | Set a new rate from the day it should change |
| A disbursement is always entered HT: it carries no VAT of ours, so “Price includes VAT” does not apply to it. | The line is a disbursement | Untick **Price includes VAT** |
| No VAT rate is set up for this line, so a VAT-inclusive price cannot be converted. Enter the HT figure instead. | The line has no tax code | Enter the figure before VAT, or give the line a tax code |
| Set the company's base currency first, or name a currency for this rate. | Your company has no base currency yet | Pick a currency with **Other Currency** |
| The rate cannot be negative. | The rate is below zero | Enter zero or more |

[Watch: setting a rate for later](video:mds1-services-costs-rates@04:00)
[Watch: withdrawing a rate set for later](video:mds1-services-costs-rates@04:35)

### Apply One Rate to Many Carriers {#mds-rate-apply needs="MOD-10 edit"}

1. Open the tab of the carriers' kind and press **Apply One Rate to All**.
2. Choose the **Container Type**, enter the **Rate**, its **Currency** and **Effective From**.
3. Every carrier is ticked: untick the ones that charge differently.
4. Press **Apply to**, which counts the ticked carriers.

Each ticked carrier's current rate closes the day before.

| Message | What it means | What to do |
|---|---|---|
| Tick at least one carrier. | No carrier is ticked | Tick one or more |

### Import Expense Rates {#mds-rate-import needs="MOD-10 create"}

1. Press the ⋮, then **Import**.
2. Press **Download Template** and fill it in: one rate per row, with the line's code, the carrier, the
   container type, the rate, its currency and its **Effective from** date as `dd/mm/yyyy`.
3. Press **Upload Filled Sheet** and choose the file.
4. Check the preview: **All**, **Valid** or **Rejected** rows, each refused row with its reason.
5. Press the button that ends **Valid Rows**, which counts them.

The rows are loaded oldest first, through the same rule as the grid: each rate closes the one before it
the day before it starts. A row without a currency takes your base currency.

## Operating Standards {#mds-standards screen=/master/operating-standards}

**Operating Standards** is one page for the lists every form picks from. A change here shows on every file,
quotation and rate at once. Everyone can read them; only whoever holds the Operating Standards right can add to
them and change them.

![The customs regimes in Operating Standards](shot:mds-standards)

The lists are on the left, in four groups. On a phone, pick one in **List** at the top.

| Group | Its lists |
|---|---|
| **Customs & Shipping** | **Customs Regimes**, **Incoterms**, **Container Types**, **Load Modes**, **Weight Units** |
| **Carriers** | **Carriers & Authorities**, **Provider Kinds** |
| **Documents** | **Document Types** |
| **Charges** | **Sub-Categories**, **Units**, **Proof Sources**, **Client Headings** |

The ⓘ beside a list's name says what the list is for and where it is used. Each list shows:

| Part | What it shows |
|---|---|
| The search box | Finds a value by its code or its name |
| **Sort by** | Sorts the list another way, such as by its last change |
| **All**, **Import**, **Export** | On **Customs Regimes** only: shows one direction |
| **Code**, **Name** | The code, and the name in both languages. A customs regime has its **CAMCIS** code and its **Old Code** |
| The other columns | What that list needs: **When to Use It** for a regime or an incoterm, **TEU** and **Size Key** for a container type, **Kilograms in One** for a weight unit |
| **Status** | **Active** or **Inactive**. **System** marks a value that shipped with the product |
| ↑ and ↓ | On **Client Headings** only: the order in which the headings are printed on quotations and invoices |

### Add a Value to a List {#mds-standard-new needs="MOD-84 create"}

1. Press the list on the left.
2. Press the button at the top right, such as **New Customs Regime** or **New Container Type**.
   ![The window of a new customs regime](shot:mds-standard-new)
3. Fill in the window. **Name (FR)** is always needed, and **Name (EN)** is the name an English form shows.
   The rest depends on the list:

   | List | What it also asks |
   |---|---|
   | **Customs Regimes** | The **CAMCIS Code**, the **Old Code** or both, the **Direction**, and **When to Use It** in each language |
   | **Incoterms** | The three letters, whether it is for **Sea and Inland Waterway Only**, and **When to Use It** |
   | **Container Types** | A **Code**, the **TEU**, the **Size Key** its rates are looked up by, the **Family**, the other names it is known by and the **Marks Token** printed in the marks and numbers |
   | **Weight Units** | The **Symbol** written after a figure, and the **Kilograms in One** |
   | The other lists | A code. Leave it empty and it is made from the name |

4. Press **Add to the List**. Every form offers the value at once.

### Change or Deactivate a Value {#mds-standard-edit needs="MOD-84 edit"}

1. Press **Edit** on its row, change what you need and press **Save Changes**. A code cannot be changed
   later, except a regime's **CAMCIS Code**. The name of an incoterm and the weight of a unit that shipped with
   the product cannot be changed either.
2. To stop offering a value, press **Deactivate** on its row and confirm. What already uses it keeps it.
3. To offer it again, press **Activate**.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The code <code> is already in this list. If it does not show, it was deactivated: activate it again. | The value exists already | Find it in the list and press **Activate** if it reads **Inactive** |
| Enter the French name. | **Name (FR)** is empty | Type it |
| Enter at least one of the two codes. | A customs regime has neither a CAMCIS code nor an old code | Type the one you have |
| An Incoterm code has 3 letters, like FOB. | The code is not three letters | Correct it |
| A container type needs a TEU greater than 0. | **TEU** is empty or zero | Enter it, such as `1` for a 20 feet container |
| A container type needs a size: its rates are looked up by it. | **Size Key** is empty | Type it, such as `20` |
| Say what one weighs in kilograms, more than 0. | **Kilograms in One** is empty or zero | Enter it, such as `1000` for a tonne |

### Carriers and Authorities {#mds-carriers needs="MOD-84 view"}

**Carriers & Authorities** lists who carries or handles the goods and who sets an official rate: these are
the rows of the grids in [Expense Rates](#mds-rates). Choose a **Kind** to see one only: **Shipping Line**,
**Airline**, **Haulier**, **Rail Operator**, **Barge Operator**, **Courier**, **Port Authority**, **Customs
Authority** or **Other**.

1. {needs="MOD-84 create"} To add one, press **New Carrier or Authority**, type its **Name**, choose its
   **Kind** and press **Add to the List**. Leave **Code** empty and it is made from the name. **Carrier Code**
   is its international code, such as the one a bill of lading or an air waybill starts with.
2. {needs="MOD-84 edit"} To stop using one, press **Deactivate** on its row and confirm.

Whoever opens operations files can also add a carrier from the file, by its name and kind. It then shows
here, ready for its rates.

> **Important:** New costings stop using a deactivated carrier's rates. Costings already made keep their
> figures.

| Message | What it means | What to do |
|---|---|---|
| The code <code> is already used by another carrier or authority of this kind. | Two carriers of a kind cannot share a code | Choose another code |
| Type a name. | **Name** is empty | Type it |

[Watch: carriers and authorities](video:mds1-services-costs-rates@05:04)

#### Related

- [Master Data · Clients, Suppliers and Corporate Entities](/master/clients)
- [Operations · Milestones](/operations/milestones)

```shot mds-service-types
open: /master/service-types
as: josiane
env: live
device: desktop
do:
  - fill: css=input[placeholder^="Search service"] = sea freight import
  - wait: 1500
marks:
  1: button "New Service Type" | Add a service
  2: checkbox "Show archived" | List the archived services too
  3: button "Edit" | Change its names and settings
  4: text "Ready" | What the service still needs
```

```shot mds-st-milestones
open: /master/service-types?tab=Milestones
as: brice
env: live
device: desktop
do:
  - fill: css=input[placeholder^="Search service"] = sea freight import
  - wait: 1500
  - click: button "Milestones"
  - wait: 800
marks:
  1: button "Edit Vessel arrived (ATA)" | Change this stage
  2: button "More for Vessel arrived (ATA)" | Move it, add one beside it, or take it off
```

```shot mds-st-late
open: /master/service-types
as: josiane
env: live
device: desktop
do:
  - click: button "Scheduling Policy"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: text "Also Tell" | Tick the roles that hear of late work
  2: button "Save Policy" | Keep your choice
```

```shot mds-st-chain
open: /master/service-types?tab=Milestones
as: brice
env: live
device: desktop
do:
  - fill: css=input[placeholder^="Search service"] = sea freight import
  - wait: 1500
  - click: button "Milestones"
  - wait: 800
  - click: button "Edit Vessel arrived (ATA)"
  - wait: dialog
crop: modal
marks:
  1: label "Share of the Time (%)" | The other stages adapt to it
  2: button "Save Changes" | The next file starts with it
```

```shot mds-st-dictionary
open: /master/service-types?tab=Dictionary
as: josiane
device: desktop
do:
  - fill: css=input[placeholder^="Search service"] = sea freight import
  - wait: 1500
  - click: button "Dictionary"
  - wait: 800
  - scroll: button "Remove #D028 from SEA_FREIGHT_IMPORT"
crop: viewport
marks:
  1: button "#D028" | Open the line in the dictionary
  2: button "Remove #D028 from SEA_FREIGHT_IMPORT" | Stop offering it with this service
```

```shot mds-st-commercial
open: /master/service-types?tab=Commercial
as: josiane
device: desktop
do:
  - fill: css=input[placeholder^="Search service"] = sea freight import
  - wait: 1500
  - click: button "Commercial"
  - wait: 800
  - scroll: button "Spend"
crop: viewport
marks:
  1: button "Sell" | Its quotations and proformas
  2: button "Spend" | Its costings, payment requests and supplier invoices
```

```shot mds-dictionary
open: /master/financial-dictionary
as: serge
device: desktop
do:
  - fill: css=input[placeholder^="Search code or name"] = bank charges
  - wait: 1500
marks:
  1: button "New Item" | Add a line
  2: checkbox "Show Inactive" | List the deactivated lines too
  3: button "Edit" | Change the line
  4: button "Deactivate" | Stop offering it on new documents
```

```shot mds-dict-new
open: /master/financial-dictionary
as: serge
device: desktop
do:
  - click: button "New Item"
  - wait: dialog
crop: modal
marks:
  1: radio "Revenue" | The direction, which the code follows
  2: css=[role="group"][aria-label="Apply as Core"] | Its services, many at once
  3: button "Next →" | The details, then the review
```

```shot mds-dict-posting
open: /master/financial-dictionary?tab=OHADA%20posting
as: serge
device: desktop
do:
  - fill: css=input[placeholder^="Search code or name"] = bank charges
  - wait: 1500
marks:
  1: button "OHADA Posting" | The line's posting rules
```

```shot mds-rates
open: /master/expense-rates
as: serge
device: desktop
do:
  - fill: css=input[placeholder^="Code or name"] = ocean freight
  - wait: 1500
  - click: text "Ocean Freight"
  - wait: 800
  - click: button "Sea Carriers"
  - wait: 800
marks:
  1: link "Rate History" | Its rates over time
  2: button "Apply One Rate to All" | One rate for many carriers
  3: cell "Maersk, 20'" | The rate in force, and one set for later
  4: button "Carriers & Authorities" | Who a rate can be set for
```

```shot mds-rate-set
open: /master/expense-rates
as: serge
device: desktop
do:
  - fill: css=input[placeholder^="Code or name"] = ocean freight
  - wait: 1500
  - click: text "Ocean Freight"
  - wait: 800
  - click: button "Sea Carriers"
  - wait: 800
  - click: cell "CMA CGM, 20'"
  - wait: dialog
crop: modal
marks:
  1: [role="dialog"] input[type="number"] | The new rate
  2: [role="dialog"] input[placeholder="dd/mm/yyyy"] | The day it starts
  3: button "Save Rate" | Saves it
```

```shot mds-standards
open: /master/operating-standards
as: serge
device: desktop
marks:
  1: button "Container Types" | Another list
  2: searchbox "Search Customs Regimes" | Find a code or a name
  3: button "New Customs Regime" | Add one
```

```shot mds-standard-new
open: /master/operating-standards
as: serge
device: desktop
do:
  - click: button "New Customs Regime"
  - wait: dialog
crop: modal
marks:
  1: textbox "CAMCIS Code" | The code of today, the old one, or both
  2: button "Add to the List" | Every form offers it at once
```
