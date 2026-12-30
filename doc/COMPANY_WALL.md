# The company wall

One workspace can hold several companies. With the company wall on, the people of
one company are not seen by the people of another: not their name, their pay, their
clock-ins, their chats, nor that they exist. ACC-09.

**One switch**, `company_wall`, per tenant, off for every plan. It is set from the
platform console and nowhere else. It covers LIVE and TEST.

## Who sees whom

| Reader | Sees |
|---|---|
| A person | Themselves, everybody of their own company, and every CEO |
| Somebody holding the CEO role | Everybody, both companies |
| A CEO, seen from the other company | Name, photo, post, chat and calls. Never the staff record or the pay |
| A login with no staff record | Themselves and the CEOs. Only a CEO sees them |
| Background work, the website, the portal | Everybody: what they let out is decided by their own answer |
| A connection nobody was named on | Nobody |

A person's company is the one on their staff record (`app_user.employee_id`, then
`employee.entity_id`), read from LIVE in both modes. CEO means the reserved role code
`CEO`: never a name, never a tenant.

## How it works

The rule is in the database, not in the queries (`migrations/tenant/16500_company_wall.sql`):
a Postgres row policy called `company_wall` on each table that holds or describes a
person, about 120 per schema. A query written next year is covered without knowing.

- **Asleep when off.** A policy does nothing until row security is enabled on its table.
  `services/tenant/company-wall.service.js` `apply` enables or disables them all to follow
  the switch. It runs when the console projects a tenant's features, which every deploy
  also does, and inside a TEST wipe. Off, no query is planned differently from before.
- **What is hidden is worked out once for a question.** A rule reads each list (people, staff,
  mailboxes, conversations, trainings, departments) as `(SELECT ...)`, which Postgres works out
  once for a statement and forgets with it. Never call a list for each row, inside a function
  least of all: with 5,000 alerts that is 13 seconds instead of a sixth of one. A record that is
  about something is asked of `company_wall_about_ok`, which is given the lists (16521);
  `tests/integration/company-wall-speed.test.js` counts how often each is worked out.
- **Who is reading** is the connection setting `praxis.viewer`: a user id, or `system`.
  `registry.acquire` writes it at every checkout, before anybody holds the connection.
  `authMiddleware` names the person from the verified token; a route with no signed-in
  reader says so with `publicReader`; the job runner names `system`; sockets name their
  user. Anything that forgot finds nobody, which is the safe side.
- **A superuser session is never behind the wall**: migrations, restores, the console. So
  where the app itself falls back to a shared login no rule binds, it answers nobody but its
  own jobs while the wall is on (`registry.refuseUnbound`), and looks for the right login again.

## Turning it on and off

Platform console, the organisation, Features, **Keep Companies Apart**. The card lists who is
on each side before anything changes (`company-wall-switch.service.preview`). It cannot be
turned on while an active person has no company, nobody who signs in is a CEO, there is one
company only, or the rule could not bind the app's login. Turning it off is always allowed
and takes effect at once. It also names the departments with no company, and whose people are in
each: that is the company it counts as. If a change stopped half way the card says so and offers Finish It.

**Departments and vacancies** (16502). One with a company on it belongs to that company. One
without counts as the company of the people in it and under it, a CEO aside; shared, both see
it; empty, it follows the one above. A department added behind the wall takes the one above's
company, or the adder's, and a CEO chooses. Moved under another, it takes that one's company
with everything below it.

**The organisation chart.** Each side's chart also shows the CEO of the other company, first and
apart: a card with name, photo, post, chat and calls. Not a department, a staff number or a
record, and not counted. Somebody who reports to that CEO keeps the line. A CEO sees both
companies on screen and prints one at a time.

## Writing code beside it

- **A new route** needs `authMiddleware`, `portalAuth` or `publicReader`
  (`tests/unit/company-wall-viewers.test.js`).
- **Work outside a request or a job** passes `{ viewer }` to `withTenantConnection`. A job run in a
  request because the queue is down goes through `jobs/run-here.js`, which names the system as the
  runner does. One that forgot would find nobody and say nothing
  (`tests/unit/company-wall-jobs.test.js`).
- **Work inside a request that must reach both sides** (writing somebody's notification,
  counting seats, finding who approves) runs in `asSystem(client, fn)` from
  `shared/db/viewer.js`, or is exported as `acrossTheWall(fn)`. Its result must not name,
  count or describe anybody to the reader. Queries sent meanwhile by other work on the same
  connection wait until the reader is back.
- **A name beside a record** (who created it, who is in charge) is read from `person_seen` or
  `staff_seen`, never by joining the person's table: a hidden person gives their company's
  name, and the record keeps its line. **Its history** is read from `ledger_seen` and
  `event_seen` (16501). A list of people reads the table itself, where a hidden person has no
  row. `tests/unit/company-wall-joins.test.js` holds all of this.
- **What is written to a person** goes through `notification.service`, which puts the
  company in place of whoever its reader may not see; the bell's own table does it again.
- **What is sent live to a conversation** goes through `realtime.publish`, which leaves out
  the members who may not see somebody the event names.
- **A new table about a person** gets the policy in its own migration. Copy the form in
  16500; `apply` finds it by its name. `tests/integration/company-wall.test.js` fails until a new
  table with a person's id is behind the wall or on its list of traces.
- **A trigger that must read every row** (a chain, a copy, a check) is `SECURITY DEFINER`
  with a pinned `search_path`.
- **A test of the wall cannot run as the usual test user**, a superuser no rule stops. Use
  `tests/integration/helpers/company-wall.js`.

## What was remembered outside the database

Sign-in and contact lists are kept in Redis for a few minutes, and an open app sits in its
conversations' rooms. When the switch is turned, a role changes, or somebody joins, leaves
or moves company, `company-wall.service.forget` clears them and every web process asks again
who hears whom. The database answers by the new rule from the first query.

Words stored before the wall are cleaned as they are read (`wall-words.asRead`): an old alert
says the company in place of the person, and an old Praxis AI answer that named somebody now
hidden is set aside whole, tables included. Nothing is rewritten, so all of it comes back with
the wall off.

## Everybody added has a company

A person with no company would be seen by nobody but a CEO. So with the wall on, new staff go
in the company of whoever adds them, a CEO is asked which, only a CEO moves somebody to the
other company, and a login needs a staff record (`companyFor`, `assertHasCompany`).

An email address, a username or a staff number that a hidden person holds is refused with
"cannot be used here", never "already used" (`assertNotHeldBehind`).

## In a conversation of both companies

Nobody can make one: a CEO who picks ordinary people of both sides is told to make two groups
(`assertOneSide`). This is for a group from before the wall. The group stays. Each side sees its own members and the CEOs, and what they write. The
other side's members, words, reactions, ticks and "is typing" are not shown, not sent live
and not notified. A conversation left with only hidden people is hidden.

## In a shared mailbox

A mailbox follows who holds it and who works in it, and what was noted about it, or about an email in
it, follows the mailbox. One that carries a hidden person's own address (their login or work email, or
a personal mailbox they handed over) is hidden too, even shared and even with a CEO in it, until an
ordinary colleague of the reader works in it. A company address such as info@ is shown.

In one that both companies work in, a colleague of the other side is shown as their company: on an
email they sent, a note, an assignment, "is sending this email now". A draft they have not sent yet
stays theirs, and is not mentioned. Emails from it are signed by the team alone, whatever the sender
chose: "Sent by" and a name would be read by the other side (`signature.repo.sharedAcrossTheWall`).
A CEO does not make a mailbox one of both companies, so theirs sign as before.

Under every email a German company also prints all its managing directors by name, because the law asks
for it (§ 35a GmbHG). One who works for the other company is among them: that name is a public fact of
the company it directs. Only the name is read across the wall (`signature.repo.directorNames`), never
their post or their record, and somebody who may not see them gets no link to them.

## A stored paper

A payslip, a contract, a letter or any file about a person is one row of `document_vault`, and
that row follows the person its `entity_ref` names.

- **The file itself** is only ever reached through its row (`document_vault.service.fetchBytes`,
  and the bulk download): no row, "Document not found", whoever has its number. There is no
  address that leads to the file without the row.
- **The preview** of a Word or Excel file is kept beside it, by its content, and is reached
  through the same row (`document_vault.preview`). Nothing about a paper is kept in Redis.
- **What hangs from it** follows it: its versions, signature request, the people asked to sign, the
  pages printed to be signed by hand and their scans, its history, a secure link that shares it.
- **Sent by email**, it is in a mailbox, and follows the mailbox. The log of what Praxis sent hides
  the line when the paper or the address is of a hidden person.
- **The organisation chart** is never stored: it is drawn when asked for, one company at a time.

A new kind of record about a person must be added to `company_wall_about_ok`, or its papers would
count as business.

## What the public can read

The website and the public links are read by people with no login, so the wall is not there. These
name a person, and a colleague can open them like anybody else:

| Page | Who it names |
|---|---|
| The website's team page | Leaders, as typed in Website settings |
| An article | Its author: the byline typed, or the account that wrote it |
| Legal notice and footer | The company's legal representatives |
| Contact, careers, a quotation's link | The contact typed for that company |
| The page that checks a paper | Who signed it, and in what role |
| The page to sign a paper | The person asked to sign |
| The link for a new hire's papers | That person, to whoever holds the link |
| The client and auditor portals | The account manager, and whoever answered |

Put somebody there only if the other company may read it.

## In an emergency

If the wall stops people from working and the console cannot be reached, on the server:

```
node scripts/db/company-wall-off.js --slug=<organisation>
```

The first statement opens the wall for everybody; then every rule is put to sleep, what was
remembered is cleared, and the console's switch is set to off, so that no deploy turns it on
again. It takes seconds, deletes nothing, and can be run twice. If it says the console still
shows on, turn it off there too.

## What it does not cover

- **A gap in the staff numbers.** Both companies share one series, so somebody who reads 14 then 16
  can guess that a number 15 exists. Nothing says who.
- Papers already signed or printed: the names on them stay.
- The accounts. A journal entry of the other company's payroll carries amounts, not people,
  and is a business record.
- What somebody typed about a person in a business record's own free text.
- An app that is already open keeps what it had drawn until its next read.

## Backups, the live copy, and restores

- A database whose rules are awake is dumped as the superuser
  (`services/platform/dump-login.js`). The tenant's own login would be refused.
- The standby copy gets the same rules through the replayed schema changes, and its
  first copy of a table is read by `praxis_replicator`, which has `BYPASSRLS`.
- `scripts/ci/standby-replication.js` step 5c proves both.

## What keeps a person from opening it

With the wall on, only a CEO can give or take the CEO role, change how a CEO signs in, or
move a staff record or a login to another company. A trigger in the database refuses the
rest, a Super Admin included. The app cannot write the switch at all.

## It cannot be on over a transaction pooler

With `TENANT_DB_POOLER_HOST` set, a connection setting can outlive its request on a shared
server connection. The viewer is then not written, so everybody would see nobody.
