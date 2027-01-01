---
title: Master Data · Clients, Suppliers and Corporate Entities
area: master
summary: Add and keep your clients, suppliers and your own companies: their papers, contacts, banks and terms, activating them, importing a list, and the changes that wait for approval.
covers: client/src/features/masterdata/client-360.tsx, client/src/features/masterdata/suppliers.tsx, client/src/features/masterdata/clients.tsx, client/src/features/masterdata/party-360.tsx, client/src/features/masterdata/pending-changes-card.tsx, client/src/features/masterdata/activation-refusal.tsx, client/src/features/masterdata/signatories-tab.tsx, client/src/features/portal/client-email-papers.tsx, client/src/features/vault/compliance-request-dialog.tsx, client/src/features/masterdata/corporate-entities.tsx, client/src/features/masterdata/entity-360.tsx, client/src/features/masterdata/entity-filing-calendar.tsx, client/src/features/masterdata/import-parties.tsx, src/modules/master/client_master, src/modules/master/supplier_master, src/modules/master/corporate_entity, src/modules/master/party-lifecycle.service.js, src/modules/master/party_signatory, src/modules/master/_shared
---

Three registers sit at the start of Master Data: the companies you bill (**Clients**), the companies you
buy from (**Suppliers**) and your own companies (**Corporate Entities**). Every operations file,
quotation, invoice and purchase order is written against one of them. Sales and operations people add a
client; finance and accounting add a supplier and keep the banks and terms; an administrator keeps your
own companies.

A client or a supplier starts as a **Draft** and becomes **Active** once its papers are in. A client's must
also be checked and still valid. In LIVE, the
changes that matter (its status, its legal name, its credit limit, a bank account, a tax number) wait for
someone to approve them. In TEST everything applies at once, so you can practise.

## Who Can Do What {#mdp-access}

What you can do on these screens depends on your role. These are the roles a new company starts with;
your administrator can change them in [Control · Roles](/control/roles).

| Role | Clients | Suppliers | Corporate Entities |
|---|---|---|---|
| Super Admin | See, add, change, discard | See, add, change, discard | See, add, change, remove |
| Finance | See, change | See, add, change | See, add, change |
| Accountant | See, change | See, add, change, discard | See, add, change, remove |
| Sales | See, add, change | See | See |
| Operations, Management and the other roles | See | See | See |
| CEO | Everything | Everything | Everything |

A button you cannot use is not drawn. Someone who can only see a register finds the list and every page,
with no **New Client**, no **Edit** and no **Client Actions** menu.

Who **approves** a change is not a role here. It is your company's approval chain for that register, in
[Control · Approval Chains](/control/approval-chains): the CEO, until your company changes it
([Changes That Wait for Approval](#mdp-approvals)).

One step is the approver's own: **Verify** on a paper's row ([Add a Paper](#mdp-document-add)).

## Clients {#mdp-clients screen=/master/clients}

Clients lists every company you bill, with the selected one's page beside the list.

![The Clients list and a client's page](shot:mdp-clients)

| Part | What it shows |
|---|---|
| The search box | Finds a client by name, legal name, trading name, reference, NIU or email, and by a code it had before its code was renumbered. It searches every client, not only those shown |
| **Sort by** | Sorts the list another way, such as by its last change |
| The list | Every client, by name, with its status: Draft, Active, Suspended, Deactivated or Archived. In grey, the day it was last changed. More than a page of clients pages at the bottom |
| **New Client** | Opens the form to add a client ([Add a Client](#mdp-client-new)) |
| The gear | Opens **Master Data Settings** ([Master Data Settings](#mdp-settings)) |
| The ⋮ beside the gear | Holds **To Review** with the number waiting ([Account Opening Applications](#mdp-applications)), **Import** ([Import Clients or Suppliers](#mdp-import)) and **Account Opening Form** ([The Account Opening Form](#mdp-account-opening)) |
| The page | The selected client's page ([A Client's or Supplier's Page](#mdp-party-360)) |

A link to a client from anywhere else, such as Ctrl+K, a notification or an approval, opens this screen on
that client, even when it is not on the page of the list you see.

On a phone, the list fills the screen. Press a client to open its page, and press back to return to the
list.

### Find a Client {#mdp-client-find}

1. Open [Master Data · Clients](/master/clients).
2. Type part of the name, the reference such as `SBX-CL-0001`, the NIU or the email in the search box.
3. Press the client in the list. Its page opens beside the list.

You can also press Ctrl+K anywhere and type the client's name.

[Watch: finding a client](video:mdp1-clients-and-suppliers@01:21)

### Add a Client {#mdp-client-new needs="MOD-03 create"}

1. Open [Master Data · Clients](/master/clients).
2. Press **New Client**. ![The New Client form](shot:mdp-client-new)
3. Fill in the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Country** | Where the client is registered. It decides which registrations and papers it is asked for | Yes |
   | **Legal Name** | The name on its trade register extract, such as *Société Anonyme des Brasseries Mont Fébé* | Yes |
   | **Trading Name** | The name it trades under, if different | No |
   | **Category** | The kind of client, from your list, such as Shipper, Consignee, Business Partner or Both | No |
   | **Industry**, **Website** | What it does, and its site | No |
   | NIU (Taxpayer Number) | Its taxpayer number, such as `M0100CL0001`. Tick **No NIU** for a client that has none, such as a foreign company | Depends on your settings |
   | RCCM (Trade Register) | Its trade register number | No |
   | **Corporate Entity** | Which of your companies bills it. Only active companies are offered | No |
   | **Contact Name**, **Contact Email**, **Contact Phone** | The person you deal with. They become its primary contact | No |
   | **Address Line**, **City** | Its address. It becomes its primary address | No |
   | **Account Manager** | The colleague who looks after it. They are told first when the client writes, sends a document or asks for a quote | No |
   | **Also Notify** | Colleagues told too, with the account manager and the CEO. **Add a Person** adds one | No |
   | **Payment Terms (Days)** | How many days it has to pay, such as `30` | No |
   | Credit Limit | The most it may owe you, in your company's currency | No |
   | **Currency** | The currency it is invoiced in when a document does not say | No |
   | **Billing Email** | Where invoices and receipts are sent | No |
   | **Phone** | The company's own number. A contact's number goes with the contact | Yes |
   | **Language** | English or French: the language of the papers, signing links and emails it receives. With nothing chosen, they are in English | No |
   | **Withholding Agent** | Tick it if the client withholds tax on what it pays you | No |

4. Press **Create Client**. The client is saved as a **Draft** and its page opens. Its **Required to
   Activate** list says what it still needs ([Activate a Client or Supplier](#mdp-activate)).

A client who accepts a quotation online is made for you, from what they gave on the website. When it
lacks a field your company requires, it is still saved as a **Draft** so its operations file can open,
and Finance gets a notification naming what to complete before the first invoice.

Your company can make more fields required in [Master Data Settings](#mdp-settings). A required field
shows a `*`.

If a client with the same name, NIU or email is already on file, the form shows **Possible duplicates**
with the records that look alike. Open the one that is the same company rather than adding it twice.
**Continue anyway** hides the warning when it is a different company.

[Watch: adding a client](video:mdp1-clients-and-suppliers@01:38)

### Change a Client's Details {#mdp-client-edit needs="MOD-03 edit"}

1. Open the client on [Master Data · Clients](/master/clients).
2. Press **Edit** at the top of its page. The same form opens, filled in.
3. Change what you need and press **Save Changes**.

In TEST the change applies at once. In LIVE, a change to the legal name or the credit limit says **Sent
for approval** and waits on the page until it is decided ([Changes That Wait for Approval](#mdp-approvals)).
The rest applies at once.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Client created | The client is saved as a draft | Add its papers, then activate it |
| Sent for approval | The change waits for your company's approver (LIVE only) | Nothing: you are told when it is decided |
| Not an email address. | An email field is not an address | Correct it |
| Enter the contact's name, or empty the email and the phone. | A contact's email or phone was typed without a name | Type **Contact Name**, or empty the two boxes |
| Enter a whole number of days. | **Payment Terms (Days)** is not a whole number | Type a number such as `30` |
| Cannot be negative. | An amount is below zero | Enter `0` or more |
| Use a 3-letter currency code. | The currency is not a code such as `XAF` | Pick one from the list |

#### Related

- [A Client's or Supplier's Page](#mdp-party-360)
- [Import Clients or Suppliers](#mdp-import)

## A Client's or Supplier's Page {#mdp-party-360 screen=/master/clients}

A client's page, and a supplier's, holds everything about it: its standing, its money, its papers and
people, and what it is working on with you.

![A client's page](shot:mdp-client-page)

| Part | What it shows |
|---|---|
| The name | Its legal name, and its reference and NIU under it, such as *SBX-CL-0001 · NIU M0100CL0001* |
| The compliance pill | **OK**, **Warn**, **Escalated**, **Onboarding** while a draft is being set up, or **Documents Missing** when an active record lacks a paper |
| **Papers Not Checked Yet** | A client's required paper is on file and nobody has checked it. Press it to open **Documents** |
| The status pill | Draft, Pending Review, Active, Suspended, Deactivated or Archived |
| **Verified** | Someone has checked its papers against the originals ([Verify a Client or Supplier](#mdp-verify)) |
| AVL Approved | A supplier on your approved vendor list (suppliers only) |
| The envelope | Writes an email to it, when it has an email address |
| **Edit** | Opens its details form |
| The ⋮ (**Client Actions** or **Supplier Actions**) | Everything else you may do to it ([Actions on a Client or Supplier](#mdp-lifecycle)) |
| The figures | A client's **Outstanding**, **Overdue**, **Credit Available**, **YTD Revenue** and **Files in Progress**. A supplier's **Payables**, **Overdue**, **YTD Spend** and **Open POs** |

Under the figures are its tabs. A number beside a tab counts what it holds.

| Tab | What it holds |
|---|---|
| **Overview** | Who is told about it, its compliance, its aging and, for a supplier, its scorecard and terms |
| **Documents** | Its papers, their scans and whether each is verified ([Papers and Scans](#mdp-documents)) |
| **Contacts** | The people you deal with there, with **Message**, **Email**, **Call** and **WhatsApp** on each. A contact can have a **Language** of their own |
| **Signatories** | Who may sign for the client ([Say Who May Sign for a Client](#mdp-signatories)) (clients only) |
| **Addresses** | Its addresses, the primary one first |
| **Banks** | Its bank and mobile money accounts. An account number shows hidden until a finance person reveals it |
| **Registrations** | Its tax and trade numbers, one row per kind and country: NIU, RCCM and others |
| **Owners** | Its beneficial owners |
| **Operations** | Its operations files, with their status, milestone and value (clients only) |
| **Quote Requests** | Every request for a quotation it has made (clients only) |
| **Financial** | Its invoices, or for a supplier its bills, with their status, due date and total |
| **Portal** | Who at the client may sign in to your client portal, what you asked them for and the payments they reported. **Ask the Client** asks for a document or an answer, by email and in the portal at once (clients only, when your company has the portal) |
| **Messages** | What the client wrote from the portal (clients only) |

A tab or figure from an area your role cannot open is not drawn. A salesperson, for example, sees no
**Operations**, **Financial** or **Portal** tab and no **Files in Progress**.

On **Contacts**, **Addresses**, **Banks**, **Registrations** and **Owners**, press **+ Add** to add a row.
Each row has **Edit**, **Set as Primary** where it applies, and **Remove**, which asks first.

[Watch: a client's page and its tabs](video:mdp1-clients-and-suppliers@02:40)
[Watch: a client's page on a phone](video:mdp1-clients-and-suppliers@04:05)

### The Overview Tab {#mdp-overview}

| Card | What it shows |
|---|---|
| **Account Manager** | The colleague who looks after the client, with **Assign**, or **Change** and **Remove** once someone is named. Until someone is, the client's messages go to your client inbox team |
| **Also Notify** | Colleagues told too. **Add a Person** adds one |
| Told about this client | Who is told when the client writes, sends a document or asks for a quote: in the app, by phone notification and by email |
| **Compliance** | **Required to Activate**: what it still needs before it can be activated. Below it, compliance issues on an active record, such as a paper that expires soon. **No open flags.** when there is nothing |
| **Aging** | What it owes you by age: **Current**, **1-30**, **31-60**, **61-90** and **90+** days. A supplier shows **Aging (Payables)**, what you owe it |
| **Possible Duplicates** | Other records that look like the same company, with **Merge** ([Merge a Duplicate](#mdp-merge)) |
| **AVL Scorecard** | A supplier's score out of 100, overall and for compliance, fulfilment, claims, disputes, responsiveness and safety (suppliers only) |
| **Supplier Terms** | A supplier's **Payment Methods**, **Rating**, **Withholding Rate** and **Non-Resident** (suppliers only) |
| **Record Details** | When the record was created, last changed and approved, and by whom. Shown only to whoever may approve in that register |

[Watch: the Overview tab](video:mdp1-clients-and-suppliers@03:40)

### Assign an Account Manager {#mdp-account-manager needs="MOD-03 edit or MOD-64C edit"}

1. Open the client and stay on **Overview**.
2. Press **Assign** on **Account Manager**, or **Change** if someone is named.
3. Pick the colleague and save. They are told about the client from now on.
4. To tell more people, press **Add a Person** under **Also Notify**.

### Papers and Scans {#mdp-documents}

**Documents** lists a client's or supplier's papers: its trade register extract, its taxpayer card, its
tax compliance certificate (ACF) and the others your company asks for.

![A client's papers](shot:mdp-client-documents)

| Column | What it shows |
|---|---|
| **Type** | The kind of paper, such as *Business Licence / RCCM* |
| **Number** | The number printed on it |
| **Expires** | When it runs out, if it does. It is flagged on **Overview** as the day approaches |
| **Scan** | Whether a scan is on file |
| **Verification** | Whether someone checked the scan against the original |
| **File** | **View** opens the scan; **Replace** puts a new one in its place |

A client's paper counts towards activation only once its scan is on file, verified and not expired. A
supplier's counts once its scan is on file. You can record a paper first and attach the scan later.

For a client, two more lists can stand above the papers: what it sent from the portal, and **Received by
Email**, the files attached to its emails
([File a Paper a Client Sent by Email](#mdp-document-email)).

[Watch: papers and scans](video:mdp1-clients-and-suppliers@04:19)

### Add a Paper {#mdp-document-add needs="MOD-03 create or MOD-04 create"}

1. Open the client or supplier and press **Documents**.
2. Press **+ Add**.
3. Pick the **Type**, and fill in when it was **Issued** and when it **Expires**, if it does. Its
   **Number** is given when it is saved.
4. Attach the scan, a PDF or a clear photo, under **Document File**, and press **Add Document**. The
   row reads **Scanned**.
5. Once you have checked the scan against the original, press **Verify** on its row. The row reads
   **Verified**.

Verifying a paper is the approver's step: it takes the register's approve right, which a new company
gives only to the CEO. Anyone who adds papers sees **Verify** only if their role holds it.

Press **Remove** on a row to take a paper away. You are asked first, and its file goes to the
[Library · Trash](/library/trash) for 30 days.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Attach a scan before verifying this document. | The paper has no scan yet | Attach the scan, then press **Verify** |
| The attached scan is not ready yet. | The scan is still being stored | Wait a moment and press **Verify** again |
| Scan attached: the document is now marked scanned. | The scan is on file | Press **Verify** once you have checked it |

[Watch: adding a paper and its scan](video:mdp1-clients-and-suppliers@05:29)
[Watch: verifying the papers](video:mdp1-clients-and-suppliers@06:13)

### Ask a Client for Its Papers {#mdp-document-ask needs="MOD-29 edit or MOD-65 edit"}

1. Open the client and press **Documents**.
2. Press **Request from Client**. **Request Documents** opens, with the papers still missing already ticked.
3. Choose the mailbox to send from and check the address in **To**. You can type another one.
4. Tick what you need. **Other: describe it** asks for a paper that is not in the list, and **Due by
   (Optional)** says when you want them.
5. Check the **Language**, the **Subject** and the **Message**. The list of papers is added under your message.
6. Press **Send Request**, or the same button, which gives the number, when you ask for several.

The client receives one email, and the request also stands in its portal. The files it sends in reply come
back to you to check.

If you have no mailbox to send from, the people who use the client portal are asked there only. When there is
nobody, nothing is sent: press **Connect a Mailbox** first.

### File a Paper a Client Sent by Email {#mdp-document-email needs="MOD-03 create, MOD-03 edit"}

**Received by Email**, on a client's **Documents**, lists the files attached to its emails that nobody has
filed yet, with the day each one came. It says when a file answers your request, and what kind of paper it
probably is.

1. Press **View** to read the file, or **Open the Email** to read what came with it.
2. Press **Match**. The window to add a document opens, with the file already in.
3. Check the **Type**, fill in when it **Expires**, and press **Match**. The paper joins the list.
4. Once you have checked it, press **Verify** on its row.

Press **Not a Document** for a file that is not one of the client's papers, such as a picture in a signature.
It leaves the list, and the email keeps it.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No mailbox to send from. | You have no mailbox, and nobody at the client uses the portal | Press **Connect a Mailbox**, then ask again |
| Request recorded. TEST mode holds the email: nothing is delivered. | You are in TEST, where no email leaves | Nothing |
| Say which document this is. | You matched a file without its type | Choose the **Type** |

### Say Who May Sign for a Client {#mdp-signatories needs="MOD-03 edit or MOD-20 edit"}

Only the people listed on **Signatories** can accept a quotation or sign a paper online for the client. The
code to sign goes to their own email address, and to no other.

1. Open the client and press **Signatories**.
2. Press **+ Add**. ![Adding a person who may sign for a client](shot:mdp-client-signatory)
3. Pick the person in **Copy From a Contact**, or type their **Full Name** and **Email**. The name must be the
   one they write when they sign. Accents, capitals and the order of the names do not matter.
4. Under **May Sign**, leave ticked only the papers they may sign: **Quotations**, **Transit Orders**,
   **Delivery Notes**, **Any Other Paper**. A storekeeper, for example, signs delivery notes only.
5. Press **Add Signatory**.

The three dots on a person hold **Edit**, **Stop Signing** and **Remove**. What they have signed stays signed.
**Let Them Sign Again** gives the right back.

When somebody who is not on the list tries to sign, they are refused and the person who looks after the client
gets an alert. The alert opens this tab with that person ready to add. A lead has the same tab, and its
signatories follow it when it becomes a client.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Nobody can sign online for this company yet | The list is empty | Press **+ Add** |
| Choose at least one paper. | Nothing is ticked under **May Sign** | Tick what they may sign |

## Actions on a Client or Supplier {#mdp-lifecycle screen=/master/clients needs="MOD-03 edit or MOD-04 edit"}

Everything you do to a client or supplier other than editing it is in the ⋮ at the top of its page,
**Client Actions** or **Supplier Actions**. It offers only what applies to this record now.

![The Client Actions menu](shot:mdp-client-actions)

| Action | What it does | Offered when |
|---|---|---|
| **Verify** | Records that its papers were checked against the originals | Every required paper has a verified scan that has not expired, and it is not yet verified |
| **Activate** | Marks it active once its papers and its details are complete. Only an active, verified supplier can be given a purchase order | It is a draft, pending review, suspended or deactivated |
| **Convert to Supplier** or **Convert to Client** | Starts the same company in the other register | It has no counterpart yet, and you may add to the other register |
| **View Supplier** or **View Client** | Opens its counterpart | It has one, and you can open that register |
| **Unblock** | Lifts a block | It is blocked |
| **Deactivate** | Stops it being chosen on new work. It can be activated again | It is active, suspended or pending review |
| **Deactivate Instead** | Offered in place of discarding a draft that already has history | A draft with files, quotations or invoices |
| **Block** | Stops all work with it, with a reason | It is not blocked |
| **Discard Draft** | Deletes a draft that was never used | It is a draft with no history, and you may discard |

The destructive ones, **Deactivate**, **Block** and **Discard Draft**, are at the bottom and ask first.

[Watch: the Client Actions menu](video:mdp1-clients-and-suppliers@06:44)

### Activate a Client or Supplier {#mdp-activate needs="MOD-03 edit or MOD-04 edit"}

1. Open the record. On **Overview**, read **Required to Activate**: each line is a paper or a field it
   still needs, such as *Legal name not set* or *Missing Business Licence / RCCM*. Press a paper to open
   **Documents**.
2. Add what is missing: the legal name with **Edit**, each paper with its scan on **Documents**
   ([Add a Paper](#mdp-document-add)).
3. For a client, each required paper must also be verified and not expired. Press **Verify** on its row, or
   replace the one that has expired: it shows as a compliance issue, not under **Required to Activate**.
4. When **Required to Activate** is gone and no required paper has expired, press the ⋮ and **Activate**.

If anything is still missing, Activate refuses and lists it at the top of the page. Press a paper in that list
to open **Documents**. Nothing changes until the list is clear.

A client that is not active yet can still accept a quotation and have a file opened.

In TEST it is active at once. In LIVE it says **Sent for approval** and becomes active when your
approver approves it.

[Watch: Activate refuses and says what is missing](video:mdp1-clients-and-suppliers@04:58)
[Watch: activating once the papers are verified](video:mdp1-clients-and-suppliers@06:28)

### Verify a Client or Supplier {#mdp-verify needs="MOD-03 edit or MOD-04 edit"}

1. Check each paper's scan against the original, and press **Verify** on each row on **Documents**.
2. Press the ⋮ and **Verify**. The **Verified** pill appears beside the status. A supplier also becomes
   AVL Approved.

### Block or Unblock {#mdp-block needs="MOD-03 edit or MOD-04 edit"}

Block a client or supplier you must stop working with now, such as a sanctions hit or a fraud.

1. Press the ⋮ and **Block**.
2. Write the reason. It shows at the top of the record to everyone, after **Blocked**.
3. Press **Block**.

To lift it, press the ⋮ and **Unblock**. Both wait for approval in LIVE.

[Watch: blocking a client](video:mdp1-clients-and-suppliers@07:10)

### Deactivate {#mdp-deactivate needs="MOD-03 edit or MOD-04 edit"}

1. Press the ⋮ and **Deactivate**.
2. Read what it does: it can no longer be chosen on new files, quotations or invoices (or new purchase
   orders, for a supplier). What already exists stays.
3. Press **Deactivate**. To use it again later, press **Activate**.

[Watch: deactivating a client](video:mdp1-clients-and-suppliers@06:58)

### Discard a Draft {#mdp-discard needs="MOD-03 delete or MOD-04 delete"}

A draft added by mistake and never used can be deleted.

1. Press the ⋮ and **Discard Draft**.
2. Read what goes with it: its contacts, addresses, registrations, documents and portal access. A full
   copy is kept in the audit trail.
3. Press **Discard Draft Client** (or **Discard Draft Supplier**).

A draft that already has files, quotations or invoices cannot be discarded: the menu offers **Deactivate
Instead**.

[Watch: discarding a draft](video:mdp1-clients-and-suppliers@07:24)

### Convert to the Other Register {#mdp-convert needs="MOD-03 create or MOD-04 create"}

A company you bill can also become one you buy from, and the other way round.

1. Press the ⋮ and **Convert to Supplier** (or **Convert to Client**).
2. Confirm. A draft starts in the other register with the same legal name and registrations, linked to
   this one. Its banks, contacts and addresses start empty.
3. Complete and activate the new draft there. **View Supplier** (or **View Client**) now opens it.

### Merge a Duplicate {#mdp-merge needs="MOD-03 edit or MOD-04 edit"}

When the same company was added twice, **Possible Duplicates** on **Overview** lists the other record.

1. Open the record you want to keep.
2. Press **Merge** on the duplicate in **Possible Duplicates**. **Merge Duplicate** opens, with the
   **Survivor (Kept)** and the **Loser (Archived)**, and the records that will move across.
3. Type the survivor's reference to confirm, such as `SBX-CL-0001`, and press **Merge**.

Everything on the duplicate moves to the survivor, its names are kept as aliases, and it is archived,
never deleted.

> **Important:** A merge cannot be undone from the screen.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Client activated, Supplier activated | It is active (TEST, or approved in LIVE) | Nothing |
| Sent for approval | The action waits for your company's approver (LIVE only) | Nothing: you are told when it is decided |
| This client cannot be activated yet. Put these right first: | Activate refused: the lines under it are still needed, such as *Business Licence / RCCM not checked yet* | Put each one right, then press **Activate** again |
| Cannot verify yet: every required document needs a verified scan on file that has not expired. | A required paper has no verified scan, or has expired | Attach and verify it on **Documents** |
| This client is blocked. Unblock it before verifying it. | A blocked record cannot be verified | Press **Unblock** first |
| A block reason is required. | **Block** needs a reason | Write why |
| Only a draft client can be discarded. Deactivate instead. | It is no longer a draft | Press **Deactivate** |
| This client already has operations files (2). Deactivate instead. (for example) | It has history, so it cannot be deleted | Press **Deactivate Instead** |
| A record cannot be merged into itself. | Survivor and duplicate are the same record | Pick the other record |
| That record has already been merged. | The duplicate was merged before | Nothing to do |
| Merge submitted for approval | The merge waits for your approver (LIVE only) | Nothing |
| Records merged | The duplicate is merged and archived | Nothing |

## Changes That Wait for Approval {#mdp-approvals screen=/master/clients}

In LIVE, a change that matters is not made by the person who asks for it. It waits for your company's
approver. In TEST nothing waits.

| Waits for approval in LIVE | |
|---|---|
| Clients and suppliers | Activating, deactivating or any status change, the legal name, the credit limit, a bank account, a tax number, **Verify**, **Block** and **Unblock**, and **Merge** |
| Corporate entities | A change of status |

Who approves is your company's approval chain for that register: *Client change approval*, *Supplier
change approval* and *Corporate entity change approval*, in
[Control · Approval Chains](/control/approval-chains). Each starts with one step, the CEO. Your company
can change it there: a head of operations, finance, several steps in turn.

![A change waiting on a client's page](shot:mdp-pending-change)

1. When you raise one of these changes, the screen says **Sent for approval**. The change shows at the top
   of the record under **Changes Waiting for Approval**, with **Pending Approval**, what changes from and
   to, who raised it, who decides it and the reason.
2. Your approver is told. They see it on the record and in [Control · Approvals](/control/approvals),
   named after the client, supplier or company.
3. They press **Approve**, or **Reject** with the reason. The change applies, or not, and you are told.

You never approve your own change: the card says **You raised this, so someone else decides it.** The CEO
can decide their own with **Approve as CEO** or **Reject as CEO**, and that is recorded as such in the
audit trail.

[Watch: a change that waits in LIVE](video:mdp1-clients-and-suppliers@07:44)
[Watch: where the approval chain is set](video:mdp1-clients-and-suppliers@08:38)

### Approve or Reject a Change {#mdp-approve}

1. Open the record from the notification, or from [Control · Approvals](/control/approvals).
2. Read **Changes Waiting for Approval** at the top of the record: what changes, from what to what, who
   raised it and why.
3. Press **Approve**. Or press **Reject**, write the **Reason for Rejection** (the person who raised it
   reads it) and press **Reject Change**.

[Watch: approving a change as the CEO](video:mdp1-clients-and-suppliers@08:07)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Change approved | It is applied | Nothing |
| Change rejected | It is not applied; the person who raised it reads your reason | Nothing |
| You raised this change, so someone else must approve it. | You tried to approve your own change | Leave it to your approver |
| This change was already approved. (or rejected) | Someone decided it first | Nothing |

#### Related

- [Control · Approval Chains](/control/approval-chains)
- [Read an Alert or an Approval](#ws-today-alerts)

## Suppliers {#mdp-suppliers screen=/master/suppliers}

Suppliers works like [Clients](#mdp-clients): the list, the search, the page beside it and the same
actions. What differs is what a supplier needs for you to pay it.

![The Suppliers list and a supplier's page](shot:mdp-suppliers)

A supplier's page has **Overview**, **Documents**, **Contacts**, **Addresses**, **Banks**,
**Registrations**, **Owners** and **Financial**. Its figures are **Payables**, **Overdue**, **YTD
Spend** and **Open POs**, and its **Overview** adds the **AVL Scorecard** and **Supplier Terms**. Press a
figure to see the bills or the purchase orders behind it, each in its own currency.

[Watch: Suppliers and a supplier's bank](video:mdp1-clients-and-suppliers@09:06)

### Add a Supplier {#mdp-supplier-new needs="MOD-04 create"}

1. Open [Master Data · Suppliers](/master/suppliers).
2. Press **New Supplier**.
3. Fill in the form. **Country** and **Legal Name** are needed. Beyond what a client has:

   | Field | What to enter |
   |---|---|
   | **Category** | The kind of supplier, such as Shipping Line, Transporter or Customs Broker. **+** adds a category that is missing |
   | **Payment Methods** | How you pay it: **Bank Transfer**, **Cheque**, **Cash**, **Mobile Money**, one or several |
   | **Withholding Rate (%)** | The tax withheld on its invoices, when it differs from the rule for where it is resident |
   | **Email** | Where purchase orders are sent |
   | **Rating** | Your rating of it, 1 to 5 |
   | **Non-Resident for Withholding** | Tick it for a supplier taxed as foreign |

4. Press **Create Supplier**. It is saved as a **Draft**: add its papers and its bank account on
   **Banks**, then activate it ([Activate a Client or Supplier](#mdp-activate)).

[Watch: adding a supplier](video:mdp1-clients-and-suppliers@09:12)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Rating is 1 to 5. | The rating is out of range | Pick 1 to 5 |
| Enter a percentage between 0 and 100. | **Withholding Rate (%)** is out of range | Correct it |
| Type the full number: a hidden value cannot be saved. | A bank number was left hidden while editing | Type the whole number |
| Bank account added | The account is saved (TEST), or waits for approval (LIVE) | Nothing |

## The Account Opening Form {#mdp-account-opening screen=/master/clients needs="MOD-03 create or MOD-03 edit"}

A company that wants to open an account fills your Account Opening Form online, in English, French or
German, and signs it with a code sent to its email. It becomes a client of the company whose link it
used, **Pending Review**, and waits in **To Review** for its decision. The signatory receives the signed
copy by email at once, with a link to follow the application.

Each of your companies has its own link and its own form. The standard form asks for the company's details
(the registration numbers its country uses), its billing and delivery addresses, its accounting and
operations contacts, how it would like to pay, and its papers: the register extract, the legal
representative's ID, the tax compliance certificate (ACF) of a company registered in Cameroon, and a power
of attorney when somebody else signs. Everything beyond what an account cannot be opened without can be
taken off, renamed or added to ([Change What the Form Asks](#mdp-account-opening-edit)).

Payment terms on the form are a request. The client is told they are agreed after your credit review.

### Send the Form to a Company {#mdp-account-opening-share needs="MOD-03 create or MOD-03 edit"}

1. Open [Master Data · Clients](/master/clients), press the ⋮ beside the gear and **Account Opening Form**.
2. If you have more than one company, pick it under **Company**. The first time, press **Create Link**.
3. Pick the **Language** of the email and press **Share by Email**. The message opens ready to send, with
   its subject and the link: choose the mailbox to send from, add the addresses and send it.

**Copy Link** copies the link to paste anywhere else. The company can still change the form's language
itself, unless your business papers are in one language only: the form, its email and its page are then in
that language, and none is asked for. The same form opens from the open an account link on your website and on the client portal's sign-in
page.

### Change What the Form Asks {#mdp-account-opening-edit needs="MOD-03 edit"}

On **Form** in the same window, for the company picked:

1. Press the switch beside a line to take it off the form, such as **IBAN**. Press it again to bring it back.
2. Tick **Required** when the form cannot be sent without the answer. **By Country** means the client's
   country decides, as for registration numbers.
3. Press a line's name to open the rest: its **Name** and a **Help Line** in English, French and German, the
   countries it is **Asked In**, and **Name It Differently in Some Countries**.
4. Press **Add a Question** at the end of a section for an answer of your own: text, a number, a date, yes or
   no, or one of several choices.
5. Under **Papers**, press **Add a Paper**. A paper from your document list is ready named, and one that belongs
   to a country is asked only of companies from there. The tax compliance certificate (ACF) is there already,
   required of companies registered in Cameroon: clear **Required**, or press its switch, if you do not need it.
6. Press **Preview** to read the form as a company from a given country, in each language.
7. Press **Publish Form**. Companies filling the form from then on see the change.

The lines marked **Always asked** can be renamed but not taken off: the company's name, country and
address, and who signs with which email. Applications already signed keep the form they were signed on.

The ⋮ on the tab has **Restore the Standard Form**, and **Copy From** to start from another of your companies'
forms. Both change the form on screen only, until you publish it.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This form was published by someone else | A colleague published this company's form while you were changing it | Press **Load Their Form**, then make your changes again |
| Leave without publishing? | Your changes are not on the form yet | **Keep Editing** and publish, or **Discard Changes** |

### Print the Blank Form {#mdp-account-opening-print}

For a company that wants paper, press **Print Blank Form** in the language picked. The form prints on
your company's letterhead, with every section and the signature boxes. Once it is signed, its details are
entered as a client the usual way ([Add a Client](#mdp-client-new)).

### Settings of the Form {#mdp-account-opening-settings needs="MOD-03 edit"}

On **Settings** in the same window:

| Setting | What it does |
|---|---|
| **Colleagues Told** | The people told in the app, on their phone and by email, beside whoever approves ([Who Is Told, and When](#mdp-account-opening-told)) |
| **Other Addresses** | Addresses emailed each signed application, for a shared mailbox or somebody outside Praxis |
| **SEPA Creditor ID** | With one, the form offers SEPA direct debit and the mandate is signed with it |
| **Terms** | The website legal page the declaration's terms open |
| **Payment Terms Line** | The sentence under the payment terms a company asks for, in each language |
| **Declaration, EU Companies** and **Declaration, Other Companies** | What the signatory declares above the signature, in each language |

Press **Save Settings**. **Accepting applications** pauses the link without changing it. **Replace Link**
makes a new one: the old link stops working at once, and applications already started carry on.

### Who Is Told, and When {#mdp-account-opening-told}

| When | Who is told |
|---|---|
| An application is signed | Whoever approves it, **Colleagues Told** and **Other Addresses** |
| It is approved or declined | The company by email, and **Colleagues Told** |
| It was started and not signed after a day | The company by email, with its link to finish, and **Colleagues Told** |
| It has waited more than two days for its decision | Whoever approves it, again, and **Colleagues Told** |

In the app, on the phone and by email. Each person sets which of these they receive in their notification
preferences.

## Account Opening Applications {#mdp-applications screen=/master/clients needs="MOD-03 view"}

Signed forms wait in **To Review** on [Master Data · Clients](/master/clients) (the ⋮ beside the gear).
Who decides is set by the account opening approval chain in
[Control · Approval Chains](/control/approval-chains). By default it is the CEO, who also sees each one in
[Control · Approvals](/control/approvals).

An application shows every answer under the names your form gives them, a warning when it **May already be a
client** (with the records it resembles), the papers to download, and **Open Signed Copy**.

### Decide an Application {#mdp-applications-decide}

1. Open **To Review** and press the application, or open it from its approval or its email.
2. Read it, open the papers, and check any **May already be a client**.
3. Press one of:
   - **Approve**: the client becomes **Active**, its bank account is saved, its main contact is invited
     to the client portal and the company is told by email.
   - **Decline**: give the reason, kept for your team. The company is told the application was not
     accepted, without the reason.
   - **Send Back**: say what needs correcting. The company is emailed it with its link, corrects the form
     and signs it again (needs change rights on Clients).

Your form decides what opens the account: a paper your document list wants and the form did not ask for never
blocks the approval. It is named under **Still to collect** on the application, and stays listed on the
client until it is filed.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Nothing on this application is waiting for a decision. | It was decided, sent back or not signed yet | Close it and refresh **To Review** |
| You raised this item. Confirm that you are deciding it as CEO. | You started the request yourself | Confirm as CEO, or leave it to another approver |
| Emails not sent | An email about this application could not leave | Press **Send Again** (needs change rights on Clients) |
| This workspace has no public website address yet, so the form has no link to send | The website is not set up | Print the blank form, or set up the website |

## Import Clients or Suppliers {#mdp-import screen=/master/clients/import needs="MOD-03 create, MOD-03 edit"}

To add many clients or suppliers at once, fill in the Excel template and load it. Each row is checked
against the records on file with the same duplicate check as the form.

![Importing clients from the template](shot:mdp-import)

- A new company is added as a **Draft**, as if typed on the form.
- A company already on file only gains the fields it leaves empty. Nothing recorded is changed.
- A row that looks like a record on file, but not certainly, waits for you to pick which record it is.

### Import a List {#mdp-import-run needs="MOD-03 create, MOD-03 edit"}

1. Open [Master Data · Clients](/master/clients), press the ⋮ beside the gear and **Import**. For
   suppliers, do the same on [Master Data · Suppliers](/master/suppliers).
2. Press **Download Template**. The file has a sheet to fill (**Clients** or **Suppliers**) and a
   reference sheet with your companies, categories, countries and document types.
3. Fill one company per row from row 2. A row may carry its primary contact and up to two papers
   (their type and number; the scan is added later on **Documents**). A supplier row may also carry one
   bank account.
4. Under **Upload the Filled Template**, drop the file or choose it. Nothing is saved yet.
5. Read **What Happens**: each row with its **Outcome**, **New**, **On File** (and the fields it fills),
   **To Pick** or **Problems**. Use **Show rows** to see one kind only.
6. For each row **To Pick**, choose the record it is, or **A different one: create a new**, or leave the
   row out.
7. Press **Load**, which names how many rows it will load, and confirm with **Load Clients** (or
   **Load Suppliers**). **Import Finished** says how many were created, filled, skipped and not loaded.

Rows with problems are not loaded. Fix them in the file and upload it again: rows already loaded then
show as already on file.

A role that can add but not change records cannot import, because an import also fills records on file.

[Watch: importing a list of clients](video:mdp1-clients-and-suppliers@10:01)
[Watch: What Happens and Load](video:mdp1-clients-and-suppliers@10:30)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Upload the filled .xlsx template | The file is not the template, or is empty | Download the template and fill it |
| No clients found. Fill the Clients sheet from row 2 and upload it again | The sheet has no rows | Fill from row 2 |
| This file has 2500 rows. Split it into files of 2000 or fewer (for example) | Too many rows in one file | Split the file |
| Some columns were not recognised | A header is not one of the template's | Use the template's headers; those cells were ignored |
| Ask an administrator to add both to your role. | Importing needs both add and change on the register | Ask your administrator |

## Master Data Settings {#mdp-settings screen=/master/clients needs="MOD-03 edit or MOD-04 edit"}

The gear on Clients or Suppliers opens **Master Data Settings**: how your company wants clients and
suppliers kept. Pick **Clients** or **Suppliers** at the top, then a tab.

| Tab | What you set |
|---|---|
| **Required Fields** | For each field of the form, **Required** (it cannot be saved without it) and **Required to Activate** (it can be saved, but not activated without it). Press **Save Configuration** |
| **Categories** | The categories offered on the form |
| **Document Types** | The papers your company asks for, which apply to whom, and which are required to activate |
| **Client Portal** | What your clients may do in the portal (clients only) |

A paper or field marked required to activate appears on every draft's **Required to Activate** list.

One paper is one line of **Document Types**, whatever it is called: a second line would ask every client for
it twice. If your list already holds the same paper twice, press **Deactivate** on the one you do not use.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| "Tax Compliance Certificate (ACF)" is the same paper and is on this list already. A second line would ask for it twice. (for example) | You are adding a paper the list has under another name | Use the line that is there |
| "Tax Compliance Certificate (ACF)" is the same paper and is on this list already, deactivated. Activate it instead. (for example) | The list has it, switched off | Press **Activate** on that line |

## Corporate Entities {#mdp-entities screen=/master/corporate-entities}

Corporate Entities are your own companies: the legal entities that bill, buy, employ staff and report.
Their details print on every invoice and document they issue.

![A corporate entity's page](shot:mdp-entity)

| Part | What it shows |
|---|---|
| **Sort by** | Sorts the list by code, by name or by its last change |
| The list | Each company by code and name, such as *SBX · Smart Logistics Sandbox SARL*, with its status |
| **New Entity** | Opens the form to add one ([Add a Corporate Entity](#mdp-entity-new)) |
| The header | Its legal name, status, legal form, country and accounting framework, its code and trading name |
| **Edit Details** | Opens its details form |
| The ⋮ (**Entity Actions**) | **Change Status**, **Edit Group Structure** and **Change Operation Reference Prefix** |
| The figures | **Shareholders**, ownership recorded, **Employees**, **Subsidiaries** and **Journal Entries**. A figure opens what it counts, if you can open that area |

| Tab | What it holds |
|---|---|
| **Overview** | Its profile, incorporation, the defaults other modules carry over (currency, payroll country, language, fiscal year, prefixes, VAT) and what its letterhead prints, with **Use the Main Logo** when it has a logo of its own ([Which Logo Prints](#set-appearance-printed)). **Record Details**, for whoever may approve, says who created and last changed it |
| **Identity & Registrations** | Its tax and trade numbers, one row per country, with **Add Registration** |
| **Documents** | Its statutes, tax clearances, licences and insurance, with **Add Document**. Tick documents to share them by email or download them together |
| **Tax & Jurisdiction** | Its tax registrations and its **Filing Calendar** ([Its Filing Calendar](#mdp-filing)) |
| **People & Shareholding** | Its shareholders, with **Add Shareholder**, and its directors, officers and signatories, with **Add Person** and **Add Role** |
| **Contacts & Addresses** | Its addresses, the **Registered Office** first, and its departmental contacts, with **Add Address** and **Add Contact** |
| **Structure** | Its place in your group: parent, ownership, consolidation, its subsidiaries and establishments, with **Edit Structure** and **Add Establishment** |
| **Banking & Treasury** | Its primary account, read only, and how many others it has. **Open Treasury** manages them |
| **Letterhead** | What its documents print at the top and bottom, in French and English, with **Save Wording and Brand**. An invoice prints an open account in its own currency; the account chosen under **Payment Block** comes first |
| **Renewals** | What has expired or expires soon: **Expired**, **Due Now** and **Approaching** |
| **Working Calendar** | Its opening hours and public holidays, with **Add a Holiday** and **Give This Entity Its Own Calendar** |
| **Public Story** | Whether your public website shows it, and what it says |

[Watch: a company's page, its figures and tabs](video:mdp2-your-companies@00:25)
[Watch: editing its details](video:mdp2-your-companies@01:39)
[Watch: its letterhead](video:mdp2-your-companies@03:42)
[Watch: its bank accounts, from Treasury](video:mdp2-your-companies@04:13)

### Add a Corporate Entity {#mdp-entity-new needs="MOD-01 create"}

1. Open [Master Data · Corporate Entities](/master/corporate-entities).
2. Press **New Entity**.
3. Fill in at least the **Code**, a short key that leads its references (it cannot be changed later),
   and the **Legal Name**. The rest can follow: its country and **Legal Form**, contact, **Registered
   Office**, incorporation and capital, **Document Prefix**, **Accounting Framework**, **Default Currency**,
   **Payroll Country**, **VAT Registered**, **VAT on Deposits** and its **Parent Entity** in your group. The **Document Prefix**
   leads the company's own numbers, so each company needs a different one: `SBX` and `SBX-DE`, for example.
   Choose **Yes** on **VAT on Deposits** only once your accountant has confirmed it: the VAT on a client's
   deposit is then booked the day the money arrives.
4. Pick the **Opening Status**: **Draft** to complete it later, **Pending Review** or **Active**.
5. Press **Create Entity**. Its page opens.

### Change an Entity's Status {#mdp-entity-status needs="MOD-01 edit"}

1. Open the entity, press the ⋮ and **Change Status**.
2. Pick the **New Status**. Only the moves allowed from its current status are offered. **Archived** is
   marked **Permanent**.
3. Write the **Reason**. It is recorded on the audit trail.
4. Press **Update Status**. In LIVE it says **Sent for approval** and waits for your approver.

[Watch: changing an entity's status](video:mdp2-your-companies@01:57)

### Its Filing Calendar {#mdp-filing}

The **Filing Calendar**, on **Tax & Jurisdiction**, lists the statutory filings the company owes, made
from its tax registrations: a *VAT Return* each month, for example, due on the day its registration says.

![An entity's tax registration and filing calendar](shot:mdp-entity-filing)

| Column | What it shows |
|---|---|
| **Obligation** | What is owed and in which country |
| **Period** | The month or quarter it covers |
| **Due** | The day it must be filed |
| **Responsible** | The colleague who files it |
| **Status** | **Pending**, **Done** or **Waived** |

[Watch: a tax registration and its filing calendar](video:mdp2-your-companies@02:23)
[Watch: the filing calendar on a phone](video:mdp2-your-companies@03:25)

### Keep the Filing Calendar {#mdp-filing-keep needs="MOD-01 edit"}

1. Add the company's tax registration first: **Add Tax Registration** on **Tax & Jurisdiction**, with its
   tax, number, regime and filing rhythm.
2. Press **Generate Now** to bring the calendar up to date at once. It also updates each night.
3. On a row, press **Assign** to name who files it, **Mark Done** once it is filed, or **Waive** with the
   reason when it is not owed.

[Watch: Assign, Mark Done and Waive](video:mdp2-your-companies@03:02)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Sent for approval | The status change waits for your approver (LIVE only) | Nothing |
| Removed. | A row was removed after you confirmed | Nothing |

#### Related

- [Tax](/master/tax-jurisdictions)
- [Updating Rates for a New Finance Law](#rates-where)

```shot mdp-clients
open: /master/clients
as: arlette
device: desktop
marks:
  1: searchbox "Search Clients" | Search every client
  2: button "New Client" | Add a client
  3: button "Client Actions" | Everything else you may do to it
  4: button "Edit" | Change its details
```

```shot mdp-client-new
open: /master/clients
as: arlette
device: desktop
do:
  - click: button "New Client"
  - wait: dialog
crop: modal
marks:
  1: textbox "Legal Name" | The name on its trade register extract
  2: textbox "NIU (Taxpayer Number)" | Its taxpayer number, or No NIU
```

```shot mdp-client-page
open: /master/clients
as: josiane
device: desktop
marks:
  1: button "Client Actions" | Activate, deactivate, block and the rest
  2: nav[aria-label="Client sections"] button:has-text("Documents") | Its papers and scans
  3: button "Change" | Its account manager
```

```shot mdp-client-documents
open: /master/clients?tab=Documents
as: josiane
device: desktop
marks:
  1: button "+ Add" | Add a paper
  2: text "ACF/DGI/2026/08812" | A paper, its scan and whether it was checked against the original
```

```shot mdp-client-signatory
open: /master/clients?tab=Signatories
as: josiane
device: desktop
do:
  - click: button "+ Add"
  - wait: dialog
crop: modal
marks:
  1: label "Copy From a Contact" | Start from somebody you already know
  2: checkbox "Quotations" | The papers this person may sign, one box each
```

```shot mdp-client-actions
open: /master/clients
as: josiane
device: desktop
do:
  - click: text "Mbanga Fruits & Légumes SARL"
  - wait: 1500
  - click: button "Client Actions"
  - wait: menu
marks:
  1: menuitem "Activate" | Activate once Required to Activate is clear
  2: menuitem "Discard Draft" | Delete a draft never used
```

```shot mdp-pending-change
open: /master/clients
as: patrick
env: live
device: desktop
marks:
  1: section[aria-labelledby="pending-approval-title"] | What waits for your approver, and who raised it
  2: button "Approve" | Applies the change
  3: button "Reject" | Refuses it, with the reason
```

```shot mdp-suppliers
open: /master/suppliers
as: serge
device: desktop
do:
  - click: text "Ligne Atlantique Cameroun"
  - wait: 1500
marks:
  1: button "New Supplier" | Add a supplier
  2: nav[aria-label="Supplier sections"] button:has-text("Banks") | How it is paid
```

```shot mdp-import
open: /master/clients/import
as: arlette
device: desktop
marks:
  1: button "Download Template" | The Excel template
  2: text "Upload the Filled Template" | Load the filled file
```

```shot mdp-entity
open: /master/corporate-entities
as: josiane
device: desktop
marks:
  1: button "New Entity" | Add one of your companies
  2: button "Edit Details" | Change its details
  3: button "Entity Actions" | Change Status and the rest
```

```shot mdp-entity-filing
open: /master/corporate-entities?tab=Tax+%26+jurisdiction
as: josiane
device: desktop
do:
  - scroll: button "Mark Done"
crop: viewport
marks:
  1: button "Generate Now" | Bring the calendar up to date
  2: button "Assign" | Name who files it
  3: button "Mark Done" | Record that it was filed
  4: button "Waive" | Not owed, with the reason
```
