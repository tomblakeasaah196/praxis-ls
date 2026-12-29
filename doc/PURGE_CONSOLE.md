# Purge console

The platform console's **Purge** page (Organisations, Purge) permanently removes
an organisation's LIVE records, or a person, on the organisation CEO's written
approval. It replaces the tenant app's God Mode (CFG-04, Q3). TEST never needs
it: TEST is wiped whole from the organisation's page.

Tracker rows PRG-01 to PRG-10. Decisions: `doc/CONFIGURE_REVIEW_ENGINEERING_GUIDE.md`
§3.5 and the owner's answers of 10/12/2026 and 26/12/2026.

## Who

- `purge.read` sees the page, the requests and the log. `purge.run` asks for and
  runs a purge. Both are granted to **Root Admin** only (migration
  `platform/0142`). A Root Admin bypasses capabilities anyway.
- The organisation's **CEO** (role `CEO`, status ACTIVE, oldest first) approves.
  They need no console account.

## The five steps

1. **Find it.** New Purge: organisation, group and record type (see Every
   numbered paper and Records without a number below), search by number, name or
   date range. Records of any
   kind are **added** to one request; a person is chosen alone.
2. **See what happens.** The server builds the plan and runs it once inside a
   transaction it rolls back (the dry run), so "this would succeed" is the
   database's answer, not the screen's.
   - A **record** shows its children and related records with ticks. An operation
     file's costings, quotations, invoices, transit orders, delivery notes,
     purchase orders (with their goods received notes and supplier invoices) and
     payment requests are ticked; untick one and it stays, its link cleared. A
     costing's quotations are ticked; invoices on the same operation file are offered, and
     pre-ticked only when the file holds nothing but this costing. The file
     itself stays unless it is the record chosen. Rows the records own go with
     them; a row elsewhere that only points at them keeps its place and loses
     the link (listed as Kept, Link Cleared).
   - A **person** shows six categories. Pick a colleague for any of them; a
     category left on Nobody gets the default below.
3. **Ask.** A reason of at least one sentence. Sending it emails the CEO a
   Praxis-branded request with an **Review and Approve** link, single use, valid
   72 hours. If the link cannot be used, **Attach Signed Request** stores the
   CEO's signed letter or saved email (its SHA-256 is kept) and counts as the
   approval.
4. **Code.** Once approved, **Run Purge** emails the admin a 6-digit code, valid
   10 minutes, 5 tries, at most 5 codes in 15 minutes.
5. **Run.** Password and code. The plan is built again inside the purge's own
   transaction and must hash to what the CEO approved; if anything changed
   (a new quotation, a payment), it refuses with `PURGE_PLAN_CHANGED`: cancel and
   ask again. Housekeeping rows the app writes by itself (a bell, a reminder, an
   AI card; `PASSING` in `links.js`) are removed but are not part of the hash,
   so they never send a request back. When somebody outside already has one of
   the documents, or an approved bank reconciliation or cash count had counted
   the money, the admin must also tick that they still want them deleted.

## What always stops a purge

- Money received: a payment, a payment allocation, a payment proof, an
  applied customer advance, or a deposit paid on a deposit invoice.
- Money that left on a payment request, a supplier invoice or a purchase order
  (a payment row, an amount paid, a paid status), or an entry of theirs that
  touches a cash or bank account (`money.js`). The preview names the paper. Money
  that only went round is not money that left: see Money that went round below.
- An entry matched to a line of a bank statement, until the match is undone in
  the app.
- A transit order lodged with customs.
- A goods received note whose goods moved in the warehouse: stock movements are
  kept for good. Before that, its warehouse entry goes with it.
- A delivery note while the issued invoice of its operation file stays, and a
  purchase order while a goods received note or supplier invoice made on it stays.
  The same for a purchase request and its order, a quote request and the
  quotation made for it, and an account opening application and the client it
  opened.
- An approved bank reconciliation or cash count.
- A contract, once a payroll of a month it covers was run for its person.
- A salary advance that was paid, or that a payslip already takes back.
- A journal entry in a period that is not OPEN. Reopen the period, or post a
  reversal instead.
- A leave request already approved, or an attendance day, once a payroll of its
  month was run with that person in it; an appraisal cycle once a reward it gave
  is on a payslip.
- An attendance day while a sanction rests on the question it raised.
- A vehicle, a dispatch, a work order, an asset or an office expense, as soon as
  a cost of it (its fuel and its depreciation included) is in the accounts.
- A Library document filed under a record, or one something still uses.
- A chat group a certificate was made of, and any conversation between two people.
- Removing the only active CEO.
- An append-only table holding a row that would have to go.

## Accounting and numbers (PRG-02)

- Journal entries posted by the documents go with them, only while their period
  is open. The journal's delete guard opens only for the tenant database's
  owner with `praxis.purge = on` set in the transaction (migration
  `tenant/15110`); the application's own role cannot open it.
- A supplier invoice's and a goods received note's entries go with them the same
  way (`accounts.js`).
- A record's number is **freed** only when it is the last one issued in its
  series; the counter steps back and the next one reuses it. Any other number
  is a **gap**, recorded in the log with the reason.

### Every number, and its own counter (PRG-08)

`numbers.js` holds one map, `NUMBERED`: where each kind of record keeps its
number and which series gave it. It covers the papers that go with another
record as well as the one asked for, so a client's code, and the transit orders
and delivery notes of a purged file, hand their numbers back too.

The counter is **found, never guessed**. Every counter of the series (each
company's, each year's, and `party_document_sequence` for a client's or
supplier's document) is printed as its last number would read today, through
`numbering.schemeFor` and `formatNumber`, and the one that reads like the
paper's number is its counter. So the paper's own year, a company's own prefix,
and a client with no company all work without a rule of their own. Two cases are
kept as a gap: two counters that could both have given the number, and a number
another record also carries. Papers that share a counter (payment request and
cash advance; bank reconciliation and cash count) need nothing special: the
counter's last number is the highest of either.

A request of several records counts them together: the last two, ticked
separately, are both freed. A client account application has no counter (the next
one is the highest plus one), so its number is free as soon as it is the highest.

## What a paper leaves behind (PRG-08)

Many rows name a record without a foreign key, by a text such as
`transit_order:<id>` or a bare uuid. They are found from the schema
(`catalogue.js`, `undeclared`), so a new table is covered without a list to
keep, and follow the walk's own rule (`links.js`): a column that cannot be empty
takes its row with the record; one that can is cleared; a list loses the id.
`GOES` names the few that may be empty and still go (a bell, a reminder, a task,
an unsent email, a secure link, a request to pay that very paper).

For every kind of purge that takes: approvals and their one-time links,
signatures by us and by the client, signature requests, signing codes, signing
sessions, copies printed for signing and scanned back, certificates, bells,
reminders, tasks, calendar events, unsent emails and their place in the queue,
secure links, and what Praxis AI remembers.

- **A signature on another paper keeps its proof.** One signing session can sign
  several papers. Its code and session stay while any signature that stays rests
  on them; they only stop naming the purged paper (`traces.js`).
- **Files** (`files.js`). A file goes when it is filed under a purged record. One
  a purged record only points at goes too, unless it is filed under a record
  that stays or something that stays points at it.
- **Every earlier version of a PDF.** Printing a paper again replaces the path
  on its Library row; the old path is then only in the audit trail. The purge
  reads it there, and the old file goes to the 30 day quarantine like the rest.
- **The emails, one choice each time.** For a paper or an operation file,
  **Keep the Emails, Unlink Them** is preselected (owner's answer of
  26/12/2026). The conversations stay with the files people sent; our own PDF
  goes with its paper, and the email keeps the attachment's name. **Delete Their
  Emails Too** takes the conversations bound to anything that goes, and never
  one that merely carries the paper as an attachment. The CEO's email, the
  approval page and the receipt say which.
- **Already sent, received or signed.** Allowed, with a second warning: who
  signed or received it and when, and, when its number is freed, that the old
  copy and the next paper will carry the same one (`signals.js`).
- **The sealed record** keeps every removed row, never a password, a code, a
  token or a key (`scrub` in `execute.js`).

After a purge, the record's id is found only in the tables that refuse deletion
(audit trail, event log, purge log, chat history, stock movements) and nowhere
else; `tests/integration/purge-papers.test.js`, `purge-numbered.test.js` and
`purge-everyday.test.js` search every table for it.

## Every numbered paper (PRG-09)

A purge can start from any record that has a number, in the groups of the
console's **Record Group** list (`GROUPS` in `types.js`;
`tests/unit/purge-kinds.test.js` compares them with the console's own list). The
kinds without a number have five more: see the next section.

| Group | Kinds |
| --- | --- |
| Sales | Quote Request, Costing, Quotation, Deposit Invoice, Invoice, Website Enquiry |
| Operations | Operation File, Transit Order, Delivery Note, Extra Charge Simulation |
| Buying | Purchase Request, Purchase Order, Goods Received Note, Supplier Invoice |
| Money | Payment Request, Cash Advance, Treasury Transfer, Bank Reconciliation, Cash Count |
| People | Person, HR Contract, Salary Advance Request |
| Clients and Suppliers | Client, Supplier, Lead, Account Opening Application, Client Document, Supplier Document, Company Document |

`papers.js` says how each is found and what goes with it. What it leaves behind,
its files, its emails and its number follow the rules above, with nothing
written per kind. A website enquiry carries a random reference, so it has no
number to hand back.

**What is ticked with it, and can be unticked:**

- quote request: the costings and quotations made for it. The operation file it
  opened is offered, unticked;
- purchase request: its orders, and theirs their goods received notes and
  supplier invoices;
- contract: its amendments;
- treasury transfer: the payment requests for its bank fee and for what was
  missing on arrival;
- cash advance: the payment request it was handed out on, and the other way
  round;
- salary advance request: the payment request its approval made. The advance
  itself goes with it.

**Several kinds, one approval.** The list holds any of them together. One paper
alone is shown in full; several are shown one section each, planned in the order
of `TYPES` so that what holds the others comes first. A rule that wants two
papers gone together (a quotation and its quote request) reads the whole list,
whatever the order they were added in.

### Money that went round

- A **treasury transfer** moves money between two of our own accounts, so it and
  its entries can go while their period is open. Its bank fee did leave: once
  paid, that payment request refuses, and unticked it stays and the transfer goes.
- A **cash advance** returned in full **as cash** goes with the payment request it
  was handed out on, both or neither. A receipt or a write-off is not cash back:
  the preview asks for the return to be recorded first.
- **An approved bank reconciliation or cash count stays.** When money it counted
  goes, the preview, the CEO's email and the approval page say so under
  **Already Counted**, and the admin confirms once more. Money that went out and
  came back before the count changes nothing in it, and nothing is said.

### What a purge does not undo

A purge removes papers; it does not run the app backwards. What a paper changed
on a record that stays is left as it is: the terms an amendment changed on its
contract, the earlier contract a renewal ended, a purchase request still marked
Ordered after its order went, a bank statement line left without its suggested
match. Correct those on screen.

A contract is refused from its payroll months alone, because the payroll does not
record which contract it was run on: any month between its first and last day
counts. Drafts and letters (an offer, a certificate, a notice) pay nobody and are
never refused for it.

## Records without a number (PRG-10)

What testing leaves behind that never had a number (owner's answers 6 to 8 of
26/12/2026). The preview calls each by the name people know it by:

| Group | Kinds |
| --- | --- |
| Operations | Extra Charge Simulation |
| Recruitment | Vacancy, Applicant, Talent Pool Entry |
| Time and Training | Leave Request, Attendance Day, Appraisal Cycle, Training, Onboarding Checklist |
| Meetings and Tasks | Meeting, Task, Calendar Event |
| Fleet, Assets and Office | Vehicle, Driving Licence, Dispatch, Work Order, Asset, Office Expense |
| Library and Chat | Library Document, Chat Group |

`everyday.js` holds them in the shape of `papers.js`, and `everyday-rules.js`
what refuses them (listed under What always stops a purge) and what the preview
adds under **Good to Know**: a sentence that asks nothing, unlike the warnings,
and is repeated in the CEO's email and on the approval page.

**What goes with each, and what is only offered:**

- an operation file takes its extra charge simulations and dispatches, ticked;
  its chat group is offered, unticked;
- a vacancy takes its applicants, ticked; a contract written for it is offered.
  An applicant takes the CV, interviews (with their calendar events), notes,
  answers and papers, and their talent pool entry, ticked. **One CV can serve
  several applications**: it stays while any of them stays, filed under that
  person from then on. Someone who was hired keeps their employee record: Good
  to Know says so;
- a meeting and a training take their calendar event. A calendar event only
  offers the meeting or training it was made for;
- a task or event that repeats takes its other dates, ticked. A **personal task**
  is shown by whose it is, never by what it says;
- a leave request takes what it took from the balance and the attendance days it
  was counted on, not one HR corrected by hand. HR can settle those days again
  with **Run a Day Again**;
- an attendance day takes that day's clock-in and the questions the clock raised.
  The purge never settles a day again itself: that would send questions to real
  staff;
- a vehicle takes its fuel, incidents, claims, insurance and permits, and its
  dispatches and work orders, ticked. Its line in the asset register is offered.
  An asset and an office expense take the payment request made for them, ticked.

**A loose Library document** is one filed against nothing: no record, operation
file, client or supplier, and not a picture or upload another screen owns. Any
other file goes with its record.

**A chat group** goes with its messages, photos, recordings and documents, and
disappears from the app. Its **sealed copy** (`comms_history`) stays, like the
audit trail. A photo that was forwarded to another conversation is lost there
too, and the preview counts them. Files kept outside the Library (chat photos,
call recordings, a group's picture) go to the 30 day quarantine like the rest
(`STORED` in `files.js`).

## Removing a person (PRG-03)

| Category | Handed over | Left on Nobody |
| --- | --- | --- |
| Open operation files they own | the colleague owns them | no owner |
| Open tasks, onboarding items | the colleague's | tasks deleted, items unassigned |
| Clients, suppliers, leads, quote requests | the colleague manages them | no account manager |
| Pending approvals | the colleague decides | unassigned; the chain's role decides |
| Personal mailboxes, shared mailbox access, assigned conversations | the colleague gets the same access (a personal mailbox: Manager) | mailboxes archived, shared access ended, conversations unassigned |
| Their uploads filed against nothing | the colleague's | deleted, file kept 30 days |

Whatever is chosen: their access to every mailbox is revoked, the sign-in is
closed (SUSPENDED, sessions killed, reset links and quick PIN voided, push
devices removed, copied to TEST), and the employee record is marked TERMINATED
with today's date. Closed files, done tasks and decided approvals keep their
name.

### A person who never signed in (PRG-06)

An employee HR recorded who never got a login has no `app_user` row. Search
(`person.search`) finds every sign-in account and every such employee by name,
email or staff number, once each (a login and its employee are one result), and
marks the ones with no sign-in. The preview walks the employee record through
the engine's own foreign-key catalogue (the hidden `employee` type in
`types.js`) and says plainly which of two things will happen:

- **No history** (no payroll line, advance, punch, leave request, signed paper,
  posted accounting, dispatch or discipline): the employee record is deleted
  with the rows that belong to it. A link from a record that stays (someone's
  `reports_to`, the head of a unit, an organisation chart position) is cleared
  and recorded in the log. TEST's copy of the employee is removed too. Rows the
  system made are not history and go with the record: the nightly reconciler's
  absences with no punch, leave accruals and import opening balances. A day with
  a punch, a waiver, a correction or a deduction, and a ledger line tied to a
  leave request, are history.
  Search does not filter on status, so a person already set TERMINATED (by an
  earlier purge or by HR) is found and can be deleted: the termination itself
  is not history. The matricule (`employee.staff_no`, drawn from
  `employee_number_sequence`) is freed with the record. If it was the last one
  issued the sequence is wound back, so the next hire gets it; any other is a
  gap, free in the unique index and not handed out by the sequence, which can be
  set by hand (an import carries a matricule). The preview says which applies.
- **History**: the record is set TERMINATED and keeps its name, as for a person
  with a login.

Which one is decided at the preview and again when the purge runs, and the
plan's hash covers it. The approval flow, the log (kind `person`) and the
receipts are the same.

## Test clients, suppliers and leads (PRG-07)

Client, Supplier and Lead are kinds in **New Purge**, for test data entered
before an organisation went live. Owner's decisions of 10/12/2026:

- **Several at once, one approval.** Search any of the three types and
  **Add** records; the list survives a switch between them (not a change of
  organisation). The whole list is ONE request: one CEO approval, one password
  and code, one transaction. Each record keeps its own section in the preview,
  its own dry run and its own `purge_log` line (`item` 0, 1, 2 ...; migrations
  `tenant/15170` and `platform/0143`). `root_type` of such a request is `batch`
  and its label reads "3 clients, 1 supplier and 7 leads".
- **Everything connected goes.** Contacts, addresses, bank accounts and
  owners (cascades); aliases, verified domains, change requests and compliance
  document requests (`party_kind`/`party_id`, no foreign key); portal access and
  the portal sign-ins only this client's access opened; Library documents
  (`document_vault.client_id` / `supplier_id` / `entity_ref`) with their stored
  files; the client's operation files, quotations, invoices and leads with what
  hangs off each (costings, quotations of a lead, lead activity, meetings, quote
  requests, contact enquiries, account opening applications); notifications,
  reminders, flags, waivers, tasks and calendar events filed against any of them
  (`PARTY_OWNED` and `LOOSE` in `plan.js`, `links.js`). Rows that only name the party (an inventory item it
  owns, an expense rate) are kept and their link is cleared, and the preview
  says so under **Kept, Link Cleared**.
- **Both a client and a supplier.** Search shows **Also a Supplier** / **Also a
  Client**, and each side's preview section has **Add Its Supplier Side Too**
  (or Client): one click adds the other side as a record of its own, with its
  own log line, and the email choice covers its emails too. Ticking both from
  the search does the same. With both in the request, the link between them is
  cleared before the deletes and is not shown as kept.
- **Rows keyed by several columns.** A portal chat read marker is keyed by
  client, user and thread; a person told about a client's updates by client and
  user. The engine reads every column of a primary key from pg_catalog
  (`catalogue.js`), so such a row is planned, deleted and snapshotted one by one
  like any other. Only a table with no primary key at all still refuses, in
  plain words.
- **Plain words.** Every table a person reads in a preview, a refusal, the
  approval email or the receipt has one label in `labels.js` ("portal chat read
  markers", "suggested email links"); the plan carries them to the console as
  `labels`. A refusal from the database names the record and what still points
  at it; the raw answer stays in the error's details.
- **Overlap.** Records are planned clients first, then suppliers, then leads,
  then the papers, each from what the earlier ones do not already remove. A lead added with its
  client is removed once, with the client, and its own log line says so.
- **Emails, one choice per request.** **Delete Their Emails Too** (default when
  the list holds only clients, suppliers and leads; with any other record in it
  the emails are kept unless asked):
  the email threads bound to any record of the tree (`email_thread.entity_ref`
  or `converted_entity_ref`), or whose attachments the Library filed under the
  party, go with their messages, attachments and files, and so does Praxis's own
  record of what it sent about them. **Keep the Emails, Unlink Them**: they stay
  in the mailbox, and their link to what goes is cleared, as is the Library
  filing of the files people sent. The preview counts the conversations, emails
  and attachments; the CEO's approval email states the choice.
- **Sealed messages.** Every message is sealed in `email_archive` on ingest and
  on send. Its row is never deleted: a purge DETACHES it (`email_message_id`
  set to NULL, `detached_at` and `detached_by_purge` stamped), keeping its
  hashes, so `GET /mail/triage/archive/verify` still verifies the chain and
  counts the row as detached rather than missing. A trigger refuses any other
  change, and refuses a detach outside a purge (`purge_door_open`).
- **Only test data.** A record is refused, in plain words naming it, when
  anything in its tree is posted in the accounts (a journal entry, an
  `entry_id`, a journal line pointing at it), has a payment (a payment table,
  `amount_paid`), or is an invoice that was issued to the client. The preview
  names the refused record, and the request cannot be sent until it is
  removed from the list; the rest can go.

## What is kept

- **The log, forever.** The tenant's `purge_log` is written in the purge's own
  commit and cannot be updated or deleted (trigger). It is copied to
  `platform.purge_log`, append-only too, so restoring a tenant backup does not
  remove the record. Each row holds who asked, who approved and how, who ran it,
  the reason, the counts, the numbers, and a snapshot of every removed or
  changed row (credentials excluded), sealed with its SHA-256. **Download
  Snapshot** on the request page saves it as JSON.
- **The files, 30 days.** Removed files move to `purge-quarantine/<org>/<purge>/`
  and can be downloaded from the request page until then. The `purge-sweep` job
  (every six hours) destroys them after 30 days, expires unanswered links, and
  copies any log row the platform database missed.
- There is **no one-click restore**. A restore is a deliberate manual job from
  the snapshot.

## Emails

All three are Praxis-branded (`src/services/platform/purge/purge-mail.js`):
the approval request to the CEO, the code to the admin, and the receipt to the
CEO with a copy to every active Root Admin.

## Code map

| Piece | Where |
| --- | --- |
| Plan for a record | `src/services/platform/purge/plan.js`, `types.js`, `papers.js`, `catalogue.js` |
| Plan and run for a person | `src/services/platform/purge/person.js` |
| Links no foreign key declares, and the rows behind them | `src/services/platform/purge/links.js`, `traces.js` |
| Numbers and their counters | `src/services/platform/purge/numbers.js` |
| Accounting entries | `src/services/platform/purge/accounts.js` |
| Files and their earlier versions | `src/services/platform/purge/files.js` |
| Emails | `src/services/platform/purge/mail-plan.js` |
| What refuses, what warns | `src/services/platform/purge/rules.js`, `everyday-rules.js`, `money.js`, `signals.js` |
| Run for a record | `src/services/platform/purge/execute.js` |
| Several records in one request (PRG-07) | `src/services/platform/purge/batch.js` |
| What each table is called | `src/services/platform/purge/labels.js` |
| Flow, approval, code, quarantine, sweep | `src/services/platform/purge/purge.service.js` |
| API | `src/modules/platform/purge/` (`/api/platform/purge/*`, public `/api/platform/purge-approval/:token`) |
| Screens | `platform-console/src/features/purge/` |
| Tests | `tests/integration/purge-engine.test.js`, `tests/integration/purge-console.test.js`, `tests/integration/purge-parties.test.js`, `tests/integration/purge-papers.test.js`, `tests/integration/purge-numbered.test.js`, `tests/integration/purge-everyday.test.js`, `tests/unit/purge-console.test.js`, `tests/unit/purge-kinds.test.js` |
