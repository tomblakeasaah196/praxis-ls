# Monitoring: how it works and what to do when it speaks

PR 2 of the operations platform (`doc/OPS_PLATFORM_PLAN.md`, decisions 7 and 8).
Built after the main server's disk filled on 3 December 2026 with nobody told.
Ported from MyCity's hub (its System Health), adapted to Docker and to one
database per organisation.

## The pieces

| Piece | Where it runs | What it does |
| --- | --- | --- |
| Request recorder | every API process (`src/shared/observability/request-stats.js`) | Counts each `/api/` request into `platform.request_stat` (a minute) and `platform.route_stat` (a quarter hour), with latency buckets |
| Process heartbeat | API and worker (`process-beat.js`) | One row per process in `platform.process_beat`, refreshed each minute |
| Scheduler log | worker (`schedule-run.js`, hooked in `jobs/workers.js`) | When each repeating job last ran and whether it worked (`platform.schedule_run`) |
| Capture self test | API and worker (`capture-self-test.js`, on the heartbeat) | Every ten minutes each process sends a test fault through the real capture path, reads it back and undoes it. The result is its `capture-test:` row in `platform.schedule_run`, which Error Capture and the console's Home read |
| Host collector | the `host-stats` container on the main server (`scripts/ops/host-collector.js`) | Reads processor, memory, disk, network and every container's share from the host side. Writes `./data/monitoring/host-stats.json` each minute |
| Sampler | worker, `monitoring:sample` every minute | Turns the collector's file and an API ready check into a `platform.perf_sample` row; hourly records what fills the disk (`platform.disk_use`), with database sizes from Postgres |
| Urgent alerts | worker, after each sample (`monitoring-alerts.service.js`) | App down, disk over target, new fatal fault: email and phone straight away |
| Fault spikes | worker, `monitoring:rollup` every 5 minutes | Marks faults whose last hour is far above their usual rate |
| Morning summary | worker, `monitoring:digest` at 08:00 Lagos | One email and one phone notice with everything else; retried every 5 minutes until about 09:00 if mail fails |
| Outside watcher | the OPS server, `/opt/praxis-ops/monitoring` (`ops/monitoring/watcher/`) | Checks the main server every minute (the app, `/api/health/monitor`, the admin console, the machine) and emails by itself. Docker's health check marks it unhealthy if its minute loop stops |
| GitHub probe | GitHub Actions, every 10 minutes (`.github/workflows/uptime.yaml`) | Checks both machines and `/api/health/monitor`; opens an issue labelled `uptime` when one is down. It cannot see the watcher process yet: PR 3 serves the ops server over HTTPS and adds that check |

### Why the host collector is its own container

A container sees only itself. The worker cannot read the server's memory, the
other containers' processor use, or the size of Docker's images. So `host-stats`
is given the host's view read-only: `network_mode: host`, `/sys/fs/cgroup`,
`/var/lib/docker`, `/var/log` and the data folders. It has no `.env`, no database
access and never touches the Docker socket: each container's compose service is
read from its `config.v2.json`. It is nonetheless TRUSTED code: running as root
with `/var/lib/docker` mounted, it can read every container's configuration,
environment and secrets included; it reads only the compose label. If it stops,
the Host Collector check on Status goes Down within five minutes, Performance
says Not Measured, and after ten minutes "Monitoring cannot see the main
server" is sent.

## The screens (admin console, Monitoring)

- **Status**: the checks (Database, Cache and Sessions, App, Worker, Schedulers,
  Job Backlog, File Storage, Disk, Memory, Host Collector, Backups, Organisations,
  Email, Device Alerts, Error Capture), the tiles Checks Down, Open Faults, New
  Today, Came Back, any urgent alert still on, and Download Brief. Email and
  Device Alerts have a **Send Test** button.
- **Performance**: availability, response time (95th percentile), failed requests
  and requests a minute against targets, over Hour, Day, Week or Month; then
  Processor, Memory and Disk split by service, Full In for the disk, Network,
  Server and the slowest routes. **Edit Targets** changes the targets, including
  the disk level that sends the urgent alert (85% by default). A **Main Server /
  Ops Server** switch at the top (on the console served from the ops server,
  which is admin.praxisls.com) shows the ops server instead: the same Processor,
  Memory, Disk, Network and Server cards, and a Processor and Memory strip in
  place of the app's traffic, which that server does not serve. It reads the
  ops server's watch service, so it loads while the main server is down.
  `?server=ops` opens it directly.
- **Faults**: the Error Center, now with Came Back (a fault marked fixed that
  fired again), Spiking, Today, People affected and the organisation's tag.

## Alerts

| When | What is sent | Repeats | Ends with |
| --- | --- | --- | --- |
| The app fails its ready check two minutes running | Urgent email and phone push | Once a day while it lasts | All clear |
| The disk passes its alert target (85%) | Urgent email and phone push | Once a day while it lasts | All clear |
| Memory over its High target (90%) for 5 minutes running | Urgent email and phone push | Once a day while it lasts | All clear, after 5 minutes under |
| The processor over its High target (85%) for 15 minutes running | Urgent email and phone push | Once a day while it lasts | All clear, after 5 minutes under |
| The same three about the OPS server, and its collector silent for 10 minutes ("Monitoring cannot see the ops server") | Urgent email from the outside watcher, through the ops server's own mail settings and brake | Once a day | All clear |
| The host collector silent for 10 minutes ("Monitoring cannot see the main server": no disk alert is possible meanwhile) | Urgent email and phone push | Once a day while it lasts | All clear |
| An organisation cannot get a database connection: 3 or more refused checkouts (`TenantPoolExhausted` faults) with the last in 5 minutes, still happening after 15 minutes. Named in the alert, which says whether the automatic reset already tried | Urgent email and phone push | Once a day while it lasts | All clear, once 5 minutes pass with none refused |
| An organisation's connections were reset automatically: 5 refused checkouts in a minute while none came back for 30 s, so the api closed that pool (leaked connections included) and opened a fresh one (`TenantPoolReset`). A second reset within 10 minutes restarts the api process | Nothing when it held: it fixed itself, so the 08:00 summary lists it under Fixed Themselves | | |
| The 10 minutes after a deploy (`scripts/ops/post-deploy-watch.sh`): every 30 s, `/api/health/tenants`. Three failures running restart the api, standby first; three more roll back to the previous build (`POST_DEPLOY_ROLLBACK=0` stops at the restart; rollback.sh refuses destructive migrations on its own) | Urgent email for the restart and for the rollback | Never | All clear when the restart cured it |
| The main database does not answer for more than a minute (`DatabaseDown`), or it crashed and restarted itself (`DatabaseCrashed`). A restart that is over within a minute is not listed: people see the connection screen, and it clears by itself | One fault on the list, counted again every 5 minutes while it lasts; the ready check above sends the urgent email | | |
| A fatal fault is seen for the first time | Urgent email and phone push, ONE per fault however many organisations it hit (they are listed). At most 3 a minute; the rest as one "N more" alert, at most hourly | Never | (nothing) |
| The worker inside stops (no sample or worker beat for 5 minutes): `/api/health/monitor` answers 503 | Urgent email from the outside watcher, and a GitHub issue | Once a day | All clear |
| An organisation's database stops answering: `/api/health/tenants` answers 503 (a count, never a name, because it is public) | Urgent email from the outside watcher, and a GitHub issue | Once a day | All clear |
| The main server, app or admin console stops answering (outside watcher) | Urgent email from the ops server | Once a day | All clear |
| Either server stops answering (GitHub probe) | A GitHub issue, which emails the owner. The repository is public, so the issue says only what is down and when | One comment a day | Issue closed |
| Everything else | The 08:00 Lagos summary | Daily | |

Backup failures, late backups and failed restore tests are raised by PR 1. They
keep the same stored state (`platform.monitor_alert`), remind once a day and end in
an All clear that names the backup set that fixed it (see `OPS_BACKUPS.md`).

**The owner's rule for every alert (8 Dec 2026).** One email when a problem
starts, at most ONE reminder a day, one All clear. It holds for every source:
the main server (`monitoring-alerts.track`, `backup-alerts`, `alert-routing.raise`),
the outside watcher, the backup agent, the standby agent and the GitHub probe.
"A day" is 23 hours 55 minutes, so a check that runs once a day never slips to
the next. Why: from 6 Dec the restore test failed on a 64 MB memory limit and an
hourly "Still happening" reached two people by email and as a new bell entry for
two and a half days (55 emails each, 108 bell entries) while the servers were fine.

- **The bell keeps ONE line per problem.** Its reminder and its All clear rewrite
  that line in place (`notifications.alertLine`, keyed by the alert and the time
  the problem began), so it reads "Still happening, 2 days: ..." and then
  "All clear: ...". A new time the problem happens is a new line. The lines the
  hourly reminders left behind are merged once at start and with the daily purge
  (`notifications.mergeAlertRepeats`); nothing but monitoring's own alert lines is
  ever touched. A fault escalation keeps one line per fault the same way.
- **Only what needs action reaches the inbox.** A `notify` event raised without
  a memory of its own (the calls check, a soft plan limit) is kept for the 08:00
  summary (`monitoring-alerts.note`); webhooks still receive it. A `page` event
  without a memory is emailed at most once a day for the same words, numbers
  ignored (`alert-routing.toldToday`); a send that reached nobody is tried again.
- **What fixes itself is not emailed.** A problem with a hold (a copy that catches
  up within 4 hours, Drive refusing uploads for under 6 hours, a connection pool
  that reset itself within 15 minutes) is noted when it starts and told only if it
  outlasts its hold, counted from when it began. One that ends first is listed in
  the 08:00 summary under **Fixed Themselves**, beside the summary's **Notices**.
- An organisation failing its health checks (RED) is one condition per
  organisation (`tenant.red:<slug>`), not an alert on every 30 minute sweep.

**Recipients.** Email goes through `alert-routing.service.js`, which PR 1 extends
to the recipients configured in Console → Integrations → Ops alerts (and
/opt/praxis-ops/alerts.env on the ops server).
Phone pushes go to every console user who may read Monitoring and has pressed
"Turn on alerts on this device".

## Two servers, one design

The owner's choice on 4 December 2026: watch the ops server "like this", with
a server switch on Performance and the same alerts for both servers. Nothing is
written twice:

| | Main server | Ops server |
| --- | --- | --- |
| Collector | `host-stats` (main `docker-compose.yml`) | `host-stats` in `/opt/praxis-ops/monitoring` |
| Same script | `scripts/ops/host-collector.js` | the same, `HOST_PROFILE=ops`, `HOST_STATS_HISTORY=1` |
| Grouped by | compose service (App, Worker, Database...) | compose project and service: Standby Database Copy, Standby App, Backup Agent, Watcher, Admin Console, Call Relay |
| Disk split into | databases, documents, backups (data/backups and backups/), images (including `/var/lib/containerd`), logs | Backups Held Here, Standby Database Copies, Docker Images (including `/var/lib/containerd`), logs |
| History | `platform.perf_sample` (35 days) | `hoststats/host-history.json`: every minute for 25 hours, every hour for 36 days |
| Shaped by | `src/services/platform/host-perf.js` | the same file, beside the watch service |
| Served by | `GET /api/platform/ops/monitoring/performance` | `GET /watch/performance` (a watch pass) |
| Alerts | `monitoring-alerts.service.js` | `ops/monitoring/watcher/watcher.js` |
| Alert rules and words | `host-perf.js hostConditions` | the same |

**Levels.** Both servers are judged by the targets in Edit Targets.
`/api/health/monitor` carries the six server levels (`server_targets`); the
outside watcher reads them every minute, keeps the last ones while the main
server is down, and writes them into its `status.json` for the watch service.
Before it has ever read them, the defaults apply.

**Memory and processor alerts hold.** The disk alerts on the first reading over
target, as it always has. Memory waits 5 minutes and the processor 15, and each
clears only after 5 minutes under target: an image build or the Sunday restore
test runs the processor flat out for a while, and that is work, not trouble.
A missing minute breaks a run.

```
# signed in to the ops server: the collector and its last reading
sudo docker compose -f /opt/praxis-ops/monitoring/docker-compose.yml logs --tail=20 host-stats
sudo cat /opt/praxis-ops/monitoring/hoststats/host-stats.json
```

## The outside watcher (ops server)

```
# signed in to the ops server:
sudo docker compose -f /opt/praxis-ops/monitoring/docker-compose.yml logs --tail=50 watcher
sudo cat /opt/praxis-ops/monitoring/state/status.json
```

**Mail settings** are `/opt/praxis-ops/alerts.env`, the ONE mail file every
ops-server component reads (root only, mode 600, never in git): `SMTP_HOST`,
`SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `ALERT_TO`.
While `SMTP_PASS` is empty, mail is "not configured": nothing is attempted and the
GitHub probe's issue is the only alert. The password is typed into the server by
the owner, never into a chat. Then:

```
sudo docker compose -f /opt/praxis-ops/monitoring/docker-compose.yml up -d --force-recreate
sudo docker compose -f /opt/praxis-ops/monitoring/docker-compose.yml run --rm watcher node watcher.js --test
```

**What the mail looks like.** Every email Praxis LS sends its own people about
the platform (urgent alerts, notices, All Clears, the 8am summary, backup and
restore-test failures, fault alerts, the console's Test, and this watcher's and
the backup agent's own mail) uses ONE branded layout:
`src/services/platform/alert-mail.js`, HTML with a matching plain-text part.
`ops-server/deploy/bundle.sh` copies that file beside the watcher and the backup
agent, so both servers send identical mail; without it they still send, in plain
text. The logo is `platform-console/public/email/praxis-ls-logo.png`, served from
admin.praxisls.com (this server), so it still loads when the main server is down.
Subjects and their `[event]` tags are unchanged. Tenant mail (OTPs, invoices,
notifications) is NOT this layout: it carries each organisation's own branding.

**The mail brake.** The mail host blocks an address after repeated failed
sign-ins (it blocked the main server on 9 Nov 2026). So the watcher makes one
attempt per alert and never retries in a loop. A refused sign-in stops all mail
until the password in the file changes; any other failure waits 5, 15, 60, 180,
then 360 minutes. The GitHub probe still opens its issue meanwhile.

**The GitHub probe** checks the ops server only when the repository secret
`OPS_SERVER_HOST` is set (so its address is not in this public repository).

To update the watcher from the repo: copy `ops/monitoring/watcher/*` to the server
and run `sudo bash install.sh`. It never prints or changes the mail file.

## When something is red

- **Host Collector Down**: `docker compose logs --tail=50 host-stats` on the main
  server. `scripts/deploy.sh` rolls it on every deploy.
- **Worker Down**: `docker compose ps worker`, then its logs. While it is down
  nothing samples or alerts from inside; the outside watcher still does.
- **Schedulers Down**: the minute sampler has not run for 3 minutes. Usually the
  worker or Redis.
- **Disk Degraded or Down**: Performance, Disk card: the parts say what fills it.
  `doc/OPS_PLATFORM_PLAN.md` "Housekeeping" covers Docker's build cache.
- **Job Backlog Degraded**: a queue is not being drained; check the worker.

## Retention

Disk percentages are df's: used / (used + available), so the root reserve
counts as full. Folder sizes are measured hourly at the lowest CPU and I/O
priority. Routes are recorded as declared (`/api/platform/tenants/:slug`), at most
300 distinct routes between two flushes (a flush is once a minute); the rest
count as `(other)`.

`perf_sample`, `request_stat`, `route_stat` and `disk_use`: 35 days.
`error_hour`: 30 days, like `error_event`. Cleared alerts and summaries: 90 days.
Process rows silent for 7 days are removed. All at 02:15 UTC (`monitoring:purge`).

### Organisation connections heal themselves (incident 2026-12-07)

On 7 Dec a request closed while it waited for a database connection left that
connection checked out for good; ten of them filled SmartLS's pool and sign-in
failed for twenty minutes until a person restarted the api. The leak is fixed
in `src/middleware/tenant-context.js`, and three layers now hold whatever leaks
next, with nobody having to act:

1. **The pool resets itself** (`resetPool` in `src/services/tenant/registry.service.js`):
   repeated refused checkouts with nothing coming back closes every connection
   that pool ever opened and starts a fresh one. A second reset inside
   `TENANT_POOL_RESTART_WINDOW_MS` restarts the process, which Docker brings
   back. A connection one request holds for over two minutes is a fault naming
   the route (`TenantConnectionHeld`).
2. **The container healthcheck asks the pools** (`/api/health/tenants?only=exhausted`),
   so `up --wait` in a deploy fails on a build whose pools run out, and
   `docker ps` shows it unhealthy. It ignores an organisation whose own database
   is down, which a restart would not cure.
3. **The post-deploy watch** above, for the first ten minutes of real traffic.
