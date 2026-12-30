# The company wall leak check

An organisation can hold two companies whose people must not see each other.
`doc/COMPANY_WALL.md` says how the wall works. This page is about the check
that looks for holes in it: `scripts/wall/`, run by the `company-wall` job in CI
on every backend change.

It is written apart from the wall, on purpose. It knows the name of the switch,
the name of the rules and the one function that wakes them (`settings.js`,
`stage.js`), and nothing else.

## What it does

1. **Invents an organisation** the way a customer is provisioned, with two
   companies and eleven people. Every name, address, phone, number, salary and
   sentence exists nowhere else, so finding one in an answer is proof. Every
   table of the database that can hold a person or a record gets rows
   (`fill.js` reads the tables from the database; nobody lists them).
2. **Signs in** as nine of them: a CEO in each company, a Super Admin who is not
   a CEO in each, finance, operations and HR of one, a mail-and-chat person of
   the other.
3. **Walks every address the router registers** (`routes.js`), with real records
   of both companies, and searches the answer: page, header, file name, PDF,
   spreadsheet, error. Search, pickers, exports, Praxis AI's tools, live
   updates, emails, alerts and phone alerts are read the same way.
4. **Fails** on a fact of somebody behind the wall, on a total that counts them,
   on an answer that differs from the one for a person who does not exist, on a
   change that reaches them, and on anything the wall takes from people that is
   theirs.

## Running it

It needs a Postgres and a Redis on your own machine; it refuses any other. It
makes and drops databases named `tenant_wallcheck*`, and uses the Redis
databases 1 to 4.

```
node scripts/db/migrate-platform.js
npm run check:wall                        everything
npm run check:wall -- --group pages       one CI job: pages, changes or same
npm run check:wall -- --part read-a,ai    some parts
npm run check:wall -- --reuse             keep the organisation between runs
npm run check:wall -- --reuse --rebuild   keep it, but build it anew first
npm run check:wall -- --wall off          a list of what the wall hides, never a failure
npm run check:wall -- --at-once 3         three parts at a time
```

With `--reuse`, add `--rebuild` after a change of the app or of `fill.js`: the
invented records and the addresses that open them are chosen while it is built.
A migration that was changed after it ran makes a new base by itself.

| Group | Part | Question |
|---|---|---|
| pages | `read-a`, `read-b`, and both on TEST | Does any page show or betray somebody of the other company? |
| pages | `asking` | Does searching a hidden person answer as for nobody? |
| pages | `ai` | Does any reading tool of Praxis AI? |
| pages | `crowd` | 2,400 requests of both sides on two shared connections: does a reader stay on one? |
| pages | `prove-tables`, `prove-connection` | Can this check fail? See below |
| changes | `pushed-a`, `pushed-b` | What does each person receive, live, by email, by alert? |
| changes | `records-a`, `records-b`, `people-a` | Can a change reach their records, or name their people? |
| changes | `become` | Can somebody give themselves the other side: company, role, CEO? |
| changes | `newcomer` | A new person's first day in the other company, from the staff record to the first email, chat and call: does every step work, and is any trace of them found here? |
| changes | `cases` | The cases somebody thought of: a mailbox that changed hands, an answer from a mailbox both companies work in, a contract its own person signs, a name on a candidate, an email used twice, a record only in TEST, nobody signed in, and who opens a page first |
| changes | `switch` | The console's own switch, turned on, off and on while somebody of each company is signed in and has the app open: is it refused, with the name, while a person has no company, do both sides see and hear the change at once, what does a shared mailbox sign, and does everybody of a payroll run get their payslip when the queue is down? |
| changes | `before` | Does a session or a cached page from before the switch still show somebody? |
| same | `totals-a`, `totals-b` | Does any number change with the people of the other company? |
| same | `ceos` | Do CEOs see all they saw? |
| same | `kept-a`, `kept-b` | Are business records still in every list, whoever wrote them? |
| same | `forms-a`, `forms-a2` | Does every form that worked still work? |

## Why to believe it

- **It runs as the organisation's own limited role**, as in production. Postgres
  does not hold a superuser, a role with BYPASSRLS or a table's owner to its row
  rules, so a check run as one passes while the wall leaks. It refuses to start.
- **It proves it can fail**, in every run. `prove-tables` takes the rule off one
  table at a time and must see somebody each time. `prove-connection` leaves
  the last reader on a shared connection now and then and must notice.
- **Nothing is left out in silence.** Addresses no invented record opens,
  changes not sent and jobs not run are printed and counted with the reason.

## When it fails

The report names the address, who read it, what kind of fact, and the words
around it. The same is in `report.json` (an artifact of the CI job).

On a pull request a leak makes the job red. On `main` it is shown and does not
fail the run, because Deploy waits for that run and the job is not yet required
before a merge. Once the ruleset requires `company-wall`, the two
`continue-on-error` lines in `ci.yaml` go.

- A new table that points at a person needs a rule of the wall: see
  `doc/COMPANY_WALL.md`. That is the usual cause.
- `tells that the person exists`: the page names nobody, but answers differently
  for a hidden person than for an id that does not exist.
- `could not be judged`: the page fell over. Repair it; the wall may be fine.
- If what it found is right as it is, add a line with the reason to `ACCEPTED`
  in `scripts/wall/exceptions.js`. Each line is a place nobody looks at again.

## What it cannot see

To be tried by hand when the wall is turned on or changed: what a screen of the
app shows from its own memory after the switch, notifications already on a phone,
emails already sent, files downloaded before, a call in progress, the client and
auditor portals behind their own sign-in, and the pages the report lists as not
opened.
