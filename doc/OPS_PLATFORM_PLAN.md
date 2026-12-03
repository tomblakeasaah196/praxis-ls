# Praxis LS operations platform: backups, monitoring and the second server

Agreed with the owner on 3 December 2026, after the production disk filled up that
morning (database dumps had been baked into every Docker image). This document is the
brief for every PR below. It records ten decisions the owner made, the two servers as
they actually are, and the order of work.

## Why

On 3 December 2026 we found that:

- **A lost main server would have lost everything.** Backups were written to the same
  disk (`BACKUP_DRIVER=local`, `./data/backups`), were not encrypted, did not include
  the platform database (tenant registry, encrypted tenant credentials), and nothing
  backed up `.env` or `ENCRYPTION_KEY`.
- **Almost nothing emailed anyone.** Only tenant RED/AMBER and `backup.stale` ever sent;
  `backup.failed`, `restore.drill.failed`, `integrity.corrupt` and `host.down` are defined
  in `src/services/platform/alert-routing.service.js` and never raised. Deploy
  `announce` posts to an `ALERT_WEBHOOK_URL` that is probably empty.
- **The uptime probe runs on the server it watches**, so it cannot report that server down.
- **No CPU, memory or disk figures were collected anywhere**, which is how the disk
  filled with nobody told.

## The two servers

| | Main server | Ops server (new) |
| --- | --- | --- |
| Provider | DTR Hosting reselling OVH, Roubaix, France | Oracle Cloud Always Free, `us-phoenix-1` (Phoenix, USA) |
| Address | 51.254.165.120 (`vps-2374`) | 129.146.4.255 (`oracle-vm`) |
| Size | 6 vCPU, 12 GB, 72 GB disk | 4 OCPU Ampere ARM (`VM.Standard.A1.Flex`), 24 GB, 200 GB disk |
| System | Ubuntu 24.04, Docker Compose | Ubuntu 24.04 aarch64 |
| Sign-in | root, password (owner's SSH) | `ubuntu`, key `~/.ssh/praxis_ops` on the owner's PC, sudo |
| Runs | every tenant, the API, Postgres, Redis, worker | admin.praxisls.com, monitoring, backup copies, the Restore button |

The Oracle account was handed over by Francis Ola (Veritas Technologies, NexHRM) on
3 December 2026. Still to do by the owner: change its email to praxisjbs@gmail.com and
turn on MFA. Oracle may reclaim an Always Free instance that is idle for 7 days (CPU,
network and memory all under 20%); real monitoring and weekly restore tests keep it busy.

DNS for praxisls.com is on Cloudflare. Every record (apex, `admin`, `www`, `smartls`,
`turn`) points straight at the main server, DNS only, not proxied. Moving
admin.praxisls.com is one record.

## The ten decisions

1. **Who can open a backup: the servers and the owner.** One key, held on both servers
   (root-only) and in the owner's Bitwarden. Restores run without the owner present.
   (The owner was offered owner-only public-key encryption, as JBS Praxis HQ uses, and
   chose this.)
2. **How often: every 6 hours** (02:00, 08:00, 14:00 and 20:00 Lagos).
3. **What each backup holds:** every tenant database (`pg_dump -Fc`), the platform
   database, the server settings (`.env`, `ENCRYPTION_KEY`, compose files), and every new
   or changed document (`./data/vault`, chat media), copied once and never re-copied
   unless changed. Each database backup is a complete copy: a restore needs only one.
4. **How long: a ladder.** Every 6-hour copy for 7 days, one a day for 90 days, one a
   month forever. About 36 GB today including documents.
5. **Where: three places, three companies.**
   - Main server: the last 2 nights only, for a quick undo.
   - Ops server: the whole ladder, for a fast restore.
   - Cloud: **Cloudflare R2** with bucket locks (nobody can delete a locked copy, not
     even someone holding the server's key), the whole ladder; **plus Google Drive**
     (praxisjbs@gmail.com, 5 TB plan, 93 GB used) as a second cloud copy "just for safety".
6. **Tested weekly:** every Sunday the ops server restores the latest backup into a
   scratch Postgres, checks every table and row count, and records the result.
7. **Alerts go to:** praxisjbs@gmail.com, tomblakeasaah@gmail.com,
   intelligence@jbspraxis.com, and a push to the admin app on the owner's phone
   (web push, VAPID).
8. **Alert timing: urgent now, the rest at 8am Lagos.** Straight away: the app or a
   server down, a backup failed or late, a disk over 85%, a restore test failed, a new
   fatal error. Repeats at most hourly while it lasts, then an All Clear. Everything
   else goes in one 8am summary.
9. **If the main server dies: a one-button stand-in.** The ops server keeps a ready
   copy. The owner gets the alert, presses Restore in the admin console, and Praxis LS
   comes up on the ops server from the latest backup, with praxisls.com switched to it
   through Cloudflare. Later, a second path: provision a rented replacement and restore
   there. Both paths stay available.
10. **Order: backups first,** then monitoring, then moving admin.praxisls.com, then the
    stand-in.

## Cost

| | Monthly |
| --- | --- |
| Ops server (Oracle Always Free) | 0 |
| Cloudflare R2, about 36 GB today (10 GB free, then 0.015 USD per GB) | under 1 USD |
| Google Drive (already paid 5 TB plan) | 0 extra |

R2 downloads are free, so restores cost nothing. Cloudflare asks for a card to turn R2
on and bills monthly in arrears; there is nothing to preload.

## The PRs

**PR 1: backups off the server.**
- An encrypted backup set every 6 hours, as in decisions 1 to 4, including the platform
  database and server settings.
- Copied to the ops server, to R2 (S3 driver, bucket locks), and to Google Drive (rclone,
  a small Google Cloud project of its own, `drive.file` scope, published "In production").
- The ladder applied in every place. Main server keeps 2 nights.
- The weekly restore test on the ops server.
- `backup.failed`, `backup.stale` and `restore.test.failed` actually raised, by email.
- The Backups screen in the console shows every place, the last good copy and the last
  test.
- Fix in passing: `scripts/deploy.sh` `announce` sends email, not only a webhook.

**PR 2: monitoring.** Built from MyCity's `system_health` (praxisjbs/mycity-app),
adapted to Docker and to many tenants:
- Status checks.
- Performance: availability, response time, failed requests and requests per minute
  against targets, plus CPU, memory and disk split by service, with "Full In" for the disk.
- Faults, from the existing Error Center.
- The 8am summary and the urgent alerts of decision 8, to every recipient in decision 7,
  including push.
- Outside watching: the ops server checks the main server every minute; a GitHub
  Actions probe checks both servers every 10 minutes, so a dead ops server is noticed too.

**PR 3: move admin.praxisls.com to the ops server.** The console and a small watch
service run there. Tenant screens still talk to the main API; the Status, Backups and
Restore screens work even when the main server is down. Then switch the one Cloudflare
record.

**PR 4: the stand-in.** The Restore button that brings Praxis LS up on the ops server
and switches DNS, with a written runbook and a timed drill.

## Housekeeping (owner's go-ahead needed for each)

- Restart Docker on the main server (about a minute offline). It frees about 12 GB of
  build cache that still holds 42 old database dumps, and unsticks the 3.7 GB system
  journal.
- Remove Francis's set-up key (RSA, `SHA256:NZrAQO15...`) from `ubuntu`, `opc` and
  `root` on the ops server, and his VS Code leftovers (about 3 GB).
- Oracle account email and MFA; a 1 USD budget alert on Oracle and a billing alert on
  Cloudflare.
- Turn R2 on in Cloudflare (owner adds the card), then create the bucket and a key that
  can only touch it.

## Earlier decisions this touches

- **D6** (offsite, independent provider, key held by Praxis): met. R2 and Drive are
  independent of OVH, and the key is in Praxis's Bitwarden.
- **WS-B1** (write-once storage): met by R2 bucket locks. Google Drive cannot lock, which
  is why it is the second cloud copy and not the only one.
- **WS-U1** (external prober and status page): the prober is PR 2; a public status page
  is not planned yet.
- **D4** (24-hour recovery point, 1-hour tenant restore): improved to 6 hours.

## PR 1 as built (3 December 2026)

What changed from the brief above, and why. Everything else is as written.

- **The ops server pulls; nothing pushes to it.** The main server holds no
  credential for the ops server, so whoever takes the main server cannot reach
  the copies kept there. The ops server's agent (`ops-server/backup-agent/`)
  calls `/api/platform/backup-agent/*` over HTTPS every 30 minutes with a token
  derived from the backup key, which both servers already hold. Only encrypted
  files named by a set row can be fetched.
- **Google Drive is written from the ops server**, not the main server: rclone
  lives there, its Google token never touches the main server, and the Drive
  ladder is applied to Drive's own listing (copy, never sync, so an emptied disk
  cannot empty Drive).
- **Encryption is `age`** (X25519). The key is an `AGE-SECRET-KEY-1…` line; anyone
  holding it can open a set with the standard `age` tool and no Praxis code.
- **Layout everywhere:** `sets/<tier>/<id>/` (`platform.dump.age`,
  `tenants/<slug>.dump.age`, `settings.tar.age`, `globals.sql.age`,
  `manifest.json.age`) and `documents/docs-<id>.tar.age`. The tier (`6h`,
  `daily`, `monthly`) is fixed when a set is made, so R2 bucket locks can be set
  per prefix and every place applies the same ladder
  (`src/services/platform/backup-ladder.js`, copied beside the agent).
- **Documents are copied once,** in slices of at most 2 GB per set
  (`BACKUP_DOCUMENTS_CHUNK_MB`), so the first sets after deploy carry the existing
  documents a slice at a time and this server's disk never holds more than one
  slice waiting. Chunks are never laddered away.
- **Row counts are exact:** each database is counted inside the snapshot
  `pg_dump --snapshot` then dumps, and the Sunday test demands equal counts.
- **The old layout goes once the new one has taken over:** the unencrypted
  `./data/backups/pg/` and `./data/backups/objects/` are removed only after a set
  and every document chunk are held off the main server.
- **Alerts:** `backup.failed` (a set failed or is incomplete, or the cloud copy
  failed), `backup.stale` (no set for 8 hours, or a place is behind) and
  `restore.test.failed` (failed, or none for 8 days) email every address in
  Integrations → Ops alerts, one message each, at most hourly per problem.
  Migration 0125 seeds the three addresses of decision 7 when none is set.
  `deploy.sh` `announce` emails a failed or aborted deploy.
- **Email from the ops server** goes through the one shared file
  `/opt/praxis-ops/alerts.env` (also read by the monitoring watcher), and only
  for what the main server cannot send: backups not collected for about 90
  minutes, and a failed restore test it could not report. Nothing is sent while
  `SMTP_PASS` is empty; a refused password stops sending until it changes (the
  mail host bans an address after repeated failed sign-ins).
- **Dry run on the ops server, 3 December 2026:** a throwaway copy of the main
  side (its own Postgres with a sample organisation, an S3 stand-in for R2, a
  throwaway key) made 10 sets at simulated times. Tiers came out right; the
  cloud and the ops server each removed exactly the three sets the ladder
  should; the agent verified every checksum; a changed and a new document went
  in a 2-file chunk; the restore test restored both databases and matched all
  51 tables. It found two bugs, both fixed in this PR: a fast producer's output
  could be lost (an empty settings archive, caught by the restore test), and the
  agent re-downloaded sets its ladder had just removed.

### What the owner does for PR 1

1. **Bitwarden.** Open `Desktop\praxis-backup-key.txt`, copy all of it into a new
   Bitwarden secure note named "Praxis LS backup key". Its public half is
   `age1hwzvpg0klrqd642dy4jznsxcfuwp2e0q8tz56yr8f7ewxax6nszssardp5`.
2. **After this PR is deployed:** Console → Integrations → Backup Storage →
   Encryption Key: paste the `AGE-SECRET-KEY-1…` line, Save, then Test. The test
   shows the public half; it must match the line above. Then delete the Desktop
   file and empty the Recycle Bin. (The ops server already holds the key.)
3. **Cloudflare R2:** add the card to turn R2 on. Then the bucket
   (`praxis-ls-backups`), bucket lock rules (`sets/6h/` 7 days, `sets/daily/` 90
   days, `sets/monthly/` and `documents/` indefinite) and an API token limited to
   that bucket (Object Read & Write). Enter in Integrations → Backup Storage:
   Cloud Bucket, Endpoint `https://<account id>.r2.cloudflarestorage.com`,
   Region `auto`, Access Key, Secret Key. Save, then Test.
4. **Google Drive:** one Google sign-in as praxisjbs@gmail.com when asked, to
   let the backup app (our own Google Cloud OAuth client, `drive.file` scope)
   write its own folder. The token goes straight to the ops server.
5. **Check** Integrations → Ops alerts lists the three addresses, and that Mail
   fallback is set (its Test sends one message to each address).
