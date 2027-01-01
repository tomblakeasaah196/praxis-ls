---
title: Operations · Transit Orders
area: operations
summary: The client's written authorisation to declare their cargo, from the draft to both signatures: writing it, having it approved and signed for your company, sending it, the client signing online or on paper, correcting it, and recording the customs declaration.
covers: client/src/features/operations/transit-orders.tsx, client/src/features/operations/transit-order-360.tsx, client/src/features/operations/transit-order-form.tsx, client/src/features/operations/transit-order-actions.tsx, client/src/features/operations/transit-order-standing.tsx, client/src/features/operations/paper-send-dialog.tsx, client/src/features/operations/paper-signatures.tsx, client/src/features/operations/paper-history.tsx, src/modules/operations/transit_order
---

A transit order is the paper on which a client authorises your company to declare their cargo to customs.
Nothing is declared without it. It goes through four steps, and its page always shows which one it is at:
**Prepare**, **Approve**, **Send and Sign**, **Signed**.

Operations writes the order and sends it. The approver, often the head of the company, approves it and
signs it in the same move. The client signs last, online or on paper.

## Who Can Do What {#ops-transit-access}

These are the roles a new company starts with. Your company can change them in
[Control · Roles](/control/roles).

| Role | What it can do with a transit order |
|---|---|
| Operations | Write it, change it, send it for approval, send it to the client, record the signed copy and the declaration |
| CEO | Everything. Approves and signs it, cancels it, and opens a signed one to correct it |
| Management, Finance, Fleet, Warehouse | Read it |

Who approves is set in [Control · Approval Chains](/control/approval-chains). A button you cannot use is not
shown.

## Transit Orders {#ops-transit screen=/operations/transit-orders}

The list of every transit order, the newest first.

![The Transit Orders list](shot:ops-transit-list)

The figures at the top count the orders at each stage. Press one to see only those, and press it again to see
them all.

| Figure | What it counts |
|---|---|
| **All Orders** | Every transit order |
| **Drafts** | Being written, or waiting for approval |
| **Awaiting Signature** | Approved, and not signed by the client yet |
| **Ready to Lodge** | Signed by the client: the declaration can be made |
| **Lodged** | The declaration is recorded |

| Column | What it shows |
|---|---|
| **Number** | The order's number. A draft has none, so it reads "Transit order for" its file: the approval gives the number. The grey line under it says when the order last changed |
| **File** | The operations file it is for |
| **Client** | Whose cargo it is |
| **Customs Regime** | The regime the cargo is declared under |
| **Direction** | **Import** or **Export** |
| **Declared Value** | The customs value of the cargo, in its currency |
| **Status** | Where the order stands |

**Sort by** puts the list in another order.

What each status means:

| Status | What it means |
|---|---|
| **Draft** | It can still be changed |
| **Awaiting Approval** | The approver has it, and it is locked while they decide |
| **Not Approved** | The approver sent it back with a reason |
| **Issued** | Approved and numbered. It waits for the client's signature |
| **Refused by the Client** | The client declined to sign it online |
| **Signed** | The client has signed it |
| **Lodged** | The customs declaration is recorded, and the order is final |
| **Cancelled** | Withdrawn. Its number is never used again |

### Find a Transit Order {#ops-transit-find}

1. Open [Operations · Transit Orders](/operations/transit-orders).
2. Type in **Search transit orders**: a number, a file, a client or a declaration.
3. Press its row. The order's page opens.

### Write a Transit Order {#ops-transit-write needs="MOD-30 create"}

1. Open [Operations · Transit Orders](/operations/transit-orders).
2. Press **New Order**. ![The New Transit Order form](shot:ops-transit-new)
3. Choose the **Operations File**. The shipment and the cargo are filled in from it. A file has one transit order:
   when it has one already, press **Open It** to go there.
4. Check the form, and complete it:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Issuing Entity** | The company whose letterhead the order is printed on. Left alone, it is the file's | No |
   | **Direction** | **Import** or **Export** | Yes |
   | **Customs Regime** | The regime of the declaration. **Another regime** opens a box where you write it | Yes |
   | **Declared Value** | The customs value of the cargo, usually the supplier's invoice | Yes |
   | **Currency** | The currency of that value | Yes |
   | **Insurance Carried By** | **The client** or **Us**. It prints as a clause the client signs under | Yes |
   | **Surveyor Called By** | Who calls the expert if the cargo arrives damaged | Yes |
   | **Cargo** | One line for each kind of goods, with its value. **Add Line** adds one. The order cannot go for approval without a line | No |
   | **Departure Date** | When the goods leave, `05/01/2027` | No |
   | **Documents Attached** | Tick what goes with the order. **Other** opens **Name of the Other Document**: write which one, and the order prints that name. **Add Another Document** adds a second one | No |
   | **Special Instructions** | Anything the declarant or the driver must know | No |

5. Press **Save Draft**. The order's page opens. It has no number yet.

The next step is to [send it for approval](#ops-transit-submit).

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No transit orders yet | Your company has written none | Press **New Order** |
| No Matching Transit Orders | Nothing matches your search or the figure you pressed | Press **Clear Filters** |
| This file already has its transit order. | A file has one transit order, and this is it | Press **Open It**. To replace it, [cancel it](#ops-transit-cancel) first |
| The cargo does not match the declared value. | The lines add up to another amount | Correct a line or the **Declared Value**. You can still save |
| This currency has no exchange rate yet. Add it under Currencies. | The value cannot be shown in XAF | Add the rate in [Currencies](/master/currencies), or ask Finance |

## A Transit Order's Page {#ops-transit-order screen=/operations/transit-orders}

Everything about one order, with one main button: the next thing you can do. When it is somebody else's
turn, the page says whose.

![A transit order ready to be sent](shot:ops-transit-ready)

| Part | What it shows |
|---|---|
| The four steps | Where the order is: **Prepare**, **Approve**, **Send and Sign**, **Signed**. The sentence under them says what it waits for |
| **Signatures** | **Company**: who signed for you, their job title and the date. **Client**: who signed for them, online or by hand |
| **Details** | The instruction, who the order was sent to, its earlier versions and the shipment |
| **Cargo** | The lines, with their total |
| **Documents** | What is already attached to the operations file. Documents you may not open are only counted |
| **Related** | The operations file, the client and the cargo in short |
| **Record Details** | Who wrote the order, who changed it last and who approved it. Only people who approve orders see it |

The buttons beside the main one:

| Button | What it does |
|---|---|
| **View** | Shows the order as it prints. The same buttons are beside the document |
| The pencil, **Edit** | Opens the form. It is there until the order is sent for approval |
| The padlock, **Request Unlock** | Opens an approved order again, with a reason ([Correct an Approved Order](#ops-transit-correct)) |
| **Transit order actions** (the three dots) | Everything else: **Print**, **History**, and what the order allows at that moment |

### Read Its History {#ops-transit-history}

1. Open the order.
2. Press **Transit order actions**, then **History**.

Every step is there, the newest first: who did it, when, and the reason when one was given.

### Print a Transit Order {#ops-transit-print}

1. Open the order.
2. Press **Transit order actions**, then **Print**.

## Approval and Your Company's Signature {#ops-transit-approval screen=/operations/transit-orders}

One approval does three things: it accepts the order, gives it its number, and puts the approver's
signature on it. Their name and their job title are printed. The order comes back ready to be sent.

The job title is the one on the approver's employee record in [People & HR · Employees](/hr/employees).
Without one there, only their name is printed.

### Send an Order for Approval {#ops-transit-submit needs="MOD-30 create"}

1. Open the order.
2. Press **Send for Approval**, and confirm.

The order is locked while the approver decides, and its page names the role it waits for. Something is
missing when the button is **Complete the Order**: press it, and fill in what the page names.

To change the order before they answer, press **Withdraw**. It is yours again.

### Approve and Sign an Order {#ops-transit-approve}

1. Open the order from the notification, or press **Review** on its row in [Control · Approvals](/control/approvals).
   That window shows the paper and has the same two buttons.
2. Read it. On the order's page, **View** shows it as it prints.
3. Press **Approve**. ![An order waiting for its approver](shot:ops-transit-approve)
4. Confirm that it is you: your fingerprint, or **Use My Password**.

The order has its number and your signature, and the person who wrote it is told. Press **Reject** instead to
send it back: the reason you write is shown on the order.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Not approved. | The approver sent it back, with their reason under it | Correct the order, then press **Send for Approval** again |
| Approved. It waits for our signature before it can go to the client. | No signature went on it with the approval | Someone who may sign for your company opens it and presses **Sign** |
| Approved, but your signature could not be put on it. Open it to sign it. | The approval counts, the signature did not | Open the order and press **Sign** |
| Its file is closed, so this draft can no longer be changed or sent. | The operations file is finished | A closed file stays closed. Write the order on a file that is still open |

## The Client's Signature {#ops-transit-client screen=/operations/transit-orders}

The client signs online, from the email you send, or by hand on the printed order. Both are worth the same:
the order becomes **Signed** and is locked. It can still be corrected, as a [new version](#ops-transit-correct).

### Send an Order to the Client {#ops-transit-send needs="MOD-30 create"}

1. Open the approved order.
2. Press **Send to Client**. ![The Send Transit Order window](shot:ops-transit-send)
3. Check **From**, the address it leaves from, and **To**, the client's contact on file. Only a contact on file can
   be asked to sign online.
4. Check **Who May Sign**: the people the client named. Only they can sign. When nobody is listed yet, type the
   **Full Name**, the **Role** and **Their Email** of the person the client says can sign. **Add Someone** adds
   another one.
5. To answer inside an email conversation you already have with this client, tick **Attach to an Existing
   Conversation** and choose it in **Conversation**. When yours is already open, it is chosen for you. The email then
   leaves as a reply, under the same subject. You see this box when you may send from a mailbox in Praxis.
6. Read the **Message**, and change it if you want to. Choose the **Language of the email and the PDF**.
7. Press **Send to Client** in the window.

The email carries the order as a PDF, and a button to view it and sign it. The client confirms with a code, which
goes to the email address of the person who may sign, whoever the email was sent to. The order's page shows who it
went to and when. You are told the moment they sign.

In TEST no email leaves and nobody can sign online: the window says so, and the order moves on as if it had been
sent. To practise the next steps, record the signature as if it was given on paper.

To send it once more, press **Transit order actions**, then **Send Again**. Once the client has signed, it reads
**Send the Signed Copy**.

### Confirm a Copy the Client Sent Back {#ops-transit-returned needs="MOD-64 create"}

The client can also print the order from the link, sign it by hand and send a scan back. Nothing is signed until
one of you has looked at it: the order's page then shows who sent back the signed copy.

1. Press **View** and check the signature and the stamp.
2. Press **Confirm the Signed Copy**, and once more in the window. The order becomes **Signed**.

When something is missing, press **Refuse the Copy** and write **What Is Wrong With It**. The client gets an email
with your reason and a new link to send another copy.

### Record a Signature Given on Paper {#ops-transit-paper needs="MOD-30 edit"}

1. Print the order and have the client sign and stamp it.
2. Scan it, or take a clear picture of it.
3. Open the order and press **Client Signed on Paper**. Before the order is sent, it is behind
   **Transit order actions**. ![The window for the signed copy](shot:ops-transit-paper)
4. Add the **Signed Copy**.
5. Enter **Signed By**, the name on the client's stamp.
6. Check **Signed On**, the day written beside their signature. It prints on the order beside their name.
7. Press **Record Signature**.

The order becomes **Signed**. **View Signed Copy** opens the scan.

### Send for Signature to Several People {#ops-transit-several needs="MOD-30 create"}

**Send to Client** asks one person. When the client needs two signatures, or a colleague signs too:

1. Open the approved order.
2. Press **Transit order actions**, then **Send for Signature**.
3. Choose the people, and put them in order under **Signing Order**.
4. Press **Send**.

Each person receives their own link when the one before has signed. Use this or **Send to Client**, not both:
one request is enough. When it is a colleague's turn, the order tells them so and its main button is **Sign**.

### When the Client Refuses {#ops-transit-refused needs="MOD-30 edit"}

You are told at once, with their reason, and the order shows **Refused by the Client**.

![An order the client refused to sign](shot:ops-transit-refused)

1. Open the order and read the reason.
2. Press **Correct the Order**. The form opens.
3. Correct it and save.
4. Press **Send for Approval**, then send it to the client once it is approved.

It keeps its number. Both signatures are given again, because the paper has changed.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This address cannot sign online. | It is not a contact of the client. The email leaves with the PDF only | Pick a contact, or add the person to the client's record in [Master Data · Clients](/master/clients) |
| This order is already out for signature with several people. Their links keep working. | **Send for Signature** was used | Wait for them, or send the PDF only |
| This conversation is no longer here. Choose another one, or send a new email. | It was moved, or you can no longer open it | Choose another one, or untick **Attach to an Existing Conversation** |
| The client cannot have signed on a day that is still to come. | **Signed On** is after today | Enter the day written beside the signature |
| The email was not delivered. | It did not leave, and the reason is under it | Check the address and send it again |
| TEST does not send emails or client links. | You are practising in TEST | Nothing. In LIVE the email leaves |

## Correct an Approved Order {#ops-transit-correct screen=/operations/transit-orders needs="MOD-30 edit"}

An approved order is locked, so that nobody changes what was signed. To correct it, say why:

1. Open the order.
2. Press the padlock, **Request Unlock**. ![The window that unlocks an order](shot:ops-transit-unlock)
3. Write the **Reason**. It stays in the order's **History**.
4. Press **Unlock and Edit**. The form opens.
5. Correct the order and save it.
6. Press **Send for Approval**.

The order keeps its number. Your company's signature is removed, and any link the client holds stops working:
the corrected order is approved, signed and sent again.

Once the client has signed, the same padlock opens the order as a new version. Only somebody who may
approve orders has it. The steps are the same:

- When you save your correction, the order becomes a draft again, **Version 2**, with the same number. It is approved, sent and signed again by both sides.
- The version they signed is kept. **Details**, **Earlier Versions** shows who replaced it, when and why, and **View Signed File** opens it.

Once the declaration is recorded, the order can no longer be corrected.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This transit order is approved, so it is locked. Unlock it first, and say why. | Somebody approved it while you had the form open | Press **Request Unlock** |
| The client has signed this transit order, so it is locked. Unlock it to correct it as a new version. | The client signed while you had the form open | Press **Request Unlock**, or ask somebody who approves orders |
| Its declaration is lodged with customs, so this transit order can no longer be corrected. | Customs already have it | Keep the order as it is |

## The Declaration, and Cancelling {#ops-transit-end screen=/operations/transit-orders}

### Record the Customs Declaration {#ops-transit-lodge needs="MOD-30 edit"}

1. Open the signed order.
2. Press **Record Declaration**.
3. Enter the **Declaration Reference**, such as `D-4471/2026`.
4. Press **Record Declaration** in the window.

The order becomes **Lodged** and final. Its operations file takes the number, and its declaration milestone is
completed.

### Cancel an Order {#ops-transit-cancel needs="MOD-30 approve"}

1. Open the order.
2. Press **Transit order actions**, then **Cancel Order**.
3. Write the **Reason**, then press **Cancel Order**.

> **Important:** A cancelled order cannot be opened again. Its number is kept, with your reason, and never given
> to another order.

#### Related

- [Approvals](#ctl-approvals): every request that waits for a decision.
- [My Signature](#ws-my-signature): the signature your approvals carry.
- [Mail](#sc-mail): your conversations with the client.

```shot ops-transit-list
open: /operations/transit-orders
as: brice
env: test
crop: viewport
marks:
  1: button "New Order" | Write a transit order
  2: css=button[aria-label^="Awaiting Signature"] | Press a figure to see only those orders
  3: searchbox "Search transit orders" | A number, a file, a client or a declaration
```

```shot ops-transit-new
open: /operations/transit-orders
as: brice
env: test
do:
  - click: button "New Order"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: role=combobox[name="Operations File"] | The shipment and the cargo come from it
  2: role=combobox[name="Customs Regime"] | The regime of the declaration
  3: role=textbox[name="Declared Value"] | The customs value of the cargo
```

```shot ops-transit-ready
open: /operations/transit-orders/5e0a11ed-7e1e-4c00-8a11-0000000d0002
as: brice
env: test
sources: client/src/features/operations/transit-orders.tsx, client/src/features/operations/hub.tsx, client/src/features/access/page-not-found.tsx
crop: viewport
marks:
  1: button "Send to Client" | The next step
  2: button "View" | The order as it prints
  3: button "Request Unlock" | Open it again to correct it
  4: button "Transit order actions" | Everything else
```

```shot ops-transit-approve
open: /operations/transit-orders/5e0a11ed-7e1e-4c00-8a11-0000000d0001
as: patrick
env: test
sources: client/src/features/operations/transit-orders.tsx, client/src/features/operations/hub.tsx, client/src/features/access/page-not-found.tsx
crop: viewport
marks:
  1: button "Approve" | Accepts it, numbers it and signs it
  2: button "Reject" | Sends it back with your reason
  3: button "View" | The order as it prints
```

```shot ops-transit-send
open: /operations/transit-orders/5e0a11ed-7e1e-4c00-8a11-0000000d0002
as: brice
env: test
sources: client/src/features/operations/transit-orders.tsx, client/src/features/operations/hub.tsx, client/src/features/access/page-not-found.tsx
do:
  - click: button "Send to Client"
  - wait: dialog
  - wait: 1500
crop: modal
marks:
  1: role=textbox[name="To"] | The client's contact on file
  2: role=region[name="Who May Sign"] | Only the people named here can sign
```

```shot ops-transit-paper
open: /operations/transit-orders/5e0a11ed-7e1e-4c00-8a11-0000000d0002
as: brice
env: test
sources: client/src/features/operations/transit-orders.tsx, client/src/features/operations/hub.tsx, client/src/features/access/page-not-found.tsx
do:
  - click: button "Transit order actions"
  - click: menuitem "Client Signed on Paper"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: role=textbox[name="Signed By"] | The name on the client's stamp
  2: button "Record Signature" | The order becomes Signed
```

```shot ops-transit-refused
open: /operations/transit-orders/5e0a11ed-7e1e-4c00-8a11-0000000d0003
as: brice
env: test
sources: client/src/features/operations/transit-orders.tsx, client/src/features/operations/hub.tsx, client/src/features/access/page-not-found.tsx
crop: viewport
marks:
  1: button "Correct the Order" | Opens it with the same number
```

```shot ops-transit-unlock
open: /operations/transit-orders/5e0a11ed-7e1e-4c00-8a11-0000000d0002
as: brice
env: test
sources: client/src/features/operations/transit-orders.tsx, client/src/features/operations/hub.tsx, client/src/features/access/page-not-found.tsx
do:
  - click: button "Request Unlock"
  - wait: dialog
  - wait: 600
crop: modal
marks:
  1: role=textbox[name="Reason"] | Why it has to be corrected
  2: button "Unlock and Edit" | Opens the form
```
