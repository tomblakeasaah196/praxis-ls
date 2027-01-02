---
title: Procurement
area: procurement
summary: Turn a colleague's request into a purchase order, have it approved, give it to the supplier, and record what arrives until it is paid.
covers: client/src/features/procurement/purchase-requests.tsx, client/src/features/procurement/purchase-request-360.tsx, client/src/features/procurement/purchase-request-form.tsx, client/src/features/procurement/purchase-request-actions.tsx, client/src/features/procurement/purchase-orders.tsx, client/src/features/procurement/purchase-order-360.tsx, client/src/features/procurement/purchase-order-form.tsx, client/src/features/procurement/purchase-order-actions.tsx, client/src/features/procurement/purchase-order-dialogs.tsx, client/src/features/procurement/order-request.tsx, client/src/features/procurement/goods-received.tsx, client/src/features/procurement/goods-receipt-360.tsx, client/src/features/procurement/goods-receipt-form.tsx, client/src/features/procurement/goods-receipt-actions.tsx, src/modules/procurement/purchase_request, src/modules/procurement/purchase_order, src/modules/procurement/goods_received
---

Procurement is how your company buys. It uses three papers, one after the other:

1. A purchase request: somebody in your company says what they need, and why.
2. A purchase order: the paper that tells the supplier what you buy, at what price.
3. A goods received note: what arrived, and when.

Then the supplier sends an invoice, and Finance pays it in [Payments · Payables](/payments/payables).

To find them, press **Engage** in the top bar. If the row under it begins with **Sales & CRM**, press that name and choose
**Procurement**. If the row shows **Requests**, **Purchase Orders** and **Goods Received**, you are there already.

If you only want to ask for something, you do not need this chapter: read
[Ask for a Purchase](#ws-my-requests-purchase-new).

## Where to Begin as a Buyer {#pr-begin}

A buyer turns approved requests into orders, gives each order to its supplier, and records what arrives.

### Check Your Access First {#pr-begin-access}

You need to do this once. In a new company, the **Procurement** role cannot see the suppliers, and an order
needs one.

1. Open [Procurement · Purchase Orders](/procurement/purchase-orders) and press **New Order**.
2. Press **Supplier** and type a few letters of a supplier's name.
3. If names show, you are ready. Press **Cancel**.
4. If **Couldn't load the choices** shows, press **Cancel** and ask your administrator to give the **Procurement** role
   **View** on **Suppliers**, in Master Data. Ask for **View** on **Files**, in Operations, too if you buy for operations
   files. They do it in [Control · Roles](/control/roles): see [Change What a Role Can Do](#ctl-role-access).

### What to Do Each Day {#pr-begin-day}

1. Open [Procurement · Requests](/procurement/purchase-requests) and press **Approved**. Each one waits for an order:
   see [Make an Order From a Request](#pr-order-new). Nobody tells you when a colleague's request is approved, so
   look here every day.
2. Open [Procurement · Purchase Orders](/procurement/purchase-orders) and press **Drafts**. Finish and issue yours. One
   that was refused is here too: see [When Your Order Is Refused](#pr-order-refused).
3. Press **Approved**. Give each new order to its supplier: see
   [Give the Order to the Supplier](#pr-order-supplier). If goods are late, call the supplier.
4. When goods arrive, record them the same day: see [Record What Arrived](#pr-receipt-new).

Press the bell at the top of the screen to read your alerts. One comes when your own request or order is
approved or refused.

### Who Does What {#pr-begin-who}

These are the rights of a new company. Your administrator can change them.

| Step | Who does it |
|---|---|
| Ask for a purchase | Anybody, in **My Requests** |
| Approve the request | The CEO, unless your company chose somebody else in [Approval Chains](#ctl-chains) |
| Make the order and give it to the supplier | Procurement, or the CEO |
| Approve the order | The CEO, unless your company chose somebody else |
| Record what arrives, ask for a payment | Procurement, or the CEO |
| Receive goods into the warehouse | The warehouse |
| Pay | Finance |

Management, Finance, Operations and the warehouse can read all three screens. They see the prices you pay.

## Purchase Requests {#pr-requests screen=/procurement/purchase-requests}

This list shows every purchase your colleagues asked for. A person who only asks follows theirs in
[My Requests](#ws-my-requests-purchase).

| What you see | What it means |
|---|---|
| **Drafts** | Being written, or sent back to be corrected. Nobody has to answer yet |
| **To Approve** | Waits for its approver |
| **Approved** | You can order it now. One that is ordered in part stays here until the rest is |
| **Ordered** | An order was made for all of it |
| **No number yet** | A request gets its number when it is approved |
| **Purchase Orders** | The orders made from it. Press one to open it |

Press a row to open the request. The sentence under the four stages, **Ask**, **Approve**, **Order** and
**Ordered**, says what happens next.

### Write a Request Here {#pr-request-new needs="MOD-62 create"}

Procurement can write a request here, for example for a colleague who phoned.

1. Open [Procurement · Requests](/procurement/purchase-requests) and press **New Request**.
2. Choose the **Department** the purchase is for.
3. In **Justification**, write why it is needed. The approver decides on these words.
4. Under **Items**, type at least two letters and choose from the list. The list holds kinds of spending, not every product:
   for a stapler, choose the line for office supplies, and write *stapler* in **Justification**.
5. Enter how many, and the price of one in francs. If you do not know the price, enter your best idea of it: an empty price
   counts as 0.
6. Press **Add item** for another line.
7. Press **Create request**. Its page opens. It is a draft, and nobody has been asked yet.
8. Press **Submit for Approval**, then confirm. You cannot change it any more.

The approver gets an alert. When they answer, whoever wrote the request gets one too. If it was refused, it is a
draft again: open it, read the reason, press the pencil to correct it, and submit it again.

### Approve or Refuse a Request {#pr-request-approve needs="MOD-62 approve"}

This is for the person who approves: the CEO in a new company.

1. Press the alert **Approval needed**, or open [Control · Approvals](/control/approvals) and press **Review** on the
   row.
2. Read why it is asked for, the items and the total.
3. Press **Approve**. To refuse it, press **Reject**, write the reason, and press **Reject Request**. The person who
   asked reads your reason.
4. Praxis may ask who you are, because your signature goes on the paper. With your phone, use your fingerprint or your face.
   Without it, press **Use My Password**, type your password and press **Confirm**. You are not asked again for five
   minutes.

If you opened it from **Approvals**, the next request that waits for you opens by itself. Close the window when you have
finished.

An approved request buys nothing by itself: a buyer makes an order from it, and that order is approved too.

### Finish a Request Without Ordering the Rest {#pr-request-finish needs="MOD-62 edit"}

Do this when a part was ordered and nobody needs the rest.

1. On the request, press the three dots, **Purchase request actions**.
2. Press **Nothing More to Order**, then confirm.

The request is finished. No other order can be made from it, and this cannot be undone.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Say why this is needed. | **Justification** is empty. | Write the reason in one sentence. |
| Choose at least one item to buy. | No item is on the request. | Choose an item under **Items**. |
| Choose the item on every line, or remove the line. | You typed words without choosing from the list. | Press the item in the list, or remove the line. |
| Enter a quantity above zero on every line. | A line has no quantity. | Enter how many. |
| It came back. Correct it, then send it for approval again. | The approver refused it. | Read their reason, press the pencil, correct it and submit it again. |
| Part of it is ordered. Make another order for the rest, or say that nothing more will be ordered. | An order exists for some of it. | Press **Make Order** for the rest, or finish the request. |

#### Related

- [Ask for a Purchase](#ws-my-requests-purchase-new)
- [Review a Request](#ctl-approval-review)

## Purchase Orders {#pr-orders screen=/procurement/purchase-orders}

A purchase order tells one supplier what you buy and at what price. Once the supplier has it, your company is
expected to pay. That is why it is approved first.

| Where it stands | What it means |
|---|---|
| **Draft** | Being written, refused, or unlocked to be corrected |
| **Issued** | Locked, and waiting for its approver. The supplier has received nothing |
| **Approved** | It has its number. Give it to the supplier and wait for the goods |
| **Partly Received** | Some of it arrived |
| **Received** | All of it arrived. It closes when it is paid |
| **Closed** | Nothing more to do |
| **Cancelled** | It is not used any more |

The list also shows what each order costs, in four columns: **Net Payable** is what the supplier will get,
**Requested** is what Finance was asked to pay, **Paid** is what has left, and **Left to Pay** is the rest.

### Make an Order From a Request {#pr-order-new needs="MOD-60 create"}

Make sure that the supplier is in Praxis first. Only a supplier who is active, verified and approved can be chosen: see
[Suppliers](#mdp-suppliers).

1. Open [Procurement · Requests](/procurement/purchase-requests), press **Approved**, and open the request.
2. Press **Make Order**. The order form opens with the items still to buy.
3. In **Supplier**, type a few letters and choose the supplier.
4. In **Category**, choose **Operations** if you buy for a client's file, and then choose the file. Choose **Overhead** for
   your own company, such as office paper.
5. Enter the **Delivery Date** and the **Delivery Location**: when and where the supplier must bring the goods.
   If the place is not found, choose the line that keeps the text you typed.
6. Under **Items**, check each quantity, and type the price the supplier gave you, without tax. To buy only a part now,
   lower the quantity: the rest stays on the request.
7. Press **Create Order**. Its page opens, marked **Draft**. Nobody has been asked yet.
8. Look at **Total Before Tax**, **VAT** and **Total With Tax**. Praxis works out the VAT from each item.

The boxes you may leave as they are:

| Box | What it is for |
|---|---|
| **Currency** | The money of the prices. It is the franc unless you change it |
| **Payment Means** | How the supplier wants to be paid |
| **Payment Days** | How many days you have to pay after the invoice |
| **WHT % (Air)** | The tax your company keeps back from the supplier and pays to the State. The grey 5 is only an example: while the box is empty, nothing is kept back. Ask Finance what to enter |
| **Bank**, **Account Number**, **Account Name** | The supplier's account |
| **Advance Paid** | What the supplier has received already |
| **Terms**, **Remarks** | Words printed on the order, which the supplier reads |

### Make an Order Without a Request {#pr-order-alone needs="MOD-60 create"}

Use this only when the purchase could not wait, such as a truck that broke down.

1. Open [Procurement · Purchase Orders](/procurement/purchase-orders) and press **New Order**.
2. Press **This order has no purchase request**.
3. Under **Why There Is No Request**, choose the reason. With **Another reason**, write it. The approver reads it.
4. On the first line, choose what you buy, and enter its quantity and its price. Press **Add Item** for another line.
5. Fill in the rest as for any order ([Make an Order From a Request](#pr-order-new)), and press
   **Create Order**.

### Issue the Order {#pr-order-issue needs="MOD-60 edit"}

Issuing means: you have finished writing, and you ask for the approval. Nothing is sent to the supplier.

1. On the order, check the supplier, the quantities and the total. Press the pencil to correct a mistake.
2. Press **Issue the Order**. When the order has no supplier, the button is **Choose the Supplier**: do that first.
3. If **Company** shows, check the company that buys, or choose it when it is empty: the button stays grey until you do. If you
   do not know which one pays, ask Finance.
4. Press **Issue the Order** again.

The order is locked and reads **Issued**. The line under its title says whose approval it waits for. They get an alert, and you
get one when they answer.

### When Your Order Is Refused {#pr-order-refused needs="MOD-60 edit"}

You get an alert, and the order is a **Draft** again.

1. Press the alert, or open [Procurement · Purchase Orders](/procurement/purchase-orders), press **Drafts** and open the
   order. The reason is at the top of its page.
2. Press the pencil, correct the order, and press **Save Changes**.
3. Press **Issue the Order** again. It goes back to the approver.

### Approve or Refuse an Order {#pr-order-approve needs="MOD-60 approve"}

This is for the person who approves: the CEO in a new company. Your approval is what lets the order go to the supplier.

1. Press the alert **Approval needed**, or open [Control · Approvals](/control/approvals) and press **Review** on the
   row.
2. Check the supplier, the prices, the total and who asked. An order with no request says why.
3. Press **Approve**. Your signature goes on the order, so Praxis asks who you are. With your phone, use your
   fingerprint or your face. Without it, press **Use My Password**, type your password and press **Confirm**.

The order reads **Approved** and has its number. To refuse, press **Reject** and write the reason: the order is a
**Draft** again, and the buyer corrects it and issues it again.

### Give the Order to the Supplier {#pr-order-supplier needs="MOD-60 view"}

Praxis sends nothing to the supplier by itself. You do it, once the order is **Approved**.

> **Important:** An order the supplier has received cannot be taken back. Check it before it leaves: the supplier's
> name, each quantity, each price, the total, the delivery date and the place.

1. On the order, press **View**. The paper opens, as the supplier will read it.
2. Just above the paper, on the right, choose **FR** or **EN**, the supplier's language. The same two letters in the top bar
   change the whole of Praxis instead.
3. Read all of it. It must show a number and a signature. It shows your prices for this supplier only.
4. Press **Download**. The order is saved on your computer as a PDF.
5. Send that file to the supplier from your own mailbox, or print it and hand it over.

When your role may also send emails from Praxis, **Send** is at the top of the paper. It opens an email to the
supplier with the order joined. Check the address, then send it. In a new company only the CEO has this button, and
they need a [connected mailbox](#sc-setup-mine).

Praxis does not write on the order that you gave it to the supplier. Ask the supplier to confirm that they
have it.

### Correct an Approved Order {#pr-order-unlock needs="MOD-60 edit"}

An approved order is locked. While nothing has arrived, you can ask to open it again.

1. On the order, press the open padlock, **Request Unlock**.
2. Write what is wrong, for example *The quantity is wrong*, and press **Request Unlock**.
3. Wait for the answer. The person who approves orders finds it in
   [Procurement · Purchase Orders](/procurement/purchase-orders), under **Unlock Requests**.
4. You get an alert once they agree, and the order is a **Draft** again. Press the pencil, correct it and save.
5. Press **Issue the Order** again. It is approved again and keeps its number.
6. If the supplier already has the first one, give them the new one, and tell them that it replaces the old one.

To answer such a request, open the order and press **Approve**, then **Unlock the Order**. To refuse, press
**Reject**, then **Keep It Locked**: the order stays as it was.

### Cancel an Order {#pr-order-cancel needs="MOD-60 edit"}

An order can be cancelled as long as nothing has arrived. This cannot be undone.

1. On the order, press the three dots, **Purchase order actions**, then **Cancel the Order**.
2. Read the question, and press **Cancel the Order** again. **Keep It** leaves it as it is.
3. If the supplier has the order, tell them yourself. Praxis does not.

A payment that was asked for and not paid yet is withdrawn too. If an advance was already paid, tell Finance: the supplier owes
it back.

### Ask Finance to Pay {#pr-order-pay needs="MOD-60 edit"}

Most of the time you ask for nothing: when the supplier's invoice arrives, give it to Finance, by hand or by email. They record
it in [Payments · Payables](/payments/payables) and pay it there. In a new company a buyer may record it there too: agree with
Finance who does it, so that it is not recorded twice.

Once everything has arrived, **Request Payment** becomes the large button of the order. Do not press it if the supplier's invoice
is there or on its way.

Ask for a payment yourself only when the supplier wants money before the invoice. That is an advance.

1. On the order, press the three dots, **Purchase order actions**, then **Request Payment**.
2. Look at **Left to Pay**. **Amount** is filled in with all of it: type less for a part.
3. Press **Request Payment**. **The payment request is sent for approval.** shows.

The request is approved, then Finance pays it. The order shows it under **Requested**, then under **Paid**. When the
invoice comes, the advance is taken off it, so nothing is paid twice.

### Close an Order That Will Not Be Completed {#pr-order-close needs="MOD-60 edit"}

Do this when the supplier will never bring the rest.

1. On the order, press the three dots, **Purchase order actions**, then **Close Order**.
2. Write the reason, and press **Close Order**.

Nothing more can be received on it. You pay only for what arrived. An order that arrived in full and is paid closes by
itself.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Say why there is no request. | **Why There Is No Request** is empty. | Choose the reason, or write it. |
| Couldn't load the choices | Your role may not see suppliers, or operations files. | Ask your administrator: see [Check Your Access First](#pr-begin-access). |
| No approved purchase request with something left to order. | No request is ready, or you typed a wrong word. | Look at the request: it may still wait for its approval. |
| The supplier is not in the list | They are not in Praxis yet, or not active, verified and approved. | Ask Finance to add or finish the supplier: see [Suppliers](#mdp-suppliers). |
| Waiting for approval | The approver has not answered. | Wait, or call the person named on the order. |
| Somebody asks to change it. The answer is awaited. | An unlock was asked for. | Wait for the approver. |
| No mailbox connected. Connect your mailbox in the Email Setup tab, then send from here. | You pressed **Send** and Praxis does not know your mailbox. | [Connect Your Mailbox](#sc-setup-mine), or press **Download** and send the file yourself. |
| It gets its number, and can be sent, as soon as it is approved. | The paper you look at is a draft. | Do not give it to the supplier. Issue it first. |

#### Related

- [Suppliers](#mdp-suppliers)
- [Review a Request](#ctl-approval-review)
- [Approval Chains](#ctl-chains)

## Goods Received {#pr-receipts screen=/procurement/goods-received}

A goods received note says what arrived on an order. Finance looks at it before they pay the supplier, so record
only what you have really seen and counted.

An order can arrive in several deliveries. Record each one on its own: the order keeps count, and stays open until
the last one.

| Where the goods went | What it means |
|---|---|
| **Not Sent to the Warehouse** | You have them, and nothing more was said |
| **Sent to the Warehouse** | The warehouse was asked to check them and put them away |
| **Delivered to the Client** | The supplier took them straight to the client |

### Record What Arrived {#pr-receipt-new needs="MOD-61 create"}

Count the goods first, with the supplier's delivery paper in your hand.

1. Open the order in [Procurement · Purchase Orders](/procurement/purchase-orders) and press **Receive Goods**. You
   can also press **Record Goods Received** in [Procurement · Goods Received](/procurement/goods-received) and choose the
   order.
2. Check the **Date**: the day the goods arrived.
3. Under **What Arrived**, look at **Received Now**. It shows everything still to come. If less arrived, type what you
   counted. Enter 0 for an item that did not come.
4. In **Condition**, write *Good*, or what is damaged.
5. In **Note**, write what is missing or wrong.
6. Check the numbers once more, then press **Record Receipt**. A recorded note cannot be changed.

If you started from the order, you stay on it: it now reads **Partly Received** or **Received**. The note, with its own number,
is among the cards of the order, under **Goods Received**: press it to open it. If you started from the list of goods received,
the note opens by itself. Operations, Management, Finance and the CEO get an alert.

If something is still to come, the order reads **Partly Received**. When the next delivery arrives, do the same again:
**Received Now** then shows only the rest.

The goods count at once. The paper of the note also goes to its approver, the CEO in a new company. You do not have to wait
for that.

### Say Where the Goods Went {#pr-receipt-where needs="MOD-61 edit"}

If the goods stay in your office, do nothing. Otherwise:

1. Open the goods received note, from the order or from [Procurement · Goods Received](/procurement/goods-received), and look at
   the button beside the title.
2. Press **Send to the Warehouse** when your warehouse keeps them. Press it again to confirm. This is done once.
   The warehouse finds them in [Warehouse · Inbound / GRN](/wms/inbound), to check and put away.
3. Press **Add Delivery Note** instead when the supplier took them straight to your client. Choose the delivery note the
   client signed, and press **Save**. It may be behind the three dots, **Goods receipt actions**.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| At most 15 | You typed more than is still to come, 15 here. The button stays grey. | Type the number on the order. Write the extra goods in **Note**, and call the supplier. |
| These goods are received. Send them to the warehouse, or add the delivery note if they went straight to the client. | The note is recorded. | Say where the goods went, or do nothing if they stay in your office. |
| Its paper waits for approval | The note counts already. Only its signature is awaited. | Nothing. |
| No delivery note yet | The operations file of the order has no delivery note. | Ask Operations to prepare it first. |

#### Related

- [Approval Chains](#ctl-chains)
- [Operations · Files](/operations/files)
