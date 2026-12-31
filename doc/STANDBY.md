# The live copy on the ops server

Decision 9 of `doc/OPS_PLATFORM_PLAN.md` ("if the main server dies, a one-button
stand-in"), redesigned with the owner on 4 December 2026. Instead of restoring a
backup up to 6 hours old in about 30 minutes, the ops server keeps a LIVE copy of
every database, a second or two behind the main server, and an app ready to serve
it. This document is how the copy works (PR 1). How and when it takes over, and
the timings measured in drills, are in `doc/STANDBY_RUNBOOK.md` (PR 2).

Addresses, accounts and keys are not in this public repository.

## 1. The owner's decisions (4 Dec 2026)

1. **Automatic switch over**, after the main server has been down for 10 minutes
   (07:00 to 19:00 Lagos) or 20 minutes (19:00 to 07:00), confirmed by two
   independent observers, with an email at the start and every 5 minutes and a
   "Switch now" link. A recovery inside the hold-off sends "it is back, no switch
   needed".
2. **Automatic switch back** at the next quiet time (22:00 to 05:00 Lagos), once
   the main server has been healthy for 30 minutes and holds everything entered on
   the standby. Users see a short "saving" pause. A "Switch back now" button does
   it sooner.
3. **Cloudflare's proxy** carries the traffic and the standby moves it, with a key
   that can only edit praxisls.com DNS. Not the Cloudflare load balancer: it would
   switch back on its own, to a main server that has not yet received the
   standby's data.
4. **Documents in shared storage** (a new Cloudflare R2 bucket and key, separate
   from the backups'), read by both servers. Documents stay in the encrypted 6-hour
   backups that reach the ops server and Google Drive, so even a suspended R2
   account loses nothing.
5. **The promise**: 99.9% a month; after a server failure, back within 15 minutes
   by day and 25 at night; at most 1 minute of entered data at risk.
6. **A call relay on both servers**, both handed to callers.

The owner left the engineering calls to us. Ours: copy LIVE and TEST (each tenant
database holds both schemas, and both are copied); a monthly timed drill at a quiet
hour with the report emailed, the first one only on the owner's go.

## 2. How the copy is kept

| | Main server | Ops server |
| --- | --- | --- |
| Processor | x86_64 | ARM (aarch64) |
| Postgres | 16 with pgvector, `wal_level=logical` | 16 with pgvector, the copy |
| Databases | platform + one per tenant | the same, copied |

**Logical replication, one subscription per database.** Physical streaming
replication copies the database's files, and Postgres refuses to stream between
different processor types. Logical replication sends the changes themselves (this
row inserted, that one updated), so the two servers need only the same major
version. Every database on the main server has one publication, `praxis_standby`,
for all its tables; the copy subscribes to each with `origin = none` (so changes
it received are never sent back when the direction later reverses).

**A table without a primary key** cannot be updated on a server that publishes
all its tables: Postgres cannot say which row changed. All 1,737 tables have one
(4 Dec 2026), but migration 10771 briefly makes one without and fills it, and the
nightly sandbox reset replays every migration on a database being copied. So any
table left without a key is given `REPLICA IDENTITY FULL` (the whole row identifies
it) at the end of each schema change, on both servers. The replication test
(section 8) found this before it reached production.

**The link.** The main server's Postgres listens only on its own loopback. The ops
server reaches it through an SSH tunnel (`ops-server/standby/link/`), into an
account (`praxis-repl`) whose one key may open exactly one forward, to
`127.0.0.1:5432`, and nothing else: no shell, no other port. Behind the tunnel the
copy still signs in as `praxis_replicator`, a role that may replicate and read
every table and write nothing but the heartbeat. Nothing new listens on the
internet on either server. The main server has the same arrangement towards the
ops server (port 5433) for the way back.

**The company wall.** A database can hold row rules that hide one company's people from
another (`doc/COMPANY_WALL.md`). `praxis_replicator` must be past them on BOTH servers
(`BYPASSRLS`), or a table's first copy would arrive without its rows. The agent copies that
right with the other rights of each login every 5 minutes, says so in its status when it is
missing while rules are awake, and refuses the way back without it. The app's own logins
never have it.

**What the main server keeps for the copy.** A replication slot per database holds
the changes the copy has not confirmed yet. If the copy stops for long,
`max_slot_wal_keep_size=3GB` caps what the main server keeps: past that the slot
is dropped and the copy is rebuilt from scratch, rather than the main server's
disk filling.

## 3. Schema changes

Logical replication carries rows, not schema. A migration that adds a column
would stop the copy at the first row that has it. So schema changes travel in the
stream too (`src/services/platform/standby/objects.js`):

- An **event trigger** on every database records each schema change in
  `praxis_standby.ddl_log`, in the same transaction, with the statement's text and
  search path. That row is replicated like any other, so it lands in the copy's
  stream at the exact place the change happened.
- On the copy, a trigger on `ddl_log` **replays** the statement when its row
  arrives, before the rows that follow it. It acts only inside a replication apply
  worker, so on the side being copied it does nothing.
- **The migrator runs one statement at a time** (`sql-split.js`, a lexer that
  splits exactly as psql does). Postgres tells the event trigger only the text of
  the query being run; sent whole, that would be the whole file, replayed at its
  first schema change, so "fill the new column, then make it NOT NULL" would reach
  the copy before the filled-in rows. One statement at a time, each recorded change
  is exactly the statement that made it. A file still runs in one transaction.
- A statement that mixes schema and rows (a `DO` block) is replayed with its own
  row writes kept out (they arrive from the main server anyway): first with all of
  them skipped, then with only inserts skipped, then in full with every inserted
  row taken back out by primary key. A **guard** trigger on every table of the copy
  does the skipping.
- **New tables.** A copy starts receiving a table only when told to. The standby
  agent notices a published table the copy is not receiving yet and adds it; its
  rows are then copied whole. A rule that checks rows the copy does not have yet
  (a foreign key to that new table's rows, say) waits in
  `praxis_standby.deferred` until they are in, and the stream goes on meanwhile.
  Any other failure stops the stream for that database and is reported at once.
- **Sequences** are not replicated. On the copy the agent keeps them a million past
  their columns' highest values (so a replayed statement's temporary rows can never
  collide with real ones), and taking over sets each one exactly past its column.

Recorded changes older than 30 days are pruned at each deploy.

## 4. The app on the ops server

**The same commit as the main server, built natively for ARM.** Each "Deploy Ops
Server" run (after every main Deploy) brings this commit's source; the standby agent
builds the app image from it in the background and swaps it in when done.

**Standby mode.** The copy's app runs with the main server's own settings (its
`.env`, fetched encrypted after every deploy and opened with the backup key), so
sign-ins, encryption and every integration are the same. Until it takes over:

- every database connection it opens is **read-only**
  (`PGOPTIONS=-c default_transaction_read_only=on`): a stray write would collide
  with the rows replication brings;
- the **worker does not run**, so nothing is emailed, synced or charged twice;
- it receives **no traffic**: the addresses point at the main server.

Taking over restarts it as a normal server, with the worker. Sign-ins are kept: the
sessions are rows in the copied databases and the signing keys are in the shared
settings. Jobs waiting in the main server's queue at the moment it failed are not
copied (the queue is in Redis); the next run of each recurring job picks up.

## 5. Documents

Documents move from the main server's disk to a Cloudflare R2 bucket of their own,
read and written by both servers, so nothing has to be copied or reconciled after a
switch. The bucket and its key are separate from the backups' (decision D6): one
leaked key never reaches both.

- **The move**: `scripts/ops/documents-to-r2.js` copies every document under its
  own key, checks each one (the bucket's MD5 against the file's, SHA-256 kept as
  metadata), and refuses to call itself complete while any differs. Then
  `STORAGE_DRIVER=s3`, then the script once more for anything written in between.
  The disk copy stays a week before it is removed by hand.
- **The backups still carry every document.** With documents in the bucket, each
  6-hour set downloads the new or changed ones (downloads from R2 are free), packs
  and encrypts them exactly like files on disk, and they go to the ops server and
  Google Drive as before. An R2 account suspended over a declined card loses
  nothing.

## 6. Calls

The ops server runs a second relay (coturn, the main server's own configuration
script, with a narrower port range). Callers receive both. The second is offered
over TCP only: browsers rank a UDP relay above a TCP one, so calls keep using the
main server's relay, nearer to Lagos and Douala, and fall back to the ops server's
only when it does not answer. While the ops server stands in, its own relay comes
first.

Group calls go through a call server (`doc/GROUP_CALLS_SERVER_SETUP.md`). One that runs
on the main server is lost with it, so the stand-in is started without its keys and
offers one-to-one calls only. One on a machine of its own answers the stand-in too.

## 7. Watching the copy

Every ten seconds the standby agent writes a heartbeat on the main server and times
how long it takes to reach the copy: the lag, measured end to end, which is the
number the promise is about. **Ops Server** in the admin console shows, per database:
in step, behind, stopped or being copied for the first time, and the app's version.
The agent emails when a copy has been behind or stopped for 3 minutes, again once a
day while it lasts, and an all clear (the ops server's mail file and brake, as for the
other ops components).

Commands, on the ops server:

```
sudo docker exec praxis-standby-agent node agent.js status          # what the loop last saw
sudo docker exec praxis-standby-agent node agent.js verify          # exact row counts, main against copy
sudo docker exec praxis-standby-agent node agent.js resync <db>     # rebuild one copy from scratch
```

`switch-now`, `switch-back-now`, `drill`, `promote`, `reverse-sync`,
`return-status` and `return` are the switch's; see `doc/STANDBY_RUNBOOK.md` first.

## 8. Proven, and kept proven

- `scripts/ci/standby-replication.js` (CI job **standby-replication**, every pull
  request): copies of a nearly empty tenant database, then EVERY tenant migration
  and seed run on the main side through the real migrator; the copy must end with
  an identical schema (pg_dump of each), identical database access rules and
  equal row counts on every table. Then the nightly sandbox reset (TEST dropped
  and rebuilt in one transaction) must reach the copy the same way, and taking
  over must leave every sequence exactly past its column. Last, with the company wall
  on, the agent rebuilds the main server from the copy and hands back, and every walled
  table must hold the rows it left with. First run, 4 Dec 2026:
  968 migration files in 41 s, 839 tables, schema identical (26,684 lines).
- `tests/unit/standby-sql-split.test.js`: the split loses nothing on every
  migration in the repository; quotes, comments and dollar bodies.
- `tests/unit/standby-agent.test.js`: what the agent decides (settings, health,
  emails, sequences) and the safety properties of the SQL.
- 4 Dec 2026, by hand on the ops server against throwaway databases: a
  deliberately awkward migration (fill then require a column, a new linked table,
  mixed `DO` blocks, a dropped column) left schema and data identical; take-over in
  under a second; the main side rebuilt from the copy; hand-back with equal counts
  on every table; copying then resumed without a fresh first copy.

## 9. Setup, once

1. **Main server Postgres**: `wal_level=logical`, 20 slots and senders, the 3 GB
   cap (done 4 Dec 2026 01:32 Lagos, owner approved, a 3-second restart).
2. **Main server `.env`**: `STANDBY_PUBLISH=true` and `STANDBY_REPL_PASSWORD`
   (generated there, never typed or shown). The next deploy's `migrate` prepares
   every database.
3. **Accounts**: `ops-server/standby/setup-repl-user.sh` on each server with the
   other's link key (main: 5432, ops: 5433), and each side's `known_hosts` for the
   other.
4. **Ops server `/opt/praxis-ops/standby/.env`**: `MAIN_HOST`, `OPS_PUBLIC_IP`,
   `OPS_PRIVATE_IP`, `STANDBY_TURN_HOST`, `MAIN_TURN_HOST`.
5. **Second relay**: a DNS-only record for its name, and the ops server's cloud
   firewall open for UDP and TCP 3478 and UDP 49152 to 50151 (the owner, in the
   Oracle console).
6. **Documents**: the R2 bucket and its key (the owner, in Cloudflare), entered in
   the console (Integrations, Document Storage); then section 5.

Everything after that is automatic: Deploy Ops Server installs the agent, and the
agent builds the copies, the app and the relay.

## 10. Files

| File | |
| --- | --- |
| `src/services/platform/standby/objects.js` | The objects in every database: change log, replay, guards, heartbeat, publication |
| `src/services/platform/standby/sql-split.js` | The statement splitter the migrator uses |
| `src/services/platform/standby/publisher.js`, `scripts/db/standby-publish.js` | Prepare the main server's databases (run by `migrate`) |
| `ops-server/standby/agent/agent.js`, `plan.js` | The standby agent and its decisions |
| `ops-server/standby/docker-compose.yml`, `install.sh` | The copy's services on the ops server |
| `ops-server/standby/link/` | The SSH tunnel, used on both servers |
| `ops-server/standby/setup-repl-user.sh` | The tunnel's account, once per server |
| `scripts/ops/documents-to-r2.js` | The one-time move of the documents |
| `scripts/ci/standby-replication.js` | The CI proof against every real migration |
| `ops-server/standby/agent/controller.js`, `switch.js`, `cloudflare.js` | The switch: when (two observers, hold-off, quiet hour), and how |
| `src/services/platform/standby/role.js`, `role-guard.js`, `scripts/ops/standby-role.js` | Which server is in charge, and the main server staying dormant while it is not |
| `ops-server/standby/cloudflare-real-ip.sh` | The main server's nginx reading visitors' real addresses behind Cloudflare |
