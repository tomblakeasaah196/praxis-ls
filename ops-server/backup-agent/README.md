# Backups on the ops server

The ops server's half of the Praxis LS backups (`doc/OPS_PLATFORM_PLAN.md`, PR 1).
The main server makes an encrypted backup set every 6 hours; this agent pulls
each set over HTTPS, keeps the whole ladder, copies it on to Google Drive, tests
a restore every Sunday, and reports all of it back to the Backups screen.

## Where things are

| Path on the ops server | What |
| --- | --- |
| `/opt/praxis-ops/backups/docker-compose.yml` | the agent and the scratch Postgres |
| `/opt/praxis-ops/backups/bin/` | `agent.js`, `mail.js`, `backup-ladder.js` and `alert-mail.js` (the same files the main server uses), `Dockerfile` |
| `/opt/praxis-ops/backups/data/sets/<tier>/<id>/` | one backup set: `platform.dump.age`, `tenants/<slug>.dump.age`, `settings.tar.age`, `globals.sql.age`, `manifest.json.age` |
| `/opt/praxis-ops/backups/data/documents/docs-<id>[-legacy].tar.age` | documents first copied in set `<id>`, and old-layout copies archived with it (never removed) |
| `/opt/praxis-ops/backups/secrets/backup.key` | the backup key (root, 600). The same key is in Bitwarden and on the main server |
| `/opt/praxis-ops/backups/secrets/rclone.conf` | Google Drive access (root, 600) |
| `/opt/praxis-ops/backups/state/state.json` | the agent's notes: last report, last restore test |

`<tier>` is `6h`, `daily` or `monthly`, decided on the main server when the set
is made. The ladder keeps `6h` for 7 days, `daily` for 90 days, `monthly` forever.

## Install or update

Copy this directory, `src/services/platform/backup-ladder.js` and
`src/services/platform/alert-mail.js` (the branded email layout) to the ops
server, then `bash install.sh`. It is safe to run again; it keeps the key, the
Drive settings and the data.

## Run it now instead of waiting

```
sudo docker compose -f /opt/praxis-ops/backups/docker-compose.yml run --rm agent --once
sudo docker compose -f /opt/praxis-ops/backups/docker-compose.yml run --rm agent --test-now
```

`--once` pulls, applies the ladder, copies to Drive and reports. `--test-now`
also runs the restore test on the newest set.

## Open a backup by hand

Nothing here needs Praxis code. With the key from Bitwarden saved as `key.txt`:

```
age -d -i key.txt platform.dump.age > platform.dump
pg_restore --no-owner --no-acl -d <empty database> platform.dump
age -d -i key.txt settings.tar.age | tar -t      # .env and the compose files
age -d -i key.txt docs-20261203T0100Z.tar.age | tar -x -C ./vault
```

To rebuild the documents, extract every `documents/docs-*.tar.age` in name
order: a later chunk holds the newer version of a changed document.

## Google Drive

Drive is written with rclone, using a Google Cloud OAuth client of our own with
the `drive.file` scope (rclone can see only the files it created). The remote
is called `gdrive` and the folder is `Praxis LS backups`. To set it up, run
`rclone authorize "drive" "<client id>" "<client secret>"` on a computer with a
browser, sign in with the owner's Google account, and put the result in
`secrets/rclone.conf`:

```
[gdrive]
type = drive
client_id = <client id>
client_secret = <client secret>
scope = drive.file
token = <the JSON rclone authorize printed>
```

The agent copies only what Drive lacks (never a sync: a sync from an emptied
disk would delete Drive's copies) and applies the ladder to Drive's own listing.

## Email from the ops server

The agent emails only what the main server cannot say itself: that it has not
been able to collect backups for 3 tries in a row (about 90 minutes; again every
6 hours while it lasts, then an All Clear), and a failed restore test it could
not report to the main server. Everything else is emailed by the main server.

Mail settings come from the ONE shared file for the ops server,
`/opt/praxis-ops/alerts.env` (root, 600), mounted read-only and read before each
send. While `SMTP_PASS` is empty nothing is sent and nothing is tried. The mail
host bans an address after repeated failed sign-ins, so after 3 failures in a
row a refused password stops all sending until the password in the file
changes, and any other failure waits 5, 15, 60, 180, then 360 minutes
(`mail.js`, the same rule as `src/modules/mail/mail/sync-brake.js`).
