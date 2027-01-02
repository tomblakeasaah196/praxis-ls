---
title: Sales & CRM · Leads
area: sales
summary: Work every company from its first request to the win: the open pipeline, the company's record, its one Next Move, emailing it, asking for its papers, having Operations price a request, pricing, approving and sending the quotation, and what your quotations earn.
covers: client/src/features/sales/leads.tsx, client/src/features/sales/lead-360.tsx, client/src/features/sales/lead-mails.tsx, client/src/features/sales/lead-next-move.ts, client/src/features/sales/request-costing-dialog.tsx, client/src/features/sales/request-documents-dialog.tsx, client/src/features/costing/costing-requests.tsx, client/src/features/commercial/quotations.tsx, client/src/features/commercial/margins.tsx, client/src/features/commercial/margin-totals.tsx, client/src/features/commercial/quotation-editor.tsx, client/src/features/commercial/quotation-worksheet.tsx, client/src/features/commercial/quotation-settings.tsx, client/src/features/commercial/quotation-actions.tsx, client/src/features/commercial/accept-dialog.tsx, client/src/features/commercial/pro-forma-dialog.tsx, client/src/features/masterdata/signatories-tab.tsx, src/modules/sales/lead, src/modules/costing/costing_request, src/modules/commercial/quotation
---

**Leads** is where a sale starts and ends. A company comes in, you open its record, and everything you do
for it is done from there: email it, ask for its papers, record the request, have Operations price it,
price and send the quotation, and make it a client when it is won. Salespeople work here every day; Operations see
only the prices they are asked for, in **Costing Requests**.

## Where to Begin in Sales {#sales-begin}

A salesperson brings in companies, finds out what each wants moved, gets a price, and brings back the client's
yes. Praxis keeps all of it on one page for each company.

### The Words You Will Meet {#sales-begin-words}

| Word | What it means |
|---|---|
| Lead | A company that may buy from you. The list of them is **Leads** |
| **Prospect** | A company that has not bought yet. It becomes a **Client** when it says yes for the first time |
| Request | What the company wants moved: which goods, from where, to where |
| Costing | What the job will cost your own company. Operations prepare it |
| Quotation | The paper that tells the client your price |
| Margin | The price less the cost: what your company earns |
| **Next Step** | What somebody must do next for the company, with a date |
| Incoterm | The trade term that says who pays for which part of the transport, such as FOB or CIF. Ask the client which one is on their contract |
| HT and TTC | The price before VAT, and the price with VAT |

### What to Do Each Day {#sales-begin-day}

1. Open [Sales & CRM · Leads](/sales/leads). Press **Overdue**, then **Due Today**. Open each company and do its
   **Next Step** ([Do the Next Step](#sales-lead-step)).
2. Press **All**. A company with **No Owner Yet** belongs to nobody: [take it](#sales-leads-take).
3. Open [General Enquiries](/sales/enquiries) and answer the new messages
   ([Answer a Message](#sw-enquiry-reply)).
4. Open [Sales & CRM · Quotations](/sales/quotations) and press **Draft**. A quotation that has a number there is
   approved and waits for you to send it. One without a number is not approved yet.
5. Press **Sent**. Call the clients who have not answered, soonest **Valid Until** first.

Press the bell at the top of the screen for your alerts. One comes when a costing is ready, when a quotation is
approved or refused, and when a client answers.

### From the First Call to the Yes {#sales-begin-path}

| Step | Who does it | Where |
|---|---|---|
| 1. Write down the company | Sales | [Capture a Lead](#sales-leads-capture) |
| 2. Write down what it wants moved | Sales | [Record a Request](#sales-lead-request) |
| 3. Ask for its papers | Sales | [Request Documents](#sales-lead-documents) |
| 4. Ask what the job costs | Sales | [Request Costing](#sales-lead-costing) |
| 5. Work out the cost | Operations | [Price a Request](#sales-costing-price) |
| 6. Approve the cost | The CEO in a new company | [Control · Approvals](/control/approvals) |
| 7. Make the quotation and set the price | Sales | [Create the Quotation](#sales-lead-quote) |
| 8. Approve the quotation | The CEO in a new company | [Control · Approvals](/control/approvals) |
| 9. Send it | Sales | [Send the Quotation](#sales-quotations-send) |
| 10. Say yes or no | The client, online | [What the Client Sees](#sales-quotations-client) |
| 11. Do the work | Operations, on the file that opens by itself | [Operations · Files](/operations/files) |

### Who Sees Costs and Margins {#sales-begin-money}

- The client sees your prices only. No cost, no margin and no note from the costing is on the quotation, its PDF, its
  email or its web page.
- Everybody who may open a quotation sees the cost and the margin inside it. In a new company: Sales, Management,
  Finance, the CEO and the Super Admin.
- The **Margins** tab, and the cost and margin in the list of quotations, are for the roles that see margins. In a new
  company, Sales does not.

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
| **Sort by** | The order of the list. It opens with the soonest next step first. |
| The button with the wheel, **Task Settings** | Who a new lead is sent to, and how urgent it is ([Choose Who Automatic Tasks Come From](#ws-tasks-settings)). Shown to people who may approve in My Workspace. |

Each row shows the company's name, whether it is a **Prospect** or a **Client**, and its next step with its
date. A company with **No next step** needs one: open it and set one.

### Take a New Lead {#sales-leads-take needs="MOD-20 edit"}

When somebody asks for a quotation on your website, in the client portal or by email, the company joins the
list with **No Owner Yet**, and everyone who works on leads receives the task at once in [Chat](#sc-chat-task).
The first to take it owns the lead.

1. Press **Take It** on the message in Chat, or open the company and press **Take It** on its **Next Step**.
   **This lead is yours** shows.
2. Answer them: [email the company](#sales-lead-email), or call and [log it](#sales-lead-log).

The task closes by itself as soon as you have answered, with a note of how and when. A follow-up is set two
working days later; press **Change** on the **Next Step** to choose another day. When nobody has taken it
within 4 working hours, everyone is told once more, and so is the head of your company.

A request from a company that already has an owner goes to that owner only.

### Find a Company {#sales-leads-find}

1. Open [Sales & CRM · Leads](/sales/leads).
2. Type in **Search companies**: a company, a contact, a phone number or a request's reference.
3. Press a row. The company's record opens beside the list.

### Capture a Lead {#sales-leads-capture needs="MOD-20 create"}

1. Open [Sales & CRM · Leads](/sales/leads).
2. Type the company's name in **Search companies** first: it may be there already.
3. Press **Capture Lead**.
4. Enter the **Company or Person**, and the **Phone or Email**. In **What Do They Need?**, choose the service if you
   know it.
5. In **Next Step**, write what you will do next, such as *Call back*, and choose its day under **Due**.
6. Press **More Details** to add the **Contact Person**, the **Address** and the rest. You can also add them later.
7. Press **Capture Lead** at the bottom. The company's record opens. It is yours, and nothing is sent to the company.

If **Already here** shows, Praxis knows this company. Press **Open It** and work on that one.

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

The six tabs:

| Tab | What it holds |
|---|---|
| **Activity** | Every call, note, meeting, email, costing and quotation, newest first. |
| **Emails** | Every email with the company, whichever of our mailboxes it is in. |
| **Requests** | Each request, its stage, its value and, once asked, its **Costing**. |
| **Quotations** | The quotations sent to the company, when your role may see them. |
| **Signatories** | The people who may accept a quotation or sign a paper for the company. |
| **Details** | The company's contact, address and owner. |

### Do the Next Step {#sales-lead-step needs="MOD-20 edit"}

Every open company should have a **Next Step**, so that nobody is forgotten. It is at the top of its record, and in
your [tasks](#ws-tasks) too.

1. Do what it says: call, write, visit.
2. Press **Done**. Choose what happened, such as **Call**, and write it in one line.
3. Under **What's Next?**, write the next thing to do and its date. Press **Save**.

To move it to another day, press **Change**. When there is none, press **Set Next Step**.

### Email the Company {#sales-lead-email needs="MOD-72 create"}

An email you send leaves your company and cannot be taken back. Read it once more first, and check the address.

1. Open the company's record.
2. Press the envelope beside the main button, or the company's email address.
3. The subject starts with the number of the company's newest open request. Write the rest after it, or
   change it.
4. Write, then press **Send**. The email and the reply are kept on the company's **Emails** and **Activity**.

### Read the Company's Emails {#sales-lead-emails needs="MOD-20 view"}

1. Open the company's record, then its **Emails** tab.
2. Press a conversation: who wrote, to whom, the text and the files, newest first. You can read it even
   when it is in a mailbox you do not have.
3. Pictures kept on another website wait until you press **Show Images**, as in Mail.
4. To answer, press **Open in Mail**. Without that mailbox, the tab says which one it is in, so you know
   whose answer to ask for.
5. To put a file on a request, press **File on** beside it. With several requests, choose the one it
   is for.

### Say Who May Sign {#sales-lead-signatories needs="MOD-20 edit"}

Only the people listed here can accept a quotation or sign a paper online for the company. The code to sign
goes to their own email address.

1. Open the company's record, then its **Signatories** tab.
2. Press **+ Add**. Under **Copy From a Contact**, you can choose a contact to fill in their details.
3. Enter the **Full Name**, the **Role** and the **Email**, and tick under **May Sign** the papers they may
   sign.
4. Press **Add Signatory**.

To change a person, open the three dots beside them: **Edit**, **Stop Signing** or **Remove**. What they
signed stays signed. When the company becomes a client, its signatories go with it.

### Request Documents {#sales-lead-documents needs="MOD-72 create"}

Ask the company for the papers its client record will need, in one email.

1. Open the company's record and press **Company Actions**.
2. Press **Request Documents**. ![The Request Documents checklist](shot:sales-lead-documents)
3. Tick what to ask for. A paper already **On File** is not ticked.
4. Choose the **Language** of the email: the company's own is chosen for you. It is not asked when your
   company writes to clients in one language only ([Document Templates](#set-templates)).
5. Press **Write Email**. The email opens with the list in it. Nothing has left yet.
6. Check the address, the greeting and the list, then press **Send**. The company receives it at once.

When the company replies, its attachments wait on the request: see
[File a Reply's Attachment](#sales-lead-file-mail).

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No document is set as required for clients yet. Set them in Master Data under Document Types. | Your company has not said which papers a client needs. | Ask the person who keeps Master Data to set them. |
| This company has no email yet: add the address in the email. | The company's record has no email address. | Type the address in the email before you send it. |

### File a Reply's Attachment {#sales-lead-file-mail needs="MOD-20 edit"}

The quickest way is beside the file itself, on the company's [Emails](#sales-lead-emails) tab. From the
request:

1. Open the company's record, then the request on its **Requests** tab.
2. Under **From the Company's Mail**, find the file the company sent.
3. Press **File on Request**. The file joins the request's documents and stays in the Library.

### Record a Request {#sales-lead-request needs="MOD-20 create"}

1. Open the company's record.
2. Press **New Request** (the main button when nothing is open, or in **Company Actions**).
3. Say what the company wants moved, the service and the route, then save.

Add what you already know about the cargo: **Package Count**, **Volume (m³)** and, for sea freight,
the **Containers** (one line per container type, such as 2 × 40' High Cube). Operations see them, and
**Suggest Charges** uses them for the charges priced per container. A request sent from your website or the
client portal brings its packages with it: how many, their sizes and the volume they make.

On a sea service the two ends of the route are ports, and on an air service airports. Type a name, a
city, a country or a code, such as CMDLA, and pick the port from the list. If it is not there, press the
line that keeps your words to **confirm it later**: the request is saved with what you typed. While no
service is chosen, the list offers ports and airports together.

To add a paper the client gave you, open the request on the **Requests** tab and press **Attach a Document**: a PDF or
a picture, 10 MB at most. To correct the request, press **Edit** there.

### Confirm a Port {#sales-lead-ports needs="MOD-20 edit"}

A visitor may ask for a port the list did not find. The request keeps the visitor's words, and its card
on the **Requests** tab reads **Port to Confirm** (**Airport to Confirm** on an air service).

1. Open the company's record, then the request on its **Requests** tab.
2. Under **Port to Confirm**, read what the request says.
3. Search the port and pick it. If the list does not have it, press **Search worldwide for** and its name, or add it
   by hand when your role may add places.

The request, its quotation and its operations file then use that port, and the notice goes away.

### Request Costing {#sales-lead-costing needs="MOD-20 edit"}

Operations price the request in the Costing editor and send it back to you. No operations file is opened
to price it.

1. Open the company's record.
2. Press **Request Costing**. ![The Request Costing form](shot:sales-lead-costing)
3. Pick the **Request** if the company has more than one open.
4. Check **Needed By**: two working days from now is chosen for you.
5. Leave **Send To** on **Operations** so anyone who prices costings can take it, or pick a person. When
   nobody on the Operations team can price yet, the form says so at the top and you pick the person.
6. Add anyone to **Also Tell**: they are told now, and again when the costing is ready.
7. Check the **File Details**. They open filled in from the request: the weight, packages, volume, the
   commodity and the places. Fill in what is still empty; required fields are marked. Nothing asked
   only once a shipment exists (the arrival dates, the bill of lading, the vessel) is asked here. What you
   fill in or correct is kept on the request too, so you never type it twice.
8. Press **Send to Operations**. The request shows **Costing** with its due date, and the company's
   **Activity** shows **Costing requested**.

Whoever has it to price and everyone under **Also Tell** get a notification and a message from you in
Smart Comms, with the request, the company, the date it is needed by, your note and a link. In TEST only
the notification goes: chat is always real.

The company's **Next Step** moves on by itself: to following up the costing while Operations price it,
to sending the quotation once it is ready, and to following up the quotation once it is sent. You can
still change it by hand. The steps Praxis writes itself read in the language you work in. A step
somebody typed stays as it was typed.

The request's stage follows the work too: **Contacted** once a costing is asked for, **Quoted** once the
quotation is sent, **Won** once the client accepts it. It never goes back by itself.

The price comes back to you as soon as the costing is approved. Everyone concerned is told again the same
way, the **Activity** shows **Costing ready** and the main button becomes **Create Quotation**. If the
costing is changed and approved again later, you are told again: check the quotation made from it.

An approver may send the price back to Operations first. The request then shows **Sent Back** beside
**Costing**, with who sent it back, when and why: Operations are correcting it, and there is nothing for
you to ask again.

To take the request back while it is being priced, open it and press **Withdraw Costing Request**.
Operations are told to stop. What they already priced is kept, and you can ask again.

### Remind Whoever Is Pricing {#sales-lead-remind needs="MOD-20 edit"}

1. Open the company's record, on its **Activity** tab.
2. Under **Costing requested**, read who asked, who was told and when. **Not reached** names anyone the
   notification and the message both missed.
3. Press **Remind**. Whoever has it to price gets a new notification and a message from you. When nobody
   has taken it, the whole Operations team gets it.

The line then says when it was last used and by whom. One reminder can go every four hours for a request,
whoever sends it, so **Remind** waits until then. It goes once the costing is priced or withdrawn.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Fill in the marked fields. | Something Operations need is empty. The form takes you to the first one, and each says what it needs. | Fill them in, then press **Send to Operations** again. |
| Nobody on the Operations team can price costings yet. | Nobody's role lets them price, so a request sent to the team would reach no one. | Pick a person under **Send To**, or ask one of the people named to give someone that right. |
| Choose the service on the request first: Operations price a service. | The request has no service. | Open the request, choose the service, then ask again. |
| A costing is already asked for on this request. | Operations already have this request. | Wait for it, or open it from the request's **Costing**. |
| A costing is already asked for on this request. An approver sent it back, and Operations are correcting it. | The price was not approved, and Operations are changing it. | Wait for it: it comes to you once it is approved. |
| This person cannot price costings. Pick someone who can, or send it to Operations as a team. | The person picked may not price. | Pick someone else, or leave it with **Operations**. |
| A reminder was sent on 23/12/2026 10:00. You can send another from 23/12/2026 14:00. | Someone already reminded them in the last four hours. | Wait until the time it gives, or call them. |
| The reminder reached nobody. Tell them yourself, or try again in a moment. | Neither the notification nor the message arrived. | Call them, or press **Remind** again. |
| Nobody can price this request yet, so there is nobody to remind. | Nobody holds it, and nobody on the Operations team can price. | Ask Operations to give it to someone in **Costing Requests**. |

### Create the Quotation {#sales-lead-quote needs="MOD-27 create"}

1. Open the company's record. The main button says **Create Quotation** once the costing is approved.
2. Press it. The quotation opens on its worksheet with the costing's lines, each at its cost, addressed
   to the company the request came from. If the client writes to you in French, the draft says so: press
   **Switch to French** and its lines, terms and page change language. A cost nobody is billed for is left
   out, and the **Margin** tab names it.
3. Type a price for each family, send it for approval, then send it to the client: see
   [Quotations](#sales-quotations).

Without a costing, **New Quotation** in **Company Actions** starts an empty one.

### Log Activity {#sales-lead-log needs="MOD-20 edit"}

1. Open the company's record.
2. Press **Log Activity**: what happened (a call, a visit, a note) and the next step with its date.
3. Save. The next step goes to your **Today** in My Workspace.

For a note alone, type it at the top of the company's **Activity** and press **Add**.

The company's owner, whoever has the next step and anyone who wrote in its activity before get a notification
with your words. To reach another colleague, type `@` in the note and choose their name: they get an email
too. It works the same in a meeting's notes, which reach whoever organised the meeting and the colleagues
invited.

### Schedule a Meeting {#sales-lead-meeting needs="MOD-21 create"}

1. Open the company's record, press **Company Actions**, then **Schedule Meeting**.
2. Check the **Subject**, choose **When** and the **Duration**, and enter the **Location**.
3. Under **Attendees**, add the colleagues who come with you. The company itself is not invited: call or email it.
4. Press **Schedule Meeting**. The meeting is on the company's **Activity** tab.

After the meeting, open it there. Write what was said under **Notes and Minutes**, and press **Add Note**.
**Client Discovery** has a list of questions to ask a new client, each with room for the answer.

### When a Client Refuses {#sales-lead-refused needs="MOD-20 edit"}

A client may refuse a quotation online. Someone who may approve quotations can also write it down for them,
with **Record Decline** on the quotation. Either way, at once:

- The company's **Next Step** becomes to follow the refusal up, with the reason the client gave. It is due
  within one working day.
- The request stays **Quoted**, because a refused price is often the start of the next one.

Send a new quotation for the request, and the next step goes back to following the quotation up. When the
deal is really over, open the request on the **Requests** tab, choose **Lost**, say why, and press **Mark Lost**. A lost
request cannot be reopened: to start again, record a new one. If the company's next step was about that
request, it goes too: the next one is to work another open request, or, for a prospect with nothing else
open, to decide what is next.

### When a Request Is Won {#sales-lead-won needs="MOD-20 edit"}

A client who accepts a quotation online wins the request. So do
[an acceptance you record for them](#sales-quotations-answer) and **Mark Won** on the request, for those who
may approve. Each way, at once:

- The company becomes a client. If its record still lacks fields your company requires, such as the
  NIU, RCCM or phone, it is saved as a **Draft**, and Finance gets a notification naming what is missing
  before the first invoice. The request's owner reads who was asked.
- Its operations file opens with what the request says: route, cargo, weight, packages, containers. An
  address the client typed is kept as they wrote it. Operations are told what is left to fill in, and
  which address to pin on the map.
- The costing goes onto that file, so nobody prices it twice. So does anything the client said when
  accepting: when the cargo is ready, who to call at pickup and at delivery.

If a won request has no operations file yet, the request says so. Press **Open File** on it.

### Make a Client {#sales-lead-client needs="MOD-20 edit, MOD-03 create"}

When a prospect's request is won, the main button says **Make Client**.

1. Press **Make Client**.
2. Fill in the client fields Master Data needs, then save. The company becomes a **Client**.

### Archive or Reopen {#sales-lead-archive needs="MOD-20 approve"}

1. Press **Company Actions**, then **Archive**, and say why. The company leaves the pipeline; find it again
   under **More Views**, **Archived**.
2. {needs="MOD-20 edit"} To bring it back, open it and press **Reopen**.

#### Related

- [Quotations](#sales-quotations)
- [Margins](#sales-margins)
- [Costing Requests](#sales-costing-requests)

## Quotations {#sales-quotations screen=/sales/quotations}

A quotation is one worksheet and one document. You price it by family or by line and see the margin as you
type, it is approved, and then it goes to the client with a link they answer on. A line at the top shows
where it is: **Prepare**, **Approve**, **Send**, **Client's Answer**, **Accepted**.

![A quotation's worksheet](shot:sales-quotation-worksheet)

| Tab | What it shows |
|---|---|
| **Worksheet** | One row for each family with its quantity, its cost, its price, its VAT and its margin, or every line: choose **By Family** or **By Line**. The totals sit under it: **Cost**, **Price (HT)**, **Margin**, **Margin %**, **VAT** and **Total (TTC)**. |
| **Margin** | The margin of the whole quotation and of each family, in a table and in bars that move as you change a price. The costs the costing counted and the client is not billed are named there and count against the margin. |
| **Preview** | The pages the client receives, as they print, in the quotation's language. It shows your changes before you save them, and says they are not saved yet. |

The list of quotations shows each one's company, request, total and status. **Draft** stands in
place of its number until it is approved: that is when it gets one. If your role sees margins, it also
shows **Cost**, **Margin** and **Margin %** on each row, and their totals above the list. The totals follow the
search and the status you pick, and count one currency at a time.

### Price the Worksheet {#sales-quotations-price needs="MOD-27 edit"}

1. Open the quotation. Lines from a costing come in at their cost: nothing is marked up for you.
2. Choose **By Family** or **By Line**. The worksheet opens the way you left it, on any computer.
   - **By Family**: on the family's row, type how many under **Qty**, then the **Unit Price** or the whole
     **Price**. The other one follows. Press the family's name to see its lines.
   - **By Line**: type each **Unit Price**. The tick under **VAT** says whether the line carries VAT.

   The margins change as you type, and one below zero turns to the warning colour. A line with no cost
   counts as costing nothing. What you pay for the client has no price to type: it is billed at its unit
   cost plus the **Supplier VAT**. The ⓘ beside its price says so.
3. For the rest of a line, press its **Details**: another rate of VAT, its family, what it is, the cost that
   came from the costing, and **Remove**. On a phone, **Details** holds the cost of every line.
4. Choose how each family prints, under **Prints As**:

   | Choice | What the client sees |
   |---|---|
   | **Show Lines** | Every line, with its quantity, unit price and amount. |
   | **One Total** | The family as one line with its total. This is the default. |
   | **One Price** | The family as one line, at the price you typed for it. |

   **Print All Families As**, above them, sets one choice for every family. The arrows beside a family move it up or down.
5. Press **Preview** to see the pages, saved or not. Then press **Save Worksheet**, or **Send for Approval**,
   which saves first. If you leave with lines that are not saved, Praxis asks first.

A price typed on a family is kept to the franc. It is shared over the family's services by what each costs, and
never touches what you pay for the client. Add a line, remove one or change a cost, and the family stays at
your price. Choose **Show Lines** or **One Total** again, and each line keeps its share as its own price.

A new version keeps the prices typed for its families. **Import From Costing** keeps them for the families that
are on the costing, and names those it clears before you import. Another **Currency** converts nothing: every figure
stays as you typed it.

In another currency than francs, a line under the totals says what one unit is worth in francs today. The rate is
fixed when the quotation is approved: it prints under the total, and the invoice, which is in francs, uses it.

Each line starts with its own VAT, as the Financial Dictionary sets it for that charge. On the quotation the
VAT is an amount on every line, and the rate stands once, beside the total. A disbursement shows 0: it is
billed at what you pay, the supplier's VAT included. A family that holds both your fees and amounts you pay
for the client is still one line. The total then shows your services, their VAT and what you pay on the
client's behalf, each on its own row. The invoice prints the same way.

To sell a service without VAT, untick its **VAT**, then write the **Reason for No VAT** under the line, in at
least 10 characters. When several lines of a family have the same reason, it is written once, under the
family. Whoever approves the quotation reads it. It is not printed for the client. No reason is asked when
the charge itself is sold at 0 %, or when your company charges no VAT.

Under the worksheet, **Notes From the Costing** shows what Operations wrote on the costing. It is marked
**Internal** and never printed; press **Copy** to use its words.

**Notes** and **Terms** print on the quotation as you type them. Start a line with a dash for a bullet, or with 1. for a numbered list; indent it by two spaces to nest it. **Terms** starts
with your standard terms in the quotation's language. **Payment Days** starts with the client's own terms.

**EN** and **FR**, at the top, set the language the quotation prints in. The language is fixed while the
quotation waits for approval and once it is sent: the ⓘ beside the switch says why. The switch is not
there when your company's quotations are in one language only ([Document Templates](#set-templates)).

### Send for Approval {#sales-quotations-approve needs="MOD-27 edit"}

Every quotation is approved before it goes to the client, by the **Quotation** chain in
[Approvals](/control/approvals). In a new company, the CEO approves it. An administrator can choose somebody else
in [Approval Chains](#ctl-chains).

1. Press **Send for Approval**, then confirm. The quotation shows **Awaiting Approval** and is locked. A
   line says whose answer it waits for. If it is priced at or below its cost, write why first: the approver reads your reason on the quotation
   and in the email. Changing the lines clears the reason. A service without VAT says why first too: the line
   that does not is shown to you.
2. To change it while it waits, press **Withdraw**. It unlocks; send it for approval again when ready.
3. When it is approved, it shows **Approved**, gets its number, and **Send** appears. If it is not
   approved, it shows **Not Approved** with the approver's reason, and you can change it and send it again.

The approver presses **Approve** or **Reject** on the quotation itself, or answers from **Approvals**. When
your company signs its papers in Praxis, the approver's signature goes on the quotation with the approval.
If it is still missing, **Sign** stands in the place of **Send**.

A change saved after approval takes the approval and the signature away: Praxis tells you before you save,
and the quotation is sent for approval again. It keeps its number.

### Send the Quotation {#sales-quotations-send needs="MOD-27 edit"}

> **Important:** A quotation the client has received cannot be taken back. Before you press **Send**, open the
> **Preview** tab and check the company's name, the goods and the route, each price, the total, the VAT and the last
> valid day. It is exactly what the client receives.

1. Press **Send**.
2. Choose **From** when you may send from several mailboxes. To answer in a conversation you already have
   with the client, tick **Attach to an Existing Conversation** and choose it.
3. Check **To**, **Cc** and the **Message**. The subject names the quotation, in the style your company
   picked.
4. Under **Who May Sign**, read who can accept it. When nobody is listed, name the person the client says
   can sign: without one, the quotation does not leave.
5. Press **Send Quotation**. The client gets an email with your message, what the quotation is for, its
   total and how long it holds, the PDF, and a button to read and answer it.

Leave **Follow Up in Three Working Days** ticked for a reminder in your tasks. In TEST, nothing is emailed
and no client link is made.

Once it is sent, **Send Again** sends the same quotation again. The three dots, **Quotation actions**, have
**Copy Link**, **Views** (when the client opened it) and, last, **Revoke Link**, which closes the link at
once. Copying the link makes a new one: after you confirm with **Make New Link**, the link already sent stops
working.

To change a quotation the client has, press the open padlock, **Revise**. A copy opens as the next version,
to be approved again. The client keeps the first one until you send the new one.

### What the Client Sees {#sales-quotations-client}

The client's email has a button, **View and Answer**. It opens a web page with the quotation, its total and its last
valid day. They need no account. They see no cost and no margin.

- To accept, they press **Accept**. Praxis emails a code to the person who may sign; they enter it and sign. They can
  then tell you when the goods are ready and who to call.
- To refuse, they press **Decline** and choose a reason.

Either way, you get an alert, and the quotation reads **Accepted** or **Declined**. After its last valid day, the page
says that the quotation is no longer valid: press **Revise** to make a new one.

### Record the Client's Answer {#sales-quotations-answer needs="MOD-27 approve"}

Most clients answer on the link. When one answers another way, write it down for them, with its proof.

1. Open the quotation, then the three dots, and press **Record Acceptance**.
2. Choose how the client accepted:

   | Choice | What it asks |
   |---|---|
   | **By Email** | The email where they accepted. Shown when you can open Mail |
   | **Signed Copy** | The scan of the quotation they signed |
   | **Purchase Order** | The number of their purchase order, and its copy |

3. Press **Record Acceptance**. The proof is kept on the quotation and in the documents of the operations
   file it opens. This cannot be undone.

When the client refuses, press **Record Decline** instead and choose the reason.

### Read Why Clients Decline {#sales-quotations-declined needs="MOD-27 view"}

1. Open [Sales & CRM · Quotations](/sales/quotations) and press **Declined**. **Why Clients Decline** opens
   above the list: each reason, how many quotations it cost you and, if your role sees money, what they were
   worth.
2. Choose how far back to look: 3, 6, 12 or 24 months.
3. Press a reason to list only its quotations. **Show All Declined** brings the others back.

The reasons are the same whether the client answers on the link or you record it for them: the price, another
provider, the dates, a shipment postponed or cancelled, something missing or wrong, or another reason.

### Ask the Client to Pay {#sales-quotations-pro-forma needs="MOD-27 edit"}

1. Open an accepted quotation and press **Pro Forma**.
2. Under **The Client Pays Now**, say what to ask for now: a percentage of the total, an amount, all the
   disbursements or the full total. **To Be Discussed** asks for no amount yet.
3. Press **Save and Open the Pro Forma**. Check the page, then send it from there.

The pro forma goes to the client: check the amount to pay now before you press **Send**. It is not an invoice, and it
changes nothing in the accounts. To ask for a real deposit invoice, press **Ask for a Deposit** behind the three
dots, when your role may. **Create Invoice Draft**, in the same place, starts the invoice for Finance.

### Standard Terms {#sales-quotations-terms needs="MOD-27 approve"}

1. Open [Sales & CRM · Quotations](/sales/quotations) and press **Quotation Settings**.
2. Type the terms in English and in French, then save. Every new quotation starts with the terms in its
   language. A quotation already made keeps its own.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Send this quotation for approval first. It can be sent to the client once it is approved. | It has not been approved. | Press **Send for Approval**. |
| This quotation is still waiting for approval. It can be sent once it is approved. | The approver has not decided yet. | Wait, or ask them in **Approvals**. |
| This quotation is waiting for approval. Withdraw it from approval to change it. | It is locked while it waits. | Press **Withdraw**, change it, then send it again. |
| Add at least one line before sending this quotation for approval | The worksheet is empty. | Add a line or import a costing. |
| Choose the client or the prospect this quotation is for | Nobody is named on it. | Pick the company under **Details**. |
| At least 10 characters. | A service has no VAT, and the reason under it is missing or too short. | Write why, or tick its **VAT**. |
| This quotation passed its last valid day before it was sent. Change Valid Until, then send it for approval again. | It was approved, then waited too long. | Change **Valid Until**, then press **Send for Approval**. |
| We have not signed this quotation yet. Sign it first, then send it to the client. | Your company signs its papers, and this one has no signature. | Press **Sign**, or ask the approver to. |
| No unit price times 3 comes to this total, so it prints as 1. Type a unit price to change the total. | The price you typed for the family does not divide by its quantity. | Nothing if 1 is right, or type a **Unit Price**. |
| There is no USD rate on file. Add it in Master Data › Currencies before you send this quotation. | The invoice is made in francs, so the rate is needed before the quotation goes for approval. | Add the rate in [Currencies](/master/currencies). |
| These services have different VAT. Type a price on each. | One price cannot carry two rates of VAT. | Open the family and type a **Unit Price** on each service. |
| This price does not cover what we pay for the client in this family. | The price typed for the family is too low. | Type a price above what you pay for the client. |
| Everything here is paid for the client, so it is billed at what it costs. | The family has no service to put a price on. | To change what is billed, change the cost of its lines. |
| Not billed to clients: Facility Payment. Remove it, then save again. | It is one of your own costs, a deposit, or a line whose **Billable** is off in the [Financial Dictionary](/master/financial-dictionary). | Remove the line. The costing still counts it. |
| Set back to cost. | This draft was started before disbursements were billed at cost, and one was priced otherwise. | Check it, then press **Save Worksheet**. |

## Margins {#sales-margins screen=/sales/margins}

What your quotations earn, added up. It shows totals only: to see one quotation's margin, open it and press
**Margin**. Use it to find which service, client or month to price higher.

![The Margins tab](shot:sales-margins)

| What you see | What it means |
|---|---|
| 3, 6, 12 or 24 months | How far back to look. A quotation counts in the month it was sent, or started when it is still a draft. |
| **All**, **Draft**, **Sent** and the other statuses | Only the quotations in that status. |
| **Currency** | Appears when you quoted in more than one. Two currencies are never added together. |
| **Price**, **Cost**, **Margin** and **Margin %** | Before your VAT, over every line. The cost counts what the client is not billed. The percentage is the margin on the price. |
| **By Status**, **By Month**, **By Service** and **By Client** | The same totals, split. Services and clients start with the lowest margin. |

Each offer counts once, at the version last sent. A quotation with a line that has no cost reads too high, so the
page says how many there are.

This tab, and the margin on the quotations list, are shown only to roles that see margins. An administrator
chooses them on the role, under **Hidden Fields**, in [Control · Roles](/control/roles).

## Costing Requests {#sales-costing-requests screen=/costing/requests}

Operations' side: the requests Sales asked to price, before any operations file exists. It sits under
**Costing**.

| What you see | What it means |
|---|---|
| **New** | Asked for, and nobody has it yet. |
| **Due Today** and **Overdue** | Asked for by today, or late. |
| **Priced This Week** | Sent back to Sales this week. |
| **To Price**, **Mine**, **Priced**, **All** | The views: what is waiting, yours, done, or everything. |
| **Requested**, **Being Priced**, **Sent Back**, **Priced**, **Withdrawn** | Where each one stands. **Sent Back** means an approver wants its costing corrected. **Withdrawn** means Sales took it back, or the request was won or lost first. |

### Read a Request {#sales-costing-read needs="MOD-46 view"}

1. Open [Costing · Costing Requests](/costing/requests) and press a row. The request opens while nobody has
   started to price it. After that, the row opens its costing, and **Open the Costing Request** behind the
   costing's three dots shows the request.
2. Read the service, the date it is due, who asked and who else was told, then the note from Sales.
3. Below, read the shipment: the details Sales chose in the form, then anything only the client's request
   says, such as its containers.
4. Under **Documents**, press a paper to open it. These are the papers on the client's request; you do not
   need Leads to read them.

### Price a Request {#sales-costing-price needs="MOD-46 create"}

1. Open [Costing · Costing Requests](/costing/requests).
2. Press **Start Pricing** on a row nobody has started. A costing opens in the Costing editor, with the
   company's request above it. If nobody held it, it is now yours, and its deadline is on your **Today**. **Shipment** says
   what Sales asked you to price: the route, the goods, the containers, their note and the papers.
3. Add the lines, or press **Suggest Charges** to load the service's usual charges. They are ticked to
   match what the request covers, from its Incoterm and direction: a charge outside it comes unticked,
   with a note saying why. Containers on the request fill the per-container quantities.
4. Type the price of every charge, or 0 for one that costs nothing. A costing with a price missing is not
   submitted: the sheet names the charge.
5. Press **Save**, then **Submit for Approval**. The costing goes to its approval chain; the sheet says whom
   it waits on, and they press **Approve** or **Reject** on it. It gets its number when it is approved.

### Correct a Costing Sent Back {#sales-costing-correct needs="MOD-46 edit"}

An approver who does not agree sends the costing back with a reason. It is a draft again, and whoever
submitted it is told.

1. Open the costing. [Costing · Costing](/costing/costing) lists those to correct under **Sent Back**.
2. Read the reason at the top of the sheet: who sent it back, when, and what to change.
3. Correct the lines, then press **Submit for Approval** again.

The reason leaves the top of the sheet once you submit. The **Trail** at the bottom keeps every return
and its reason, even after the costing is approved. In an approval chain, whoever submits a costing does
not approve it too, except the CEO, who is asked to confirm.

### When the Price Goes to Sales {#sales-costing-send}

There is nothing to press. As soon as the costing is approved, the price goes to Sales by itself. The
salesperson, the request's owner, whoever had it to price and anyone they told get a notification and a
message. The request says **Priced**, and the **Trail** at the bottom of the costing says when it was
**Sent to Sales**.

An approved costing is locked. To change it, press the open padlock, **Request Unlock**, and say why. Once it
is changed and approved again, Sales are told to check the quotation made from it.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No price yet for Haulage. Type it, or 0 if it costs nothing, then submit again. | That charge has no price. | Type its price, then submit the costing again. |
| Price at least one line on the costing before sending it to Sales. | The costing is empty. | Add the lines first. |
| This costing request is already settled. | It was priced or withdrawn. | Nothing: it is done. |
| Sales withdrew this request on 26 Dec 2026. There is nothing left to price. | Sales no longer need this price. | Leave the costing as it is. If they ask again, you go on from it. |
| Costing CST-2026-0051 replaced this one. Open that one to go on. | This costing was refused, and another was made for the same shipment since. | Open the one it names. |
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
  - click: text "Choco Mungo SA"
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
  - click: text "Choco Mungo SA"
  - click: button "Company Actions"
  - click: menuitem "Request Documents"
  - wait: dialog
crop: modal
marks:
  1: button "Write Email" | Opens the email with the list in it
```

```shot sales-quotation-worksheet
open: /sales/quotations
as: arlette
device: desktop
do:
  - click: text "SBX-QUO-0002"
  - wait: button "Save Worksheet"
sources: client/src/features/commercial/accept-dialog.tsx, client/src/features/commercial/pro-forma-dialog.tsx, client/src/features/commercial/quotation-actions.tsx, client/src/features/commercial/quotation-dialogs.tsx, client/src/features/commercial/quotation-editor.tsx, client/src/features/commercial/quotation-families.tsx, client/src/features/commercial/quotation-lines.tsx, client/src/features/commercial/quotation-model.ts, client/src/features/commercial/quotation-rate.tsx, client/src/features/commercial/quotation-worksheet-model.ts, client/src/features/commercial/quotation-worksheet.tsx, client/src/features/comms/drawer/drawer-store.ts, client/src/features/comms/inbox/composer/addresses.ts, client/src/features/comms/inbox/composer/recipient-field.tsx, client/src/features/comms/inbox/use-mail-ai.ts, client/src/features/comms/inbox/work/assist.tsx, client/src/features/finance/before-posting.tsx, client/src/features/finance/deposit-covers.tsx, client/src/features/finance/deposit-invoice-dialog.tsx, client/src/features/finance/deposit-views.ts, client/src/features/finance/file-not-ready-data.ts, client/src/features/finance/file-not-ready.tsx, client/src/features/finance/shared.ts, client/src/features/finance/use-deposit-share.ts, client/src/features/governance/use-decide-approval.tsx, client/src/features/help/help-bus.ts, client/src/features/notes/note-icons.tsx, client/src/features/notes/note-sessions.ts, client/src/features/notes/notes-store.ts, client/src/features/notes/on-screen.ts, client/src/features/operations/delivery-note-model.ts, client/src/features/operations/paper-signatures.tsx, client/src/features/operations/paper-words.ts, client/src/features/operations/signed-copy-field.tsx, client/src/features/operations/use-signed-copy.ts, client/src/features/sales/old-links.tsx, client/src/features/support/raise-ticket-bus.ts, client/src/features/vault/returned-copy.tsx, client/src/features/vault/send-hint.ts, client/src/features/vault/shared.ts, client/src/features/vault/sign-document.tsx, client/src/features/vault/signature-cards.tsx, client/src/features/vault/signature-vocab.ts
marks:
  1: combobox "Print All Families As" | How every family prints
  2: button "Send for Approval" | Sends it to the Quotation chain
  3: tab "Margin" | The margin by family, as you type
```

```shot sales-margins
open: /sales/margins
as: patrick
do:
  - wait: heading "By Service"
sources: client/src/features/commercial/margins.tsx, client/src/features/commercial/margin-totals.tsx, client/src/components/margin-figures.tsx
marks:
  1: radio "12 Months" | How far back to look
  2: radio "Accepted" | Only the quotations in one status
```

```shot sales-lead-costing
open: /sales/leads
as: arlette
do:
  - click: text "Choco Mungo SA"
  - click: button "Request Costing"
  - wait: dialog
crop: modal
marks:
  1: text "Also Tell" | Told when the costing is ready
  2: text "File Details" | What Operations need for this service
  3: button "Send to Operations" | Sends it to the queue
```
