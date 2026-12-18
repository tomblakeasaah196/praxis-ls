---
title: Sales & CRM · Leads
area: sales
summary: Work every company from its first request to the win: the open pipeline, the company's record, its one Next Move, emailing it, asking for its papers, and having Operations price a request.
covers: client/src/features/sales/leads.tsx, client/src/features/sales/lead-360.tsx, client/src/features/sales/lead-next-move.ts, client/src/features/sales/request-costing-dialog.tsx, client/src/features/sales/request-documents-dialog.tsx, client/src/features/costing/costing-requests.tsx, src/modules/sales/lead, src/modules/costing/costing_request
---

**Leads** is where a sale starts and ends. A company comes in, you open its record, and everything you do
for it is done from there: email it, ask for its papers, record the request, have Operations price it,
send the quotation, and make it a client when it is won. Salespeople work here every day; Operations see
only the prices they are asked for, in **Costing Requests**.

## Leads {#sales-leads screen=/sales/leads}

The open pipeline: every prospect, and each client with something open. A client with nothing open leaves
the list, but stays in Master Data; a new request brings it back.

![The Leads list](shot:sales-leads)

| What you see | What it means |
|---|---|
| **All** | Every company in the pipeline. The list always opens here. |
| **Mine** | Only the companies you own. |
| **Prospects** | Companies that are not clients yet. |
| **Clients** | Clients with a request or a next step open. |
| **More Views** | **Archived** (companies you closed) and **All Clients** (opens Master Data's list of every client). |
| **Due Today** and **Overdue** | Companies whose next step is due today, or late. |
| **Open Value** | What the open requests are worth, when your role may see money. |
| **List** and **Board** | The same companies as rows, or in columns by where they stand. |

Each row shows the company's name, whether it is a **Prospect** or a **Client**, and its next step with its
date. A company with **No next step** needs one: open it and set one.

### Find a Company {#sales-leads-find}

1. Open [Sales & CRM · Leads](/sales/leads).
2. Type in **Search companies**: a company, a contact, a phone number or a request's reference.
3. Press a row. The company's record opens beside the list.

### Capture a Lead {#sales-leads-capture needs="MOD-20 create"}

1. Open [Sales & CRM · Leads](/sales/leads).
2. Press **Capture Lead**.
3. Enter the company, the person you spoke to and how to reach them, then save. The company's record
   opens, ready for its first request.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The pipeline is empty | No company is open in this view. | Press **Show All**, or **Capture Lead** to add one. |
| No companies match | Nothing matches what you typed. | Check the spelling, or search for the contact or the phone number. |

## A Company's Record {#sales-lead-record screen=/sales/leads}

The record is the whole story of one company. Its name and status sit at the top with two buttons: the
envelope, which writes an email, and the main button, the Next Move. Everything else you may do is
behind **Company Actions** (the ⋯ button).

![A company's record](shot:sales-lead-record)

The main button always offers the step that moves the company on:

| Where the company stands | The main button |
|---|---|
| Archived | **Reopen** |
| A prospect whose request was won | **Make Client** |
| Nothing open | **New Request** |
| A request with no price asked for and no quotation | **Request Costing** |
| Operations are pricing it | **Log Activity** (follow the company up while you wait) |
| Operations priced it | **Create Quotation** |
| Quoted | **Log Activity** (follow the quotation up) |

A step your role cannot take is skipped, so the button never offers what you are not allowed to do.

The four tabs:

| Tab | What it holds |
|---|---|
| **Activity** | Every call, note, meeting, email, costing and quotation, newest first. |
| **Requests** | Each request, its stage, its value and, once asked, its **Costing**. |
| **Quotations** | The quotations sent to the company, when your role may see them. |
| **Details** | The company's contact, address and owner. |

### Email the Company {#sales-lead-email needs="MOD-72 create"}

1. Open the company's record.
2. Press the envelope beside the main button, or the company's email address.
3. Write and send. The email and the reply are kept on the company's **Activity**.

### Request Documents {#sales-lead-documents needs="MOD-72 create"}

Ask the company for the papers its client record will need, in one email.

1. Open the company's record and press **Company Actions**.
2. Press **Request Documents**. ![The Request Documents checklist](shot:sales-lead-documents)
3. Tick what to ask for. A paper already **On File** is not ticked.
4. Choose the **Language** of the email: the company's own is chosen for you.
5. Press **Write Email**. The email opens with the list in it. Check it and send it.

When the company replies, its attachments wait on the request: see
[File a Reply's Attachment](#sales-lead-file-mail).

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No document is set as required for clients yet. Set them in Master Data under Document Types. | Your company has not said which papers a client needs. | Ask the person who keeps Master Data to set them. |
| This company has no email yet: add the address in the email. | The company's record has no email address. | Type the address in the email before you send it. |

### File a Reply's Attachment {#sales-lead-file-mail needs="MOD-20 edit"}

1. Open the company's record, then the request on its **Requests** tab.
2. Under **From the Company's Mail**, find the file the company sent.
3. Press **File on Request**. The file joins the request's documents and stays in the Library.

### Record a Request {#sales-lead-request needs="MOD-20 create"}

1. Open the company's record.
2. Press **New Request** (the main button when nothing is open, or in **Company Actions**).
3. Say what the company wants moved, the service and the route, then save.

### Request Costing {#sales-lead-costing needs="MOD-20 edit"}

Operations price the request in the Costing editor and send it back to you. No operations file is opened
to price it.

1. Open the company's record.
2. Press **Request Costing**. ![The Request Costing form](shot:sales-lead-costing)
3. Pick the **Request** if the company has more than one open.
4. Check **Needed By**: two working days from now is chosen for you.
5. Leave **Send To** on **Operations** so anyone who prices costings can take it, or pick a person.
6. Add anyone to **Also Tell**: they are told when the costing is ready.
7. Fill in the **File Details** the service needs. Required fields are marked.
8. Press **Send to Operations**. The request shows **Costing** with its due date, and the company's
   **Activity** shows **Costing requested**.

When Operations send it back, the **Activity** shows **Costing ready** and the main button becomes
**Create Quotation**.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Fill in the required file fields | A field Operations need is empty. | Fill in the marked fields under **File Details**. |
| Choose the service on the request first: Operations price a service. | The request has no service. | Open the request, choose the service, then ask again. |
| A costing is already asked for on this request. | Operations already have this request. | Wait for it, or open it from the request's **Costing**. |
| This person cannot price costings. Pick someone who can, or send it to Operations as a team. | The person picked may not price. | Pick someone else, or leave it with **Operations**. |

### Create the Quotation {#sales-lead-quote needs="MOD-27 create"}

1. Open the company's record. The main button says **Create Quotation** once the costing is ready.
2. Press it. The quotation is made from the priced costing and opens in the editor.
3. Check the prices and the words, then send it.

Without a costing, **New Quotation** in **Company Actions** starts an empty one.

### Log Activity {#sales-lead-log needs="MOD-20 edit"}

1. Open the company's record.
2. Press **Log Activity**: what happened (a call, a visit, a note) and the next step with its date.
3. Save. The next step goes to your **Today** in My Workspace.

### Make a Client {#sales-lead-client needs="MOD-20 edit, MOD-03 create"}

When a prospect's request is won, the main button says **Make Client**.

1. Press **Make Client**.
2. Fill in the client fields Master Data needs, then save. The company becomes a **Client**.

When a request is won, the costing Operations priced for it goes onto the new operations file, so
nobody prices it twice.

When a client accepts a quotation online, the company becomes a client and its operations file opens at
once, even if its record still lacks fields your company requires, such as the NIU, RCCM or phone. The
client is then saved as a **Draft**, and Finance gets a notification naming what is still required before
the first invoice. Anything the client said when accepting (when the cargo is ready, who to call at pickup
and at delivery) is already on the operations file.

### Archive or Reopen {#sales-lead-archive needs="MOD-20 approve"}

1. Press **Company Actions**, then **Archive**, and say why. The company leaves the pipeline; find it again
   under **More Views**, **Archived**.
2. {needs="MOD-20 edit"} To bring it back, open it and press **Reopen**.

#### Related

- [Costing Requests](#sales-costing-requests)

## Costing Requests {#sales-costing-requests screen=/costing/requests}

Operations' side: the requests Sales asked to price, before any operations file exists. It sits under
**Costing**.

| What you see | What it means |
|---|---|
| **New** | Asked for and not started. |
| **Due Today** and **Overdue** | Asked for by today, or late. |
| **Priced This Week** | Sent back to Sales this week. |
| **To Price**, **Mine**, **Priced**, **All** | The views: what is waiting, yours, done, or everything. |
| **Requested**, **Being Priced**, **Priced**, **Withdrawn** | Where each one stands. **Withdrawn** means Sales took it back, or the request was won or lost first. |

### Price a Request {#sales-costing-price needs="MOD-46 create"}

1. Open [Costing · Costing Requests](/costing/requests).
2. Press **Start Pricing** on a row. A costing opens in the Costing editor, with the company's request
   above it. If nobody held it, it is now yours, and its deadline is on your **Today**.
3. Add the lines, or press **Suggest charges** to load the service's usual charges.
4. Submit it for approval as you would any costing.

### Send It to Sales {#sales-costing-send needs="MOD-46 edit"}

1. Open the costing, or find its row in **Costing Requests**.
2. Press **Send to Sales**. The salesperson, the request's owner and anyone they told are told. The row
   says **Priced**.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Price at least one line on the costing before sending it to Sales. | The costing is empty. | Add the lines first. |
| Submit the costing for approval before sending it to Sales. Sales quote only from a checked costing. | The costing is still a draft. | Submit it for approval, then send it. |
| This costing request is already settled. | It was priced or withdrawn. | Nothing: it is done. |
| Nothing to price | No request is waiting. | Nothing to do. |

```shot sales-leads
open: /sales/leads
as: arlette
marks:
  1: button "More Views" | Archived companies, and every client in Master Data
  2: button "Capture Lead" | Adds a company
```

```shot sales-lead-record
open: /sales/leads
as: arlette
do:
  - click: text "Chococam SA"
  - wait: button "Company Actions"
marks:
  1: button "Email" | Writes to the company
  2: button "Request Costing" | The Next Move: the step that moves the company on
  3: button "Company Actions" | Everything else you may do
```

```shot sales-lead-documents
open: /sales/leads
as: arlette
do:
  - click: text "Chococam SA"
  - click: button "Company Actions"
  - click: menuitem "Request Documents"
  - wait: dialog
crop: modal
marks:
  1: button "Write Email" | Opens the email with the list in it
```

```shot sales-lead-costing
open: /sales/leads
as: arlette
do:
  - click: text "Chococam SA"
  - click: button "Request Costing"
  - wait: dialog
crop: modal
marks:
  1: text "Also Tell" | Told when the costing is ready
  2: text "File Details" | What Operations need for this service
  3: button "Send to Operations" | Sends it to the queue
```
