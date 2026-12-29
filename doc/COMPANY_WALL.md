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
- **Who is reading** is the connection setting `praxis.viewer`: a user id, or `system`.
  `registry.acquire` writes it at every checkout, before anybody holds the connection.
  `authMiddleware` names the person from the verified token; a route with no signed-in
  reader says so with `publicReader`; the job runner names `system`; sockets name their
  user. Anything that forgot finds nobody, which is the safe side.
- **A superuser session is never behind the wall**: migrations, restores, the console.

## Writing code beside it

- **A new route** needs `authMiddleware`, `portalAuth` or `publicReader`
  (`tests/unit/company-wall-viewers.test.js`).
- **Work outside a request or a job** passes `{ viewer }` to `withTenantConnection`.
- **Work inside a request that must reach both sides** (writing somebody's notification,
  checking that an address is free) runs in `asSystem(client, fn)` from `shared/db/viewer.js`.
  Its result must not name, count or describe anybody to the reader.
- **A new table about a person** gets the policy in its own migration. Copy the form in
  16500; `apply` finds it by its name. `tests/integration/company-wall.test.js` fails until a new
  table with a person's id is behind the wall or on its list of traces.
- **A trigger that must read every row** (a chain, a copy, a check) is `SECURITY DEFINER`
  with a pinned `search_path`.
- **A test of the wall cannot run as the usual test user**, a superuser no rule stops. Use
  `tests/integration/helpers/company-wall.js`.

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
