# Purge console

The platform console's **Purge** page (Organisations, Purge) permanently removes
an organisation's LIVE records, or a person, on the organisation CEO's written
approval. It replaces the tenant app's God Mode (CFG-04, Q3). TEST never needs
it: TEST is wiped whole from the organisation's page.

Tracker rows PRG-01 to PRG-04. Decisions: `doc/CONFIGURE_REVIEW_ENGINEERING_GUIDE.md`
§3.5 and the owner's answers of 10/12/2026.

## Who

- `purge.read` sees the page, the requests and the log. `purge.run` asks for and
  runs a purge. Both are granted to **Root Admin** only (migration
  `platform/0142`). A Root Admin bypasses capabilities anyway.
- The organisation's **CEO** (role `CEO`, status ACTIVE, oldest first) approves.
  They need no console account.

## The five steps

1. **Find it.** New Purge: organisation, record type (Operation File, Costing,
   Quotation, Invoice, Person), search by number, name or date range.
2. **See what happens.** The server builds the plan and runs it once inside a
   transaction it rolls back (the dry run), so "this would succeed" is the
   database's answer, not the screen's.
   - A **record** shows its children and related records with ticks. A costing's
     quotations are ticked; invoices on the same operation file are offered, and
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
   ask again. When documents already reached the client (portal, bundle, email,
   ledger), the admin must also tick that they still want them deleted.

## What always stops a purge

- A payment, a payment allocation, or an applied customer advance.
- A journal entry in a period that is not OPEN. Reopen the period, or post a
  reversal instead.
- Removing the only active CEO.
- An append-only table holding a row that would have to go.

## Accounting and numbers (PRG-02)

- Journal entries posted by the documents go with them, only while their period
  is open. The journal's delete guard opens only for the tenant database's
  owner with `praxis.purge = on` set in the transaction (migration
  `tenant/15110`); the application's own role cannot open it.
- A document's number is **freed** only when it is the last one issued in its
  series; the counter steps back and the next document reuses it. Any other
  number is a **gap**, recorded in the log with the reason.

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
  requests, contact enquiries); notifications, reminders, flags, waivers, tasks
  and calendar events filed against any of them (`PARTY_OWNED`, `LOOSE` and
  `BY_REF` in `plan.js`). Rows that only name the party (an inventory item it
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
  each from what the earlier ones do not already remove. A lead added with its
  client is removed once, with the client, and its own log line says so.
- **Emails, one choice per request.** **Delete Their Emails Too** (default):
  the email threads bound to any record of the tree (`email_thread.entity_ref`
  or `converted_entity_ref`), or whose attachments the Library filed under the
  party, go with their messages, attachments and files, and so does Praxis's own
  record of what it sent about them. **Keep the Emails, Unlink Them**: they stay
  in the mailbox, and their link to what goes is cleared, as is the Library
  filing of their attachments. The preview counts the conversations, emails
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
| Plan for a record | `src/services/platform/purge/plan.js`, `types.js`, `catalogue.js` |
| Plan and run for a person | `src/services/platform/purge/person.js` |
| Run for a record | `src/services/platform/purge/execute.js` |
| Several records in one request (PRG-07) | `src/services/platform/purge/batch.js` |
| What each table is called | `src/services/platform/purge/labels.js` |
| Flow, approval, code, quarantine, sweep | `src/services/platform/purge/purge.service.js` |
| API | `src/modules/platform/purge/` (`/api/platform/purge/*`, public `/api/platform/purge-approval/:token`) |
| Screens | `platform-console/src/features/purge/` |
| Tests | `tests/integration/purge-engine.test.js`, `tests/integration/purge-console.test.js`, `tests/integration/purge-parties.test.js`, `tests/unit/purge-console.test.js` |
