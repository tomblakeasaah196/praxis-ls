# Error handling

Two rules decide everything in this file:

> **A mutation is never silent.** If server state changed — or was meant to —
> the user is told. Classes A–C below cover reads, teardowns and local storage.
> Class F, mutations, is never quiet.

> **"Don't interrupt the user" and "don't tell engineering" are different
> decisions.** Class D is silent to the user and visible to us. Conflating them
> is what today's `.catch(() => {})` does, and why a background sync could fail
> for every user for a week with no signal at all.

The rest of the document is the classification these rules produce.

## The taxonomy

Every catch block, `.catch()` and swallowed rejection in the client belongs to
exactly one of these classes. The **marker** column is what a reviewer looks
for to know a silent catch was deliberate — the lint rule (§Enforcement below)
refuses any silent catch without one.

| Class                          | Definition                                                                                | Toast                        | Report                   | Marker                               |
| ------------------------------ | ----------------------------------------------------------------------------------------- | ---------------------------- | ------------------------ | ------------------------------------ |
| **A · Storage**                | `localStorage` / `sessionStorage` write or read that fails on quota or private mode       | none                         | none                     | `/* @silent:storage */`              |
| **B · Parse fallback**         | Non-JSON body, malformed cache entry, unparseable draft — a defined fallback exists       | none                         | none                     | `/* @silent:parse */`                |
| **C · Teardown**               | Closing a socket/connection already gone; the original error is the useful one            | none                         | none                     | `/* @silent:teardown */`             |
| **D · Best-effort background** | Fire-and-forget the user did not initiate: read receipts, push cleanup, telemetry         | none                         | **`notice`**             | `onError: "notice"`                  |
| **E · Degraded read**          | A read that failed where partial UI is acceptable — but the user must see the degradation | inline note                  | **`notice`**             | `onError: "notice"` + visible marker |
| **F · Mutation**               | Anything that changes server state                                                        | **always**                   | `warning`+ if unexpected | never silent                         |
| **G · Config**                 | A prerequisite is unset (SMTP, API key, geofence policy)                                  | **callout with fix-it link** | **never**                | `CONFIG_MISSING` (424)               |

### Worked examples from the code

| Site                                                                          | Class | Action                           |
| ----------------------------------------------------------------------------- | ----- | -------------------------------- |
| `api-client.ts:378` `/* non-JSON body — keep the status text */`              | B     | Correct; mark `@silent:parse`    |
| `form-draft.ts:166` `/* still full; the draft is lost but the form is not */` | A     | Correct; mark `@silent:storage`  |
| `nav-access-cache.ts:92` `/* private mode … falls back to the skeleton */`    | A     | Correct; mark `@silent:storage`  |
| `mail-idle.js:81` `try { await imap.logout(); } catch { /* noop */ }`         | C     | Correct; mark `@silent:teardown` |
| `mail.tsx:49` `markThreadRead(id).catch(() => {})`                            | D     | `onError: "notice"`              |
| `turn.tsx:516,534` AI feedback ping                                           | D     | `onError: "notice"`              |
| `push-opt-in.tsx:87` subscription cleanup                                     | D     | `onError: "notice"`              |
| `invoices.tsx:42` name resolution best-effort                                 | E     | `notice` + show ids unresolved   |
| `masterdata-api.ts:978` `listSalesTaxCodes`                                   | **F** | Fixed in this PR (B1)            |
| `new-account-modal.tsx:135` `/* soft */`                                      | **F** | Fixed in this PR (B2)            |
| `clock-punch.tsx:54` location fix                                             | **G** | Fixed in this PR (B3)            |

## The mutation envelope

Successful mutations return one of:

```json
{ "ok": true, "changed": true,  "data": { "…": "…" } }
{ "ok": true, "changed": false, "message": "Session was already revoked" }
```

`ok:false` is never returned — failures throw and are handled by
`middleware/error-handler.js`. `changed` answers _"did server state actually
move?"_ — `changed:false` is the case that made the session-kill bug look like
nothing happened: the second click to revoke an already-revoked session
succeeds with a 200 whose body says the row was unchanged. The client renders
that as _"That session was already revoked"_, not silence.

**Why not 409.** An already-revoked session is not a conflict, and the server
comment says so correctly. Making idempotent success a 4xx would break the
offline outbox at `client/src/lib/outbox.ts` — it replays writes that failed
offline, and a replayed successful kill would then surface as an error for an
operation that worked. Genuine conflicts (stale-record edit, double-post) keep
409; idempotent no-ops keep 200 with `changed:false`.

**Rollout.** PR1 adds a `withResult()` helper in `src/shared/crud/` and
applies it to the ~25 action endpoints (`/kill`, `/revoke-all`, `/approve`,
`/transition`, `/post`, `/purge`, `/supersede`, `/regularize`). `useAction`
treats a **missing envelope** as `changed:true` so the ~466 mutation routes
not yet converted still work. A later PR converts the rest and flips the
default.

## Client — `useAction`

```ts
const revoke = useAction(
  (id: string) => tenant(`/sessions/${id}/kill`, { method: "POST" }),
  {
    success: "Session revoked",
    idle: "That session was already revoked",
    onSuccess: () => {
      mine.reload();
      all.reload();
    },
  },
);
```

This is the mutation shape. Five lines, correct in every branch — the
`try/catch/setError`/no-toast/no-idle version it replaces was twelve lines
and got three of the five branches wrong.

### The expected/unexpected split

The most important line in the whole design:

```
call
 ├─ resolves
 │   ├─ { changed: true }  → success toast   → onSuccess
 │   ├─ { changed: false } → info toast (idle) → onSuccess
 │   └─ no envelope        → success toast   (legacy path)
 └─ throws
     ├─ EXPECTED  (400/403/404/409/422, CONFIG_MISSING, NETWORK_DOWN, AbortError)
     │      → error toast · NEVER reported
     └─ UNEXPECTED (5xx, TypeError, DOWNLOAD_FAILED, schema mismatch)
            → error toast · reported at `onError` severity (default "error")
```

Reporting a 403 rebuilds the firehose the backend's `NOTIFY_SEVERITIES` was
written to prevent. `isNetworkError()` at `api-client.ts:202` already
separates "the server made a decision" from "the connection died" — this
extends the same thinking to reporting.

### Class D/E — silent to the user, visible to us

```ts
const markRead = useAction(() => api.markThreadRead(id), { onError: "notice" });
```

No `success`, so no toast — this is background best-effort. A failure records
at `notice`, which per `NOTIFY_SEVERITIES` never webhooks and never spends the
20/min rate limit, but does create an `error_event` row with a rising
`occurrence_count`. A read-receipt call broken for every user becomes one
visible row in the monitor instead of nothing at all.

### Class A/B/C — silent everywhere, deliberately

`useAction` is a mutation wrapper; classes A–C are storage / parse / teardown
sites that do not go through it. Mark the catch with the taxonomy comment:

```ts
try {
  localStorage.setItem(key, value);
} catch {
  /* @silent:storage — private mode; the draft is lost but the form is not */
}
```

## Server — `AppError`, `withResult`, `CONFIG_MISSING`

Throw an `AppError` and the middleware picks the right status; the shape is
already documented at `src/utils/errors.js`. Two new patterns:

**`withResult(fn)`** wraps a mutation handler so its response body is
`{ ok, changed, data? | message? }`. Applied to action endpoints in this PR;
extend to CRUD writes in the follow-up.

**`CONFIG_MISSING`** returns 424 Failed Dependency with the setting key, the
deep-link route to fix it, and the affected feature. These must never reach
`error_event` — they are unfinished setup, not code faults. Mixing them in
would degrade the monitor's signal until people stopped reading it.

```js
throw new AppError("CONFIG_MISSING", "SMTP host is not set", 424, {
  setting_key: "smtp.host",
  settings_route: "/settings/email",
  feature: "Email sending",
});
```

The client's `<ConfigMissingCallout>` renders any `CONFIG_MISSING` with a
working link to `settings_route`. New integrations inherit the behaviour with
no UI work.

## Server: what reaches Faults (owner's decisions, 08/12/2026)

The Faults list (`platform.error_event`, admin console Monitoring > Faults) is
for problems fixed in CODE. The owner's rule: no failure that needs a code fix
goes unrecorded. The split:

| What happened | Where it goes | Level |
| --- | --- | --- |
| A 5xx, a crash, a job that gave up, a stalled job | Faults | `error` / `fatal` |
| A database constraint answered as 400/409 (23502, 22P02, 23503, 23505, 23514, 22001, 22003) | Faults, one per route | `notice` |
| `VALIDATION_ERROR` (a person's bad input) | Faults, one per route and field set | `notice` |
| A refusal: 401, 403, 404, 429, a business-rule 4xx, `CONFIG_MISSING` | nowhere | |
| The database restarting, back within a minute | the app log | |
| The database away for more than a minute (`DatabaseDown`), or crashed (`DatabaseCrashed`) | Faults, once, no organisation | `error` |

`notice` is counted on the list and never emails. When unsure, record at
`notice` and let the escalation rules decide: the 55-alert flood of 08/12 is
what the alert rules (PR #757) exist to prevent.

**Never lose a fault.** `error-store.js` writes through the OPS pool (requests
never queue on it), puts a row back in the buffer when the database does not
answer and retries with a backoff, counts reports past its hard ceiling into
one `ErrorStoreOverflow` fault, and on SIGTERM drains what is buffered
(`shutdown-flush.js`). What the database still cannot take goes to
`logs/faults-pending.jsonl`, replayed by the next process at boot.

**Deploys.** A stopping api drains (`src/shared/http/drain.js`): what is
running finishes, a new request is answered 503 `RESTARTING` before any of our
code runs, and nginx sends it to the standby (`ops/nginx/praxis-proxy-retry.conf`,
`non_idempotent` on a reset or a 503 only, two tries, never after 10 s). A deploy that fails is
announced by its EXIT trap with the step it was on and its last lines of
output, and every deploy writes one `platform.deploy_event` row
(`scripts/ops/deploy-event.js`); a failed migration is also a fault at
`notice`. The api and the worker log to `logs/<name>.log` as well as stdout,
so the log outlives the container (`src/shared/observability/log-file.js`).

**The database restarting** (owner's decisions, 24/12/2026: one restart of
seconds had filed eight faults and stopped the api). `src/shared/db/db-outage.js`
is the one place that knows. Every `pg` pool goes through `guardPool` and every
one-off `pg.Client` through `guardClient`: they keep an `error` listener on each
connection for the whole of its life, because pg-pool takes its own off while a
connection is in use, and a connection that drops with none ends the process.
**A new pool or client must be guarded too.** When a connection is lost it asks
the database (`SELECT 1`, then every 2 seconds) and, once it has not answered,
refuses new work at once instead of making each person wait.

- *What a person gets.* `DATABASE_UNAVAILABLE`, with 504 when nothing can have
  been saved: every app shows its connection screen, which clears by itself
  (`/api/health` says `database: "away"` until then). With 500 when a save was
  cut off half way: it says to check first, and nothing sends it again by itself.
- *Never 503 for this.* nginx takes a 503 to mean this server is not there
  (`proxy_next_upstream`), marks both servers as failed and answers 502 for
  everything, pages that need no database included. A 504 passes straight through.
- *What is listed.* Nothing when it is back within a minute. `report()` checks
  with `kindOf(err)`, so no caller has to. A connection lost while the database
  goes on answering is still listed, and so is any other service refusing us.
- *When it is this process that did not listen* (owner's decision, 25/12/2026).
  Work that holds the one thread for longer than the connection timeout makes
  every connection being opened look refused, by a database that had answered.
  `guardPool` then asks once more (its thread was held for more than half of the
  wait) and writes a line in the log; a second failure is listed as before. That
  is a safety net: work of a second or more belongs before the first job or the
  first request (`help.service.js` `warm`, called by both), or on another thread.

**One fault, every route.** The signature is the error, its message with ids
folded, and the first frame of OUR code (a frame inside `pg` is not where the
bug is). The routes it hit are counted per declared route in
`platform.error_route`, shown in the fault drawer and the Fix Brief.

**What only the host sees.** The host collector counts nginx's answers each
minute from its access log (`scripts/ops/edge-log.js`) and reads each
container's restarts, OOM kills and health (`scripts/ops/container-state.js`).
The worker keeps them in `perf_sample` (`edge`, `containers`, `planned`) and
`edge-watch.service.js` makes faults: `EdgeGatewayErrors` (3 or more
502/503/504 in a minute; 504s are left out when the database was away or had
just restarted), `ContainerRestarted`, `ContainerRestartLoop` (3 in 15
minutes, fatal), `ContainerOutOfMemory`, `ContainerUnhealthy`. Planned work is
announced with `scripts/ops/planned-work.sh` (deploy roll, rollback, the
post-deploy watch's restart) or a fleet-wide maintenance window, and stays in
Monitoring; an OOM kill is a fault even then. `EdgeGatewayErrors` names what was
being asked for (`asked_for` in its context: the five commonest addresses, with
no query string and every id as `:id`). A route of ours never answers
502/503/504 for a provider that let us down: the host reads those as the app not
answering. Use 424, as the exchange rates and the map tiles do.

**"Could not reach the server", from a browser.** `client/src/lib/connection.ts`
reports a spell of 30 seconds or more, on recovery, and counts only what is
PROVEN: from the first failure to the last, on a page that was running and in
view. A phone put away or a laptop asleep is not an outage. With a gateway
status it is ours and is filed. With no answer at all,
`unreachable-spell.service.js` asks `perf_sample` first: if others were being
answered in every minute of the spell, it was that person's connection, and it
goes to the app log. Any doubt (a minute not measured, the database not
answering, three networks in a quarter hour) files the fault.

**A file of the app that does not arrive.** One automatic reload in 10 minutes,
then a report: a lazy screen (`withChunkReload`, both apps), and the staff app's
first script (the boot beacon in `client/index.html`). On the public site a
STYLESHEET is asked for once more and the page is shown either way
(`recoverStyles`). A PIECE inside a page that still will not load after the
reload leaves the page standing: `withChunkReload(load)` puts a line and a Reload
button in its place, `withChunkReload(load, 2)` leaves out an extra the page is
complete without, and only `withChunkReload(load, 1)`, the router's, ends in the
crash screen. The crash screen is for a page with nothing to show.

**The files of earlier versions.** Every deploy gives the built files new names,
and a page opened before it goes on asking for the old ones. Each version copies
its files at boot into `data/build-archive`, which outlives it
(`src/shared/http/asset-archive.js`): a week for the staff app, a month for the
website, where search engines come back to a page weeks after they read it
(owner's decisions, 16/12 and 25/12/2026).

**A robot that skips a file** (owner's decision, 24/12/2026). A search robot
reads a page and may leave out its styles or its code. Before such a report is
filed, `crawler-asset.service.js` asks this server for the file, by the same
address: delivered, and nothing is filed; missing, or something else sent in its
place, and it is. A page from a version older than the files we keep is the
robot's own old copy, and goes to the app log. A real visitor's report is always
filed.

**A browser that refuses the service worker.** Some do: workers switched off
(`register()` gives nothing back), or a browser built into another app. The page
then has no offline copy and no notifications, and works otherwise. It is
reported only when the page, asking for `/sw.js` itself, is not given a script,
or when the worker fails for any other reason (`registerAgain`, in the staff app
and the admin console).

**The ops server.** Faults are for the main server's code; the ops server's
agents tell by email with the same rules (nothing for 3 minutes, one email, one
reminder a day, an All clear). The standby agent now emails its own failures
too (`plan.healthProblems`: its check or the switch check failing, a switch
step failing, switching disarmed, a failed app build, the app not answering),
writes them for `/watch/standby` (204 well, 200 unwell and emailing, 503 not
checking in, which the outside probe watches), and retries a reverse sync that
shows nothing copying after 15 minutes. The outside watcher appends every
outage, however short, to `outages.jsonl` (shown by the watch service) and
keeps its own mail and round failures in its status.

**Reporting from a catch.** A catch that turns a failure of our code into a
log line, a FAILED row or an `{error}` handed to someone else must also report it, through `src/shared/observability/capture.js`:
`capture(err, { route })` when the catch knows it is a fault, or
`captureIfOurs(err, { route })` when the same catch also sees the outside
world's refusals (a mail server, a remote host): it reports a JavaScript
runtime error, a SQL error about our statement or a 5xx `AppError`, and
nothing else. Both are fire-and-forget and load the reporter lazily. A failure caused by a service
we pay for or by a tenant's own settings follows the owner's decision 4 (one
fault, an alert that says what to do), never one fault per attempt.

**Paid services.** A call to a service we pay for reports to
`src/services/platform/service-health.service.js` from its catch:
`failure(service, err)` and, on an answer, `success(service)`. The service is
one of `ai`, `embeddings`, `transcription`, `ocr`, `storage`, `email` (the
Praxis sender only; a tenant's own mail server is the tenant's settings),
`sms` and `push`. `classify(err)` sorts the error: the PROVIDER refused or did
not answer (5xx, 401/403/429, timeouts, network) counts toward a pause; out of
credit pauses at once; OUR request rejected (a 4xx) is a `ServiceCallFailed`
fault for a code fix and never pauses; a missing file or a refused recipient
is nothing. Three provider failures in 5 minutes pause the service
(`platform.service_health`), with ONE `ServicePaused` fault at route
`service/<name>` whose message says what to do, and one alert through
`track()` (held 15 minutes, a reminder a day at most, an All Clear). While
paused, AI, embeddings, transcription and OCR are held back: a request gets
`SERVICE_PAUSED` (424, `Retry-After: 900`, `details: { service, retryable,
retry_after_s, since }`), AI chat answers "Praxis AI is temporarily
unavailable, we're on it", and embeddings fall back to words. Storage, email
and push are never held back; for them a pause is the alert. The monitoring
job's minute `sweep()` re-tests a paused service every 15 minutes (a probe
where one is registered, otherwise one call let through as the trial). A job
that throws `SERVICE_PAUSED` is parked in `platform.service_redo` by the worker
when its queue is in `SAFE_REDO` (work that replaces its own result and sends
nothing: transcripts, summaries, OCR, PDFs, syncs) and put back on its queue
when the service answers; the fault then closes with `resolved_via =
'service'`. Never add a queue that sends an email, a message or moves money to
`SAFE_REDO`.

**Tell the Tenant.** A failure caused by an organisation's OWN settings is a
fault at `notice` whose `extra` carries `cause: "tenant"` and a `kind` (today
`mailbox_signin`: a mailbox's password refused 3 times in a row, reported from
`mail.service` `syncFailed`). It reaches the owner first and nothing goes to the
tenant by itself. The fault drawer then offers Tell the Tenant
(`src/services/platform/tell-tenant.service.js`, `GET`/`POST
/errors/:id/tell-tenant`): a ready-written email per kind, the organisation's
active users with its admins and the setting's owner ticked, and the owner's
own choice of recipients and words, sent from the Praxis sender (not the
tenant's mail server, which may be what is broken) and audited as
`error.tell_tenant`. A new kind adds its words to `DRAFTS`, or passes
`extra.tell = { subject, body }`.

## Enforcement

Three ESLint rules land as `"warn"` with a baseline so the CI ratchet works
the way `--max-warnings 136` already does in this repo:

- **R1 · `no-unmarked-silent-catch`** — every catch whose body is empty or
  comment-only must carry `/* @silent:storage|parse|teardown */`.
- **R2 · `mutation-requires-feedback`** — an `await` of a `POST|PATCH|PUT|DELETE`
  request (or a known-mutating `api.*` call) inside a component must be
  inside `useAction`, or followed by a `toast.*` call in every branch.
- **R3 · `no-raw-catch-setError`** — flags the exact `try/catch/setError`
  shape that `useAction` replaces. Autofixable in the common case.

Backend gets an equivalent scanner at `scripts/check-silent-catch.js` and a
new response-contract check at `scripts/check-response-contract.js` (§8b of
the PR guide) — the latter is what catches the B4 class of bug: client type
declares a field the API never sends.

## References

- Error reporter: `src/shared/observability/error-reporter.js`
- Severity gate: `error-reporter.js:70` (`NOTIFY_SEVERITIES`)
- Global error handler: `src/middleware/error-handler.js`
- Browser error sink: `src/routes/client-errors.js`
- Client reporting: `client/src/lib/error-reporting.ts`
- Toast primitive: `client/src/components/ui/toast.tsx`
- The expected/unexpected precedent: `api-client.ts:202` (`isNetworkError`)
