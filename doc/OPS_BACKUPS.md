# Backups: how PR 1 was built

The plan and the owner's decisions are in `doc/OPS_PLATFORM_PLAN.md`. This file
records how PR 1 (backups off the server) was built, where it departs from the
brief and why, and what the owner does to switch it on. Server addresses and
accounts are deliberately not here: this repository is public.

## How it works

- **Every 6 hours** (02:00, 08:00, 14:00 and 20:00 Lagos, `BACKUP_SET_CRON`) the
  worker makes one **set**: every tenant database and the platform database
  (`pg_dump -Fc`), the Postgres roles, the server settings, and the documents
  that are new or changed. Everything is encrypted with **age** before it
  touches the disk; anyone holding the key can open a set with the standard
  `age` tool and no Praxis code.
- **Layout, the same everywhere:** `sets/<tier>/<id>/` (`platform.dump.age`,
  `tenants/<slug>.dump.age`, `globals.sql.age`, `settings.tar.age`,
  `manifest.json.age`) and `documents/docs-<id>.tar.age`. The tier (`6h`,
  `daily`, `monthly`) is fixed when a set is made, from COMPLETE sets only, so a
  failed or partial set never takes the day's or the month's slot.
- **The ladder** (`src/services/platform/backup-ladder.js`, the one file both
  servers use): 6-hourly sets for 7 days, daily for 90, monthly forever. The
  main server keeps the last 2 nights, and always its newest complete set.
- **Row counts are exact:** each database is counted inside the snapshot that
  `pg_dump --snapshot` then dumps, and the Sunday restore test demands equal
  counts and a clean `pg_restore`.

## Where the copies go

- **Cloudflare R2**, uploaded by the main server right after each set, through
  the existing S3 driver. Bucket locks per prefix match the ladder.
- **The ops server pulls; nothing pushes to it.** The main server holds no
  credential for the ops server. The agent (`ops-server/backup-agent/`) calls
  `/api/platform/backup-agent/*` over HTTPS every 30 minutes with a token derived
  from the backup key. Only encrypted files named by a set or chunk row can be
  fetched. Files the main server has already let go of are streamed from R2, so
  the ops server catches up on everything after an outage.
- **Google Drive** is written from the ops server with rclone (`drive.file`
  scope, copy never sync), and the ladder is applied to Drive's own listing.

### Large transfers

On 3 December 2026 the first live 2 GB documents chunk was cut off at 96%. A
deploy restarted the main server's API while it was streaming the chunk from
R2, and nginx, which had spooled part of the response to disk, went on sending
for two more minutes before closing. A second, hand-started run of the agent
was also writing the same partial file. The chunk arrived whole on the next
cycle. Since then:

- the main server passes `Range` on to R2 and answers 206, so a cut download
  resumes where it stopped (local files always did, through `sendFile`);
- these responses carry `X-Accel-Buffering: no`, so nginx streams them instead
  of spooling up to 1 GB onto the main server's disk;
- the agent gives up on a download after 2 minutes with no data (a stall), not
  after a fixed total time, and retries inside the same pull after 15 s, 1 min
  and 3 min, each time resuming;
- a full (200) answer to a Range request restarts the file, and a 206 that does
  not start where the file ends does too: bytes are only appended where the
  server said they belong, with the sha256 check still last;
- only one run of the agent works at a time (`state/agent.lock`). The run
  holding it touches it every minute and gives it back on `docker stop`; a lock
  untouched for 5 minutes was left by a run that was killed, and the next run
  takes it over by itself. Never delete it by hand while a run is working;
- a partial file the server says is already complete (416 with its size) goes
  straight to the sha256 check instead of being fetched again;
- a failure is reported in plain words ("the connection was cut part-way
  (4 tries); 2.00 GB kept, the next pull resumes from there"), and the ops
  server's "Problem" clears with the next report once the file is in.

## Documents

- A document is copied **once**, in the chunk of the set that first saw it, in
  slices of at most `BACKUP_DOCUMENTS_CHUNK_MB` (2 GB). Chunks are never laddered.
  A chunk leaves the main server's disk as soon as R2 or the ops server holds it.
- A chunk that every place has lost is forgotten, so the next sets copy those
  documents again (those still in the vault), and an alert names the place.
- **The old layout is kept.** `./data/backups/objects/` may hold the last copy
  of a document since deleted from the vault, so it is never deleted
  automatically: whatever no chunk holds is archived, a slice per set, into
  `docs-<id>-legacy` chunks that leave the server like any other. The Backups
  screen says when every file there is held off the server; removing the folder
  is then a person's decision. `./data/backups/pg/` ages out under its old
  retention (the `prune` job, which also sweeps `wal/`).

## Server settings

`.env` (which holds `ENCRYPTION_KEY`) and the compose files are captured by
`scripts/deploy.sh` at every deploy. It runs as root on the host, pipes them
through `age` inside the worker and writes only the encrypted archive, with the
public key beside it. No container mounts `.env`. Each set copies the newest
capture; until a deploy has captured them with the current key, the Backups
screen says the settings are missing.

## Disk

No set starts, no further database is dumped and no documents chunk is
written when the main server would drop below `BACKUP_MIN_FREE_GB` (15 GB:
the deploy's own 6 GB floor plus room for a build, so backups never stop the
next deploy). The floor is checked before every dump and every chunk. That is
a `backup.failed` alert.

A document chunk counts as lost from a place only after 2 good reports in a
row have not listed it; a listing that fails is reported as "could not be
checked" and changes nothing. Only one backup cycle runs at a time
(a Postgres advisory lock).

## Alerts

- `backup.failed`: a set failed or is incomplete, the cloud copy failed, or the
  disk floor stopped it.
- `backup.stale`: no complete set for 8 hours, a place is behind, the ops server
  has gone quiet, or a place lost document copies.
- `restore.test.failed`: the Sunday test failed, or none has run for 8 days.

Each one is a stored condition (`src/services/platform/backup-alerts.service.js`,
rows in `platform.monitor_alert`, the same table and `track` the monitoring
alerts use): one Urgent email when it starts, a "Still happening" email once a
day while it lasts, and one **All clear** when it ends, naming the backup set that
fixed it and how long it lasted. The state is in the database, so a restart or
a deploy neither repeats an alert already sent nor forgets one still open.
`backup.failed` holds while the newest finished set is failed or incomplete, or
a set the cloud refused has not yet been copied; the next good set ends it. The
sweep runs every 30 minutes and straight after each backup cycle, so the All
clear follows the good set within minutes.

Every backup problem reminds **once a day**, not hourly (owner decisions of 7
and 8 Dec 2026; the rule for every alert is in `OPS_MONITORING.md`). A place
that is behind or could not be checked is held for 4 hours first: a copy that
catches up by then fixed itself and is listed in the 08:00 summary, not
emailed. The restore test's All clear still comes as soon as a test passes,
and the ops server's report hands its result straight to these alerts; it no
longer sends an email of its own beside them. A send nobody received is not
recorded, so it is tried again.

**The restore test sizes its own memory** (owner, 8 Dec 2026). A pgvector IVFFlat
index refuses to build in less memory than its lists need: on 6 Dec 2026
SmartLS's needed 65 MB against Postgres's default of 64 MB, and every test failed.
While it dumps a database the backup measures its biggest index and biggest
table (`backup-set.service` `largestRelations`) and writes what a restore needs
into the manifest, per database (`restore_memory`, the rule is in
`src/services/platform/restore-memory.js`): the biggest index plus a quarter, or
the biggest table if larger, rounded up to 64 MB, at least 512 MB and at most
4 GB (`RESTORE_MEMORY_CAP_MB` on the ops server), so the live copy beside it is
never starved. The agent restores each database with that figure through
`PGOPTIONS` (`-c maintenance_work_mem=... -c max_parallel_maintenance_workers=0`:
one process builds each index, so Docker's 64 MB shared memory is never the
limit); an older backup with no measurement is sized from its dump. If Postgres
still asks for more ("memory required is N MB"), the agent tries once more with
what it asked for, up to the cap.

A company whose biggest index needs more than the cap is said BEFORE the test
meets it: `restore.memory`, "(company) needs more restore memory than the ops
server gives", naming the database, table and index. A failed test says which
company, which table and why (`backup-overview` `testFailure`), from pg_restore's
error paired with the command it was running. A real recovery needs the same
setting; the in-app restore drill (`restore.service.js`) passes it too.

They are emailed to every address in Integrations → Ops alerts (the owner
enters the recipients of decision 7 there; nothing is seeded, the repository is
public), **one message to all of them** so each alert is
one sign-in, at most once a day per problem. A refused sign-in holds alert email
after 3 tries until the Mail fallback settings change (the mail host bans an
address after repeated failed sign-ins); other failures back off. "Not set up
yet" states are shown on the Backups screen and never emailed.

The ops server emails only what the main server cannot: backups not collected
for about 90 minutes, and a failed restore test it could not report. It reads
the ops server's one shared mail file, sends nothing while its password is
empty, and uses the same brake.

## Dry runs on the ops server, 3 December 2026

Two dry runs against a throwaway copy of the main side (its own Postgres with a
sample organisation, an S3 stand-in for R2, a throwaway key), both removed
afterwards. Tiers, the ladder in each place, checksums, the copied-once
documents, the old-layout archive (deleted documents included), the settings
capture, an interrupted set, the disk floor and the restore test (51 tables,
exact counts, clean `pg_restore`) all behaved as written. They found three bugs,
fixed before review: a fast producer's output could be lost (an empty settings
archive), the agent re-fetched sets its ladder had just removed, and chunks
dropped from the main server never reached the ops server.

## What the owner does

1. **Bitwarden.** Copy the key file the session left on your Desktop into a
   Bitwarden secure note named "Praxis LS backup key". Its public half starts
   `age1hwzvpg0k`.
2. **After this PR is deployed:** Console → Integrations → Backup Storage →
   Encryption Key: paste the `AGE-SECRET-KEY-1…` line, Save, then Test; the
   public half shown must match. Then delete the Desktop file. The next deploy
   captures the server settings.
3. **Cloudflare R2:** turn R2 on (card). Then the bucket, the bucket locks
   (`sets/6h/` 7 days, `sets/daily/` 90 days, `sets/monthly/` and `documents/`
   indefinite) and a key limited to that bucket. Enter Bucket, Endpoint, Region
   `auto`, Access Key and Secret Key in the same card; Save; Test.
4. **Google Drive:** one Google sign-in when asked, for the backup app's own
   folder.
5. **Mail:** enter the three alert addresses in Integrations → Ops alerts,
   separated by commas, and press Test. On the
   ops server, the shared mail file's password is typed in by you on the server.
