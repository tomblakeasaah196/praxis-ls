# admin.praxisls.com on the ops server

PR 3 of the operations platform (`doc/OPS_PLATFORM_PLAN.md`). The Praxis-side admin
console moves from the main server to the ops server, so the owner can still see
whether the main server is up and which backups are held when the main server is the
thing that is down. PR 4 adds the Restore button to the same place.

Addresses, accounts and keys are not in this public repository. The ops server's address
is the GitHub secret `OPS_SERVER_HOST` and is in the owner's password manager.

## 1. What runs where

| | Main server (OVH) | Ops server (Oracle, Phoenix, ARM) |
| --- | --- | --- |
| The platform API (`/api/platform`) and its live feed | yes, as before | no |
| The console's files | yes, a fallback copy (same origin) | yes, the copy admin.praxisls.com serves after the move |
| Web server | nginx | Caddy (`ops-server/edge/`), ports 80 and 443 |
| Watch service (`/watch/`) | no | yes (`ops-server/watch/watch.js`) |
| Outside watcher, backup agent | no | yes (PR 2, PR 1), now deployed by the same workflow |

### Why the console calls the main server directly

The console built for the ops server has `VITE_PLATFORM_API_BASE=https://praxisls.com/api/platform`
baked in at build time. It does not pass API calls through the ops server, for three reasons:

1. **Speed.** The ops server is in Phoenix and the main server in France: 160 ms between
   them, measured on 3 Dec 2026. A pass-through would add that, plus a second TLS hop, to
   every click from Lagos or Douala.
2. **Real addresses.** Through a pass-through, every admin would reach the main server
   from the ops server's address, so the login rate limits and the audit trail would see
   one visitor.
3. **It would not help in an outage.** When the main server is down, a pass-through has
   nothing to pass to.

No CORS change was needed: `admin.praxisls.com` is a subdomain of `APP_BASE_DOMAIN`, which
the API and its socket already allow. The console carries only a Bearer token, no
cookies. The ops server's Content-Security-Policy allows `connect-src` to exactly
`https://praxisls.com` and `wss://praxisls.com`.

### The "API Endpoint" box is gone

The login page used to have an "API Endpoint" box whose value was saved in the browser, so
anyone at the keyboard could point the console, and the password typed next, at another
server. It is removed, and so is the saved value (`praxis_pc_apibase`), which on an
already-used device would otherwise have sent calls to the ops server after the move. The
address is now a build-time setting only. This closes the "hide API box" part of the
earlier proposed task "staff invites, two-step sign-in, hide API box"; staff invites and
two-step sign-in remain open.

## 2. When the main server is down

| Screen | What it shows |
| --- | --- |
| **Ops Server** (Monitoring) | Is the main server up (the outside watcher's checks, every minute), the backups held on the ops server, the last weekly restore test, and the place for Restore (switched off until PR 4) |
| **Status** | The same "Is the main server up?" panel, under a red line saying the main server is not answering |
| **Backups** | The same backups and restore-test panels, under the same line |
| Every other screen | A red line across the top: "The main server is not answering, so this screen cannot load", with a link to Ops Server, and the screen's own error. Never a blank page |
| Login | "The main server is not answering", with a link to Ops Server when this device holds a pass |

An API call that gets no answer at all, or an nginx 502/503/504 page instead of the API's
JSON, is reported as `MAIN_UNREACHABLE` (`platform-console/src/lib/api.ts`). The
session is kept: a device that was signed in stays signed in and its screens come back
when the main server does.

### Getting in without the main server: the watch pass

Signing in needs the main server, so the watch screens take a **pass** instead (owner's
choice, 3 Dec 2026):

- **Every normal sign-in** asks the main server for a pass
  (`GET /api/platform/ops/watch-pass`, needs `ops.read`) and keeps it on the device. It
  lasts **30 days** and is renewed at most once a day while the console is used.
- **Without a pass**, print a **one-time link** on the ops server. It is good for 24 hours
  and works once; opening it gives that device a 7-day pass.

  ```
  ssh ubuntu@<ops server>
  sudo docker exec praxis-watch node watch.js --link "Owner"
  ```

  `--hours 6` shortens it (1 to 72). Send the link only to the person it is for.

A pass is signed with a key **derived from the backup key** (`src/services/platform/watch-pass.js`,
label `praxis-ops-watch:v1`), the same way the backup agent's token is. The main server
signs with the backup key it already holds. The watch service, being reachable from the
internet, is NOT given the backup key: `install-all.sh` derives the pass key on the ops
server at each deploy into `/opt/praxis-ops/edge/secrets/watch.key` (0400, owned by the
watch service's user), and that file is all it mounts. A pass cannot sign anyone in to the
main server, carries `ops.read` only, and cannot change anything. Signing out deletes it
from the device.

Limits worth knowing:

- **Withdrawing a pass** (a lost phone, someone who left): on the ops server,

  ```
  sudo docker exec praxis-watch node watch.js --revoke person@example.com
  sudo docker exec praxis-watch node watch.js --revoke all
  ```

  Every pass that person (or everyone) was issued before that moment is refused; they
  sign in again while the main server is up for a new one. Deactivating a person in the
  console stops them getting a new pass but does not reach the ops server by itself, so
  withdraw it there too. Changing the backup key also ends every pass at the next deploy.
- The main server issues no pass until the backup key is entered in Integrations; until
  then only a printed link works.
- **Before PR 4 gives Restore any power**, it needs: a check stronger than a 30-day pass
  for the Restore action itself, and withdrawals that reach the ops server without
  someone typing them (deactivations on the main server copied across while it is up).

### The watch service

`ops-server/watch/watch.js`, plain Node 20 with no packages, in the container
`praxis-watch`. It reads, read-only, what the ops server already writes:

| Read | From |
| --- | --- |
| The outside watcher's last minute | `/opt/praxis-ops/monitoring/state/status.json` |
| The backup agent's notes (restore test, failed pulls) | `/opt/praxis-ops/backups/state/state.json` |
| The backup sets and document copies held | `/opt/praxis-ops/backups/data/` |
| The pass key (derived from the backup key at deploy), only to check passes | `/opt/praxis-ops/edge/secrets/watch.key` |

It runs as user and group 2470, not root. `install-all.sh` gives that group read access to
the backup folders (the sets are encrypted; the restore test's working folder and its key
file stay root-only), and nothing else.

| Path | |
| --- | --- |
| `GET /watch/health` | 204 while the outside watcher is still writing, 503 when it has stopped. No sign-in, no body. Also answered on port 80 by address, for the GitHub probe ("Ops Watcher") |
| `GET /watch/overview` | Everything above, for a valid pass |
| `POST /watch/redeem` | A one-time link in, a 7-day pass out, once per link |

Twenty failed passes or links from one address in 15 minutes are refused for the rest of
the window.

## 3. Deploying the ops server

**Automatic.** `.github/workflows/deploy-ops.yaml` ("Deploy Ops Server") runs after the main
**Deploy** succeeds, so the console that lands on the ops server never calls an API
endpoint the main server does not have yet. It:

1. refuses any commit that `main` does not already contain (`git merge-base
   --is-ancestor`, before any package is installed), then builds the console with the main
   server's API address baked in (and refuses a build without it). The `ops` environment
   only checks the branch the RUN started from; this checks the commit it builds, which
   comes from the dispatch box or from the main server's `/api/health`;
2. packs everything the ops server runs into one archive (`ops-server/deploy/bundle.sh`):
   the console files, Caddy's config, the watch service, the outside watcher and the
   backup agent;
3. in a SEPARATE job that runs no npm and no repository script, pipes it over SSH to the
   deploy key, which on the server is forced to `/usr/local/sbin/praxis-ops-receive`
   (`ops-server/deploy/receive.sh`). That unpacks it into
   `/opt/praxis-ops/releases/<time>/` and runs the bundle's `install-all.sh` as root;
4. checks `http://<ops server>/watch/health` from outside.

`install-all.sh` installs **only the parts whose files changed** since the last deploy, so a
console change does not restart the backup agent in the middle of a pull or the Sunday
restore test. `FORCE=1` reinstalls all of it. A new Caddyfile is validated before it
replaces the working one. The console's files go into a release folder and one link
(`console/current`) is swapped, so a visitor never gets half of one version.

The images of the web server and the watch service are downloaded **first**, before any
part is recreated, one at a time, and a failed download is tried again up to three times
after 5, 10 and 20 seconds (`ops-server/deploy/pull-images.sh`, also used by the outside
watcher's installer): Docker now and then drops one with "unable to lease content", and
the same download works a moment later. When the last try fails too, the run ends red with
Docker's own words. The live copy and the console's files are updated all the same; the web
server and the watch service keep running as they were, and the next run updates them.

**When the main server is down** the Deploy workflow cannot succeed, so run Deploy Ops
Server by hand: Actions, Deploy Ops Server, Run workflow (optionally with a commit).

**By hand from a PC**, the same path:

```
bash ops-server/deploy/bundle.sh /tmp/ops-bundle.tgz
ssh -i <deploy key> praxis-deploy@<ops server> < /tmp/ops-bundle.tgz
```

### The deploy key

Created on 3 Dec 2026 with the owner's OK, and replaced the same day, also with his OK,
when the secrets moved into the protected `ops` environment (GitHub never returns a stored
key, so moving it meant a fresh one). The coordinating session installed the new public
half with `bootstrap.sh`, which removed the old one, so the first key no longer works.
Its private half exists only in the `ops` environment; no copy is kept on a PC. On the server it belongs to the user `praxis-deploy`, whose
`authorized_keys` line is `restrict,command="sudo -n /usr/local/sbin/praxis-ops-receive"`:
no shell, no forwarding, and whatever command is asked for, the receive script runs
instead. `sudo` allows that one script and nothing else.

**What that key is worth.** The receive script runs whatever `install-all.sh` the bundle
carries, as root. So the key cannot open a shell, but anyone who can hand it a bundle owns
the ops server, including the backup key on it. That is why:

- the key and the server's address live in the GitHub environment **`ops`**, which only the
  `main` branch may deploy from (Settings, Environments, ops, Deployment branches);
- the job that holds the key (`deploy`) does not install packages or run repository code;
  the job that does (`build`) never sees the key;
- merging to `main` is the gate: a change to `ops-server/` gets the same review as any
  other.

| Secret (environment `ops`) | |
| --- | --- |
| `OPS_SERVER_HOST` | The ops server's address. A repository-level copy also stays, because the uptime probe (`uptime.yaml`) only checks it and runs outside the environment |
| `OPS_DEPLOY_KEY` | The deploy key's private half |
| `OPS_KNOWN_HOSTS` | The ops server's host key, so a different machine at that address is refused |

To rotate it: make a new ed25519 key, run
`sudo bash ops-server/deploy/bootstrap.sh "<new public key>"` on the ops server (it
replaces the old one), put the private half in `OPS_DEPLOY_KEY`, delete the local copy.

**First install on a new ops server:** copy `ops-server/deploy/` there, run `bootstrap.sh`
with the deploy key's public half, then run the Deploy Ops Server workflow. The backup key
must already be at `/opt/praxis-ops/backups/secrets/backup.key` (`install-all.sh` stops
otherwise, because Docker would create a folder in its place).

## 4. The switch

The owner chose (3 Dec 2026) to move `admin.praxisls.com` directly, without a test name and
without a Cloudflare key on the ops server. The cost is that the certificate can only be
fetched once DNS points at the ops server, so **for about one to two minutes after the
switch, admin.praxisls.com does not open** on a device that already reaches the ops server.

It is not a warning that can be clicked past. The main server sends
`Strict-Transport-Security` with `includeSubDomains`, so every browser that has visited
praxisls.com refuses an untrusted certificate for admin.praxisls.com outright. The
installed app shows its offline page instead. Nothing else is down during the move:
tenants never use the admin host, and the API stays where it is.

A way to have the certificate BEFORE the switch, without a Cloudflare key, is for the main
server to pass `/.well-known/acme-challenge/` for admin.praxisls.com on to the ops server
(Let's Encrypt's check follows the main server's redirect to HTTPS, where the API
answers). It needs the ops server's address in the main server's settings, so it is left
for a later change.

Until the switch, Caddy answers for admin.praxisls.com with its own certificate
(`tls internal`), so the whole site can be checked from a command line:

```
curl -k --resolve admin.praxisls.com:443:<ops server> https://admin.praxisls.com/
curl -k --resolve admin.praxisls.com:443:<ops server> https://admin.praxisls.com/watch/overview   # 401 PASS_REQUIRED
curl http://<ops server>/watch/health                                                              # 204
```

Steps, each only with the owner's OK at that moment:

1. **An hour before:** in Cloudflare, DNS, set the `admin` record's TTL to the lowest
   allowed. Note its current target: that is the way back.
2. **Switch:** change the `admin` record to the ops server's address, **DNS only** (grey
   cloud, as today).
3. **Certificate, straight away:** on the ops server,
   `sudo bash /opt/praxis-ops/tls-mode.sh acme`. Caddy asks Let's Encrypt at once and, if
   Let's Encrypt still sees the old address, retries by itself with a growing pause (its
   retries go to Let's Encrypt's test service first, so they do not use up the limit of 5
   failures an hour). Do not run the command in a loop.
4. **Watch** `sudo docker logs -f praxis-edge` for "certificate obtained successfully",
   and check public resolvers: `nslookup admin.praxisls.com 1.1.1.1`.

   **Roll back if** there is no certificate after **10 minutes**, or if step 5 fails in a
   way that is not fixed in a few minutes: point the record back (below). The main server
   still serves the console and its certificate never left.
5. **Verify:** `https://admin.praxisls.com` opens without a warning; sign in; Overview,
   Organisations and Error Center load (they call the main server); Ops Server shows the
   main server up; `curl -sI https://admin.praxisls.com | grep -i content-security` shows
   the ops server's policy (`connect-src ... https://praxisls.com`). A device with the admin
   app installed shows "New version available": press Update.
6. **Afterwards:** put the TTL back to Auto. The main server keeps serving its fallback copy
   until the owner confirms the move; nothing on it has to change.

Certificates renew by themselves over HTTP from then on.

### Switching back

1. In Cloudflare, point `admin` back at the target noted in step 1.
2. That is all. The main server never stopped serving the console for `admin.praxisls.com`
   (`PLATFORM_CONSOLE_HOST` is unchanged), and its certificate never left. The copy there
   calls its own origin, has no watch service (Ops Server says so), and has no API box
   either.

Leave the ops server's `tls-mode` on `acme`: a renewal attempted while DNS points away
fails quietly and retries, and works again the moment DNS points back.

## 5. Things to know

- **Installed apps.** A console installed before the move keeps running the main
  server's copy until it updates, and that copy calls the API on admin.praxisls.com. The
  ops server answers those calls with `410 CONSOLE_OUTDATED`, "This copy of the console is
  out of date. Reload the page to update it.", rather than with its own index page.
- **One sign-in across windows.** On 3 Dec 2026 the installed app and a browser tab
  renewed the same sign-in at once; the server read the second renewal as a stolen copy
  and ended the session, and every save failed with 401 while the screens still looked
  signed in. Now the console renews under a lock every window shares and reads the newest
  token from storage before each call; the server accepts a second use of the same
  refresh token for 30 seconds (`REFRESH_GRACE_MS` in `src/services/platform/auth.service.js`)
  and gives back the same session; and when a session really ends, every window goes to
  sign-in at once ("Your sign-in expired, please sign in again.") and no call is ever sent
  without a token.
- **Push alerts** keep working: they belong to the address admin.praxisls.com, not to the
  server behind it, and the main server still sends them.
- **The outside watcher's "Admin Console" check** follows the address, so after the move
  it checks the ops server's own console.
- **Images**: Caddy (`caddy:2.8-alpine`) and Node (`node:20-alpine`) are official
  multi-arch images and run on the ARM server unchanged; the backup agent's image is built
  on the server itself.
- **Ports**: only Caddy publishes ports (80, 443 and 443/udp). The watch service, the
  watcher and the backup agent publish none.

## 6. Files

| File | |
| --- | --- |
| `ops-server/edge/conf/Caddyfile` | The web server: console files, `/watch/`, headers, the old-copy answer, health by address |
| `ops-server/edge/docker-compose.yml` | Caddy and the watch service |
| `ops-server/watch/watch.js` | The watch service |
| `src/services/platform/watch-pass.js` | The pass format, run by both servers |
| `ops-server/deploy/bundle.sh`, `receive.sh`, `install-all.sh`, `pull-images.sh`, `bootstrap.sh`, `tls-mode.sh` | Building, receiving and installing a release; the one-time setup; the certificate choice |
| `.github/workflows/deploy-ops.yaml` | Deploy Ops Server |
| `platform-console/src/features/ops/OpsServer.tsx` | The Ops Server screen, and the panels Status and Backups show when the main server is down |
| `platform-console/src/lib/watch-api.ts`, `reachability.ts` | The pass, the watch calls, and "is the main server answering" |
| `tests/unit/ops-watch.test.js` | The pass, the watch service and the bundle's safety rules |
