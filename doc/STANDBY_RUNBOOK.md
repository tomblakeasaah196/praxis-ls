# Standby runbook: switching over, and back

What happens when the main server fails, how long it takes, and how to act by hand.
How the live copy itself is kept is `doc/STANDBY.md`. Addresses, accounts and keys
are not in this public repository.

## 1. The promise, and how the design meets it

| Promised to customers | How it is met | Margin |
| --- | --- | --- |
| 99.9% a month (43 minutes) | Only a failure of the main server costs time, and a switch costs at most the times below | One failure a month fits |
| Back within **15 minutes** by day (07:00 to 19:00 Lagos) | Detection up to 2 min, then the 10-minute hold-off, then the switch (measured in the drill, section 8) | See section 8 |
| Back within **25 minutes** at night | The same with a 20-minute hold-off | See section 8 |
| At most **1 minute** of entered data at risk | The copy runs a second or two behind (measured every 10 seconds, end to end); an email if it falls 60 seconds behind for 3 minutes | About 58 seconds |

"Switch Now" (an email link or the console) skips the hold-off entirely.

## 2. Who decides: the standby agent on the ops server

It runs every 10 seconds (`ops-server/standby/agent/`, rules in `controller.js`,
pinned by `tests/unit/standby-switch.test.js`).

### Two independent observers

1. **The outside watcher** on the ops server checks the main server **directly**
   every minute: its app at its own address, with its own certificate, not through
   any name that Cloudflare carries.
2. **Cloudflare**, asked through its proxy every minute. A 521 to 524 is Cloudflare's
   own network saying it cannot reach the main server; a 502 to 504 is the main
   server's web server saying the app is not there. If the ops server cannot reach
   Cloudflare at all, that proves nothing about the main server (the ops server is
   the one cut off), so it never counts as "down".

Both must say down. One alone never starts anything.

### The hold-off

A provider restart can take 4 to 5 minutes, so the agent waits: **10 minutes** from
07:00 to 19:00 Lagos, **20 minutes** otherwise. It emails (and pushes to the admin
app) at the start and every 5 minutes with the countdown and a one-time **Switch
now** link. If either observer says the main server answers again, it emails
"Main server back: no switch needed" and stops. At the end, if both still say down,
it switches.

Automatic switching is **armed** only when the addresses already go through
Cloudflare's proxy to one of the two servers, the Cloudflare key is saved, and the
ops server holds its certificate. Ops Server shows "Armed" or "Manual Only" and why.

## 3. The switch over

In order, each step timed and kept in the history (Ops Server, Last Switch):

1. **The main server is told to stand down.** The agent writes a signed note,
   "the standby is in charge" (`src/services/platform/standby/role.js`), served at
   `/watch/role` on the ops server. The main server's API, worker, uptime probe and
   migrations read it every few seconds and stay **dormant** while it says so: no
   database connection, no jobs, 503 to every request. A main server that comes
   back after the switch therefore never takes writes or sends emails twice.
2. **If the main server still answers** (a drill, or Switch Now while it limps):
   its app stops writing, its last rows reach the copy (a heartbeat through each
   database), and every table is counted on both servers. Any difference stops the
   switch. Nothing is lost.
3. **The copy becomes the database**: the subscriptions stop, schema changes still
   waiting are applied, every sequence is set exactly past its column.
4. **The app on the ops server restarts as a normal server**, with the worker.
5. **The ops server's web server routes the tenant addresses to it**
   (`standby-route.caddy`).
6. **Cloudflare moves the addresses**: the proxied A records pointing at the main
   server now point at the ops server. Only those; DNS-only records (the admin
   console, the call relays, mail) are never touched. Users keep the same
   addresses and stay signed in (their sessions are in the copied databases).

What is not carried: jobs waiting in the main server's queue at the moment it died
(the next run of each recurring job picks up), and data entered in the last second
or two before an unplanned failure.

## 4. Standing in, and the switch back

When the main server answers again (its database reachable through the tunnel):

1. **Its databases are rebuilt as copies of the ops server's.** Its own stale
   databases are renamed aside, `<name>__before_<time>`, never dropped: they may
   hold the last second of writes from before the failure. Delete them once the
   owner agrees nothing in them is needed.
2. **When it has been back 30 minutes and holds everything** entered on the
   standby, the switch back is booked for the next quiet time (22:00 to 05:00
   Lagos; within the window, 15 minutes ahead), with an email when booked and 30
   minutes before. Switch Back Now does it sooner.
3. **The switch back**: the ops server shows a "saving" page; its app and worker
   stop; one last heartbeat proves the main server has every row; every table is
   counted on both servers (any difference: nothing is switched, the standby serves
   again, and an urgent email says why); the main server's sequences are set; the
   ops server subscribes to the main server again from that exact point (no fresh
   copy); the note says "the main server is in charge"; its dormant processes
   restart for real; once its app answers, Cloudflare moves the addresses back; an
   email reports the pause and the counts.
4. **Files written while standing in.** Until documents live in object storage
   (`STORAGE_DRIVER=s3`, section 9), an upload, generated PDF, signature or
   attachment written on the ops server lands on ITS disk and is not on the main
   server after the switch back. Before the switch back, list them and copy them
   to the same paths on the main server, with checksums:

   ```
   # on the ops server
   sudo find /opt/praxis-ops/standby/appdata /opt/praxis-ops/standby/appmedia      /opt/praxis-ops/standby/appuploads -type f -newermt '<stand-in start, UTC>'
   ```

   `appdata` is the main server's `./data` (documents in `./data/vault`),
   `appmedia` its `./media`, `appuploads` its `./uploads`. First drill (4 Dec 2026):
   none. With documents in object storage both servers read the same bucket and
   this step goes away.

## 5. Never two writers

| Risk | What stops it |
| --- | --- |
| The main server comes back after the switch and serves | The signed note: its API, worker, probe and migrations stay dormant, from their first second (the last note is also kept on its disk, in case the ops server cannot be reached at that moment) |
| A deploy reaches the main server during a stand-in | `migrate` runs `scripts/ops/standby-role.js --require-active` first and fails, so the Deploy stops before anything changes |
| Someone writes to the copy before it takes over | Its app's connections are read-only (`PGOPTIONS`); its worker does not run |
| A switch back with rows missing on the main server | Exact counts of every table on both sides first; any difference and nothing is switched |
| Switching back to a main server that never caught up | The switch back waits for "in step" (a heartbeat round trip) |

## 6. Doing it by hand

On the ops server (`ssh ubuntu@<ops server>`):

```
sudo docker exec praxis-standby-agent node agent.js status          # everything it last saw
sudo docker exec praxis-standby-agent node agent.js switch-now      # switch over (planned if the main server answers)
sudo docker exec praxis-standby-agent node agent.js switch-back-now # switch back, once the main server holds everything
sudo docker exec praxis-standby-agent node agent.js return-status   # how far the main server is behind
sudo docker exec praxis-standby-agent node agent.js verify          # exact row counts, both servers
sudo docker logs -f praxis-standby-agent                            # what it is doing
```

In the admin console: **Ops Server**, card **Switch Over** (needs `ops.restore`).
During a hold-off, the email's **Switch now** link works once, until the switch, on
a device that has signed in to the console before.

If the ops server itself is gone for good and the main server must serve again
(EMERGENCY ONLY, never while the standby serves users):

```
cd /root/praxis-ls && docker compose run --rm api node scripts/ops/standby-role.js --take-over
docker compose restart api api-standby worker uptime-probe
```

## 7. If a switch stops half way

The agent never tries again on its own after a failed switch; it emails "URGENT"
and waits for a person.

- **Over, stopped before step 3** (counts differed, the main server's last rows
  did not arrive): the agent hands the note straight back, so the main server
  serves again within seconds. If it ever did not, `node agent.js release-main`
  does it (refused once the ops server has taken over).
- **Over, stopped after step 3**: the ops server holds the data. Finish by hand:
  check `status`, move the Cloudflare records to the ops server in the dashboard if
  step 6 did not run, check the web server route (`/opt/praxis-ops/edge/local/standby-route.caddy`).
- **Back, stopped**: the ops server serves again by itself (it restarts its app and
  route). Read the email for why; most often a count differed, which means a row
  reached one side only: compare with `verify`, then try again.

## 8. Measured

The drill switches over and back on purpose, at a quiet hour, with the main server
healthy (so the switch over is the planned kind, counts compared). Monthly drills
(first Sunday, 02:00 Lagos) are switched on with
`node agent.js drills on` only after the owner approves the first one; each sends
its report by email.

| Drill | Switch over | Switch back ("saving" pause) | Rows lost |
| --- | --- | --- | --- |
| First drill, 4 Dec 2026, 08:59 UTC (owner's go) | 44.7 s | 67.4 s | 0 (counts equal on all 1,741 tables, both ways; 0 files written while standing in) |

**First drill, step by step** (the agent's own timings):

| Switch over | s | Switch back | s |
| --- | --- | --- | --- |
| Main told to stand down | 0.0 | "Saving" page shown | 0.1 |
| Main's app stopped writing | 13.8 | Writes stopped on the ops server | 10.2 |
| Every row of main on the ops server | 18.0 | Main has every row | 13.1 |
| Row counts equal on 1,741 tables | 26.1 | Row counts equal on 1,741 tables | 23.3 |
| Copies stopped, sequences set | 26.3 | Main holds the data; the ops server copies it again | 39.0 |
| Ops app answering as the active server | 42.2 | Main told to serve | 50.6 |
| Cloudflare addresses moved | 44.7 | Main's app answering | 66.5 |
| | | Cloudflare addresses moved back | 67.3 |

**What users saw** (praxisls.com asked once a second from outside): the switch
back left them without the app for 89 s, the 67 s pause plus about 22 s while
Cloudflare's machines took up the move; a few of them still sent requests to the
ops server, which answered "not served from this server", for another 50 s. The
switch over would have been the same shape, but a defect (below) made the ops app
stand down too, for 5 minutes, until it was fixed by hand.

**What the first drill found, all fixed (#718, #719):**

- The copy's app inherited `STANDBY_ROLE_URL` from main's settings and stood down
  with the main server: 09:00 to 09:05 UTC, every user saw "dormant".
- The ops agents' alert emails were refused (`MAIL FROM` with a display name).
- The way back's schema load ran one statement per round trip across the
  Atlantic and the 15-minute limit cut it; now batches of 250 (52 s for
  tenant_acme). A retried way back could not set main's database aside.
- Main's `standby-link` had never been started, and main's Postgres copied back
  with 4 workers (one table at a time); now 16, and every deploy starts the link.
- The tenant backups could not dump `praxis_standby` (the 07:00 set left both
  tenants out); the publisher grants read access.
- A stand-in reported no disk, memory or processor (no host-stats mount), and the
  daily call check called the switch a queue failure.

Still to improve: the lagging Cloudflare machines after a move. The server being
left could pass requests on to the other one for a few minutes instead of
answering "not served".

## 9. Setup for the switch (once)

1. **The Cloudflare key**, created by the owner: My Profile, API Tokens, "Edit zone
   DNS", zone praxisls.com only. Pasted in the console: Integrations, **Standby
   Switch**, then Test.
2. **The ops server's certificate** for `*.praxisls.com`: the agent gets it by itself
   from Let's Encrypt with that key (DNS proof, like the main server's), within a
   minute of the key being saved.
3. **The addresses through Cloudflare's proxy** (with the owner's OK at that moment):
   first a Configuration Rule keeping SSL **Full** for `webmail.praxisls.com` (it is
   already proxied, and the mail host's certificate carries its provider's name, so
   strict would answer 526); then the zone's SSL/TLS mode **Full (strict)**; the main
   server's nginx trusts Cloudflare's addresses for the visitor's real address
   (`CF-Connecting-IP`); then the apex and the wildcard record switched to proxied.
   TURN, mail and the admin console stay DNS only. Every name that must reach the
   main server by something other than a web page, or must never follow a switch,
   gets its OWN DNS-only record first, because the proxied wildcard would otherwise
   answer for it: `turn.praxisls.com` (the call relay) and
   `main-server.praxisls.com` (the backup agent and the standby agent read the main
   server through it, so backup sets never cross Cloudflare and never point at the
   ops server during a switch). The deploy reaches the main server by its address
   (`DEPLOY_HOST`), since SSH does not pass the proxy. Done 4 Dec 2026, 07:57 UTC.
4. **Tenants' own domains** live in their own Cloudflare zone, which the key cannot
   edit. Each is a proxied CNAME to the apex `praxisls.com`, so it follows whatever
   the apex points at. Its zone stays SSL **Full** (not strict): both servers answer
   it with a certificate that does not carry its name (the main server the
   praxisls.com one, the ops server its web server's internal one). The ops server
   reads the list from the copy (`platform.subdomain`, `is_custom_domain`), so a
   new one needs no change here. smartlsgroup.com and www since 4 Dec 2026.
5. **The way back**: the main server's `standby-link` (compose profile `standby`)
   runs, so after a switch its Postgres can copy back from the ops server. Every
   deploy starts it when `STANDBY_OPS_HOST` and `/etc/praxis/standby-link/link_key`
   are there (`scripts/deploy.sh`); by hand:
   `docker compose --profile standby up -d standby-link`, then
   `docker exec <postgres> pg_isready -h standby-link -p 5433`.
   Its Postgres copies back with up to 16 workers (`ALTER SYSTEM SET
   max_worker_processes = 24`, `max_logical_replication_workers = 16`,
   `max_sync_workers_per_subscription = 4`, then a restart; done 4 Dec 2026). With
   the default 4, three subscriptions leave room to copy one table at a time, and
   the way back takes over an hour.
6. **The main server reads the note**: `STANDBY_ROLE_URL=https://admin.praxisls.com/watch/role`
   in its `.env`, then a deploy.
7. **The first drill**, on the owner's go; the numbers go in section 8.
