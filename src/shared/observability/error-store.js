/**
 * Durable sink for the error reporter — the DB half of the Error Command Center.
 *
 * `error-reporter.js` already fingerprints, dedupes and rate-limits every 5xx,
 * worker crash and browser exception. What it did NOT do is remember any of it:
 * dedupe state lives in a process Map that dies on deploy, and the transport is
 * a webhook, which is a notification rather than a record. This module is the
 * record. It is called from `report()` and writes one row per error GROUP.
 *
 * THE DEDUPE/PERSIST SPLIT — the important design point
 *
 *   The reporter suppresses a repeat fingerprint for 5 minutes so the alert
 *   channel does not get muted (OBS-A1). Persistence must NOT inherit that
 *   suppression, or `occurrence_count` — the number the whole feed is sorted
 *   and escalated on — would undercount by whatever fired inside the window,
 *   which for a hot loop is essentially all of it. So `persist()` is invoked on
 *   EVERY report, before the dedupe gate, and the counter is incremented in SQL.
 *   Notification is deduped; counting is not. Conflating the two is the single
 *   easiest way to get this feature quietly wrong.
 *
 * NEVER BLOCKS, NEVER THROWS
 *
 *   Same contract as the reporter it hangs off. A write failure is logged and
 *   swallowed; it must not turn a handled 500 into an unhandled one, and it
 *   must not add DB latency to the response path. Writes are queued and flushed
 *   on a timer, so a burst costs one round trip rather than one per error.
 *
 * COALESCING
 *
 *   Within a flush window the same signature is folded into a single UPSERT
 *   carrying its own count. 40k occurrences of one error in a 2s window become
 *   one statement with `occurrence_count = occurrence_count + 40000`, not 40k
 *   statements. Without this the sink becomes the outage during an outage.
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { logger } = require("../../config/logger");
const { parseStack } = require("./stack-parse");

/**
 * How long writes accumulate before a flush — for a signature ALREADY in the
 * buffer. See LEADING_MS for why a first sighting does not wait this long.
 */
const FLUSH_MS = 2000;
/**
 * Leading-edge window for a signature we have not seen in this batch.
 *
 * SPEC §10 SAYS "< 500ms from backend log to UI render", AND THE 2s WINDOW
 * ABOVE MISSED IT ON EVERY ERROR.
 *
 * The broadcast to the console happens in `flush()` — `onPersist` is only
 * called after the UPSERT returns — so realtime latency was 0–2000ms with a ~1s
 * average. Nothing was slow; it was waiting, and nobody had reconciled the
 * waiting with the number in the spec.
 *
 * THE INSIGHT THAT MAKES BOTH ACHIEVABLE. The 2s window exists to survive a hot
 * loop: thousands of occurrences of the SAME error collapsing into one
 * statement. But a signature nobody has seen before is, by definition, not a hot
 * loop — it is a first sighting, which is exactly the thing that needs to reach
 * a screen quickly. Repeats can wait; they are already rendered and only their
 * count is moving.
 *
 * So: a NEW signature flushes on the leading edge, an existing one keeps the
 * long window. The 250ms floor caps flushes at four per second, so a storm of
 * thousands of DISTINCT errors still batches rather than issuing one statement
 * each — that case is now better than it was, not worse.
 *
 * Budget: 250ms + one UPSERT round trip, comfortably inside 500ms.
 */
const LEADING_MS = 250;
/** Distinct signatures in the buffer that trigger an early flush. */
const MAX_BUFFERED = 200;
/**
 * HARD ceiling on distinct signatures held. MAX_BUFFERED only asks for an early
 * flush, and while a flush is running (or the database is down and rows are
 * being re-queued) the buffer kept growing past it without bound. Past this
 * ceiling a NEW signature is not held: it is counted into one overflow fault,
 * so the loss is itself on the Faults list rather than silent.
 */
const HARD_MAX = 1000;
/** Routes remembered per fault per flush (platform.error_route). */
const MAX_ROUTES = 50;
/**
 * Retry backoff after a failed write: 2 s doubling to 60 s. A row that could
 * not be written goes back in the buffer, never dropped (audit 08/12: "the
 * buffer is cleared before the write and a failed upsert is gone").
 */
const RETRY_MAX_MS = 60_000;
/**
 * A row the database refuses for its CONTENT (a SQL error, not a lost
 * connection) will not succeed on retry. After this many tries it goes to the
 * spill file, which keeps it for a person to read, instead of looping forever.
 */
const MAX_CONTENT_FAILURES = 3;
const OVERFLOW_SIG = "ErrorStoreOverflow|fault reports dropped while the fault store was full|error-store";

/** signature -> pending row */
const buffer = new Map();

/**
 * A TEST FAULT (capture-self-test.js) rides this same buffer and is written by
 * the same statement, but inside a transaction that is read back and undone,
 * so nobody can ever see it. Its payload carries `probe`, a function told how
 * it went. It is never requeued, counted, spilled or broadcast.
 */
let connectFn = null;
const connect = () => (connectFn ? connectFn() : require("../../services/platform/db").getOpsPool().connect());

async function writeProbe(r) {
  let client;
  let broken;
  try {
    client = await connect();
    await client.query("BEGIN");
    const { rows } = await client.query(UPSERT, upsertParams(r));
    const back = await client.query("SELECT message FROM platform.error_event WHERE error_id = $1", [rows[0].error_id]);
    if (!back.rows[0] || back.rows[0].message !== r.message) throw new Error("the test fault was written but could not be read back");
    r.probe({ ok: true });
  } catch (err) {
    r.probe({ ok: false, note: String((err && err.message) || err).slice(0, 300) });
  } finally {
    if (client) {
      // A connection that cannot undo is closed, which undoes it.
      await client.query("ROLLBACK").catch((err) => {
        broken = err;
      });
      client.release(broken);
    }
  }
}
let timer = null;
/** When the current timer is due, so a leading-edge request can pull it in. */
let timerDueAt = 0;
let lastFlushAt = 0;
let flushing = false;
/** Set by realtime wiring; called with each persisted row. Optional. */
let onPersist = null;
/** Consecutive failed flushes, for the retry backoff. */
let failures = 0;

/** Injection seam so tests and the worker can supply their own query fn. */
let queryFn = null;
function db() {
  if (!queryFn) {
    // Required lazily: the platform pool must not be constructed at import time,
    // because this module is pulled in by the error path of every process,
    // including ones that never touch the platform DB.
    //
    // The OPS pool, not the serving one (audit 08/12). A fault is most likely
    // exactly when the serving pool is exhausted, and writing it through that
    // pool waited 10 s per row and then lost it. The ops pool is the background
    // pool that requests never queue on.
    const platformDb = require("../../services/platform/db");
    queryFn = (text, params) => (platformDb.opsQuery || platformDb.query)(text, params);
  }
  return queryFn;
}

/**
 * Where faults go when the database cannot take them before the process ends
 * (a SIGTERM during an outage). One JSON line per buffered group, replayed into
 * the buffer by the next process that boots (replaySpill). Under /app/logs in
 * the container, a mounted volume, so it survives the restart.
 */
function spillFile() {
  return process.env.ERROR_SPILL_FILE || path.join(process.cwd(), "logs", "faults-pending.jsonl");
}

const UUID_SEG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The route a fault is counted under: the DECLARED route, not the URL. Query
 * strings go, and ids (uuids, numbers, long hex) fold to `:id`, so a fault that
 * hit 3,000 invoices counts on one `GET /api/tenant/invoices/:id` line rather
 * than 3,000 lines of one each.
 */
function routeKey(route) {
  const raw = String(route || "").trim();
  if (!raw) return "(no route)";
  const parts = raw.split(" ");
  const hasMethod = parts.length > 1 && /^[A-Z]+$/.test(parts[0]);
  const urlPart = (hasMethod ? parts.slice(1).join(" ") : raw).split("?")[0].split("#")[0];
  const folded = urlPart
    .split("/")
    .map((seg) => (UUID_SEG.test(seg) || /^\d+$/.test(seg) || /^[0-9a-f]{16,}$/i.test(seg) ? ":id" : seg))
    .join("/");
  return ((hasMethod ? `${parts[0]} ` : "") + folded).slice(0, 300);
}

function addRoute(entry, payload) {
  const key = routeKey(payload.route);
  const at = payload.ts || new Date().toISOString();
  const hit = entry.routes.get(key);
  if (hit) {
    hit.count += 1;
    hit.last_seen = at;
    if (payload.request_id) hit.request_id = payload.request_id;
    return;
  }
  if (entry.routes.size >= MAX_ROUTES) return;
  entry.routes.set(key, { count: 1, first_seen: at, last_seen: at, request_id: payload.request_id || null });
}

/**
 * Map the reporter's severity onto the spec's five levels (§2.2).
 *
 * This used to be three branches — fatal, warning, else error — so `notice` and
 * `info` COULD NOT BE PRODUCED. Nothing failed: the column accepted them, the
 * schema's CHECK listed them, §9.1 defined colour tokens for them, and the
 * filter bar rendered chips for all five. Two of those chips were dead controls
 * that returned an empty feed forever, which reads as "no notices today" rather
 * than "this level does not exist".
 *
 * Passing the severity through when it is already one of the five costs nothing
 * and lets a caller record a non-error event. Anything unrecognised still lands
 * on `error`, which is the safe direction: an unknown severity is more useful
 * over-reported than silently dropped into `info` where nobody looks.
 */
const LEVELS = ["fatal", "error", "warning", "notice", "info"];

function levelOf(payload) {
  const severity = String((payload && payload.severity) || "").toLowerCase();
  return LEVELS.includes(severity) ? severity : "error";
}

/**
 * A useful `module` for a BROWSER error.
 *
 * `stack-parse.moduleOf()` looks for a `modules/`, `services/` or `jobs/` anchor
 * in the path. A production bundle has none — `assets/master-data-page-Cn8-yJdR.js`
 * — so it fell through to the parent directory and every browser error in the
 * feed was filed under **`assets`**. Correct by its own rules, useless to read:
 * §3.4's module filter had one meaningless bucket holding the entire client.
 *
 * Two better sources, tried in order of precision:
 *
 *   1. THE CHUNK NAME. Vite names a chunk after the route module it was split
 *      from and appends a content hash, so `master-data-page-Cn8-yJdR.js` is
 *      already saying "master data page" — strip the hash and it is the most
 *      specific label available. The bounded `{6,12}` with the `$` anchor is
 *      what makes this safe on a hash that itself contains a hyphen
 *      (`Cn8-yJdR`): the length bound forces the match onto the LAST segment
 *      rather than swallowing `-data-page-Cn8-yJdR`.
 *   2. THE ROUTE. `/master/suppliers` → `master`. Coarser, but present even when
 *      the stack is empty — which it is for the whole class of errors that carry
 *      no frames at all (a failed ServiceWorker update, for one).
 *
 * Only consulted when the parsed frame has NOTHING to offer. A source-mapped
 * stack resolves to real `src/...` paths, and `moduleOf` gets that right — so
 * this must not override it, or shipping source maps would make attribution
 * worse instead of better.
 */
/** Chunk names that name the bundler's plumbing rather than any feature. */
const GENERIC_CHUNK = /^(index|main|app|vendor|vendors|assets|chunk|runtime|polyfills|commons)$/i;

function browserModule(payload, primary) {
  const file = primary && primary.file;

  // A real source path (mapped, or a dev build) — trust the parser.
  if (file && /(^|\/)src\//.test(file)) return null;

  if (file) {
    const base = String(file).split("/").pop().replace(/\.[a-z]+$/i, "");
    const name = base.replace(/-[A-Za-z0-9_-]{6,12}$/, "");
    // A generic chunk name is worse than the route. `vendor-Dx6jc4-T.js` strips
    // to "vendor", which is true and useless: an exception raised inside React's
    // internals is ABOUT the page that rendered them, so /master/clients tells
    // you where to look and "vendor" does not.
    if (name && !GENERIC_CHUNK.test(name)) return name.slice(0, 100);
  }

  const seg = String(payload.route || "").split("?")[0].split("/").filter(Boolean)[0];
  return seg ? seg.slice(0, 100) : null;
}

/**
 * Queue an error group for persistence.
 * @param {object} payload the reporter's assembled payload
 * @param {string} payload.fingerprint stable signature
 */
function persist(payload) {
  try {
    if (!payload || !payload.fingerprint) return;

    const sig = payload.fingerprint;

    // KEYED BY (tenant, signature), NOT signature alone.
    //
    // The UPSERT's conflict target is
    // `(COALESCE(tenant_id, zero-uuid), signature)` — one row PER TENANT per
    // signature — so a buffer keyed on signature alone disagrees with the table
    // it writes to. Two tenants hitting the same fault inside one flush window
    // merged into a single statement carrying the FIRST tenant's slug and BOTH
    // counts: one tenant's incident silently filed under another's name, with
    // an inflated number.
    //
    // Latent until now, and this is worth recording: every browser error used to
    // arrive with `tenant: null`, so there was only ever one bucket and the
    // collision could not happen. Giving browser errors a real tenant is exactly
    // what made it reachable — the fix and the bug landed together.
    const key = `${payload.tenant || ""}|${sig}`;
    const existing = buffer.get(key);
    if (existing) {
      if (payload.probe) existing.probe = payload.probe; // the last test asked is the one answered
      existing.count += 1;
      existing.last_seen = payload.ts || new Date().toISOString();
      // People affected (Monitoring · Faults): every distinct person in the
      // burst, not only the last one, capped so a storm cannot grow the set.
      if (payload.user_id && existing.users.size < 200) existing.users.add(String(payload.user_id));
      addRoute(existing, payload);
      // A repeat is already on screen; only its count is moving. It rides the
      // long window, which is what keeps a hot loop to one statement.
      return;
    }

    if (payload.probe && buffer.size >= HARD_MAX) {
      payload.probe({ ok: false, note: "the fault store is full" });
      return;
    }

    // Hard ceiling: count the report into one overflow fault rather than grow
    // without bound (a flush in progress or a database outage keeps the buffer
    // from draining).
    if (buffer.size >= HARD_MAX) {
      overflow(payload);
      return;
    }

    // Buffer full: flush early.
    if (buffer.size >= MAX_BUFFERED) schedule(0);

    const { frames, primary } = parseStack(payload.stack);

    buffer.set(key, {
      count: 1,
      signature: sig,
      tenant_slug: payload.tenant || null,
      level: levelOf(payload),
      origin: payload.origin || "server",
      message: String(payload.message || "unknown").slice(0, 2000),
      name: payload.name || "Error",
      frames,
      raw_stack: payload.stack ? String(payload.stack).slice(0, 20000) : null,
      // Browser bundles carry no module structure — see browserModule().
      module: (payload.origin === "browser" ? browserModule(payload, primary) : null)
        || (primary && primary.module)
        || null,
      route: payload.route || null,
      file_path: (primary && primary.file) || null,
      line_number: (primary && primary.line) || null,
      release: payload.release || null,
      env: payload.env || null,
      context: {
        request_id: payload.request_id || null,
        user_id: payload.user_id || null,
        ...(payload.extra || {}),
      },
      last_seen: payload.ts || new Date().toISOString(),
      users: new Set(payload.user_id ? [String(payload.user_id)] : []),
      routes: new Map(),
      content_failures: 0,
      ...(payload.probe ? { probe: payload.probe } : {}),
    });
    addRoute(buffer.get(key), payload);

    // FIRST SIGHTING — leading edge, so spec §10's 500ms is met. See LEADING_MS.
    // The floor is measured from the last flush, not from now, so a burst of
    // distinct signatures is still batched at four flushes a second.
    const sinceFlush = Date.now() - lastFlushAt;
    schedule(sinceFlush >= LEADING_MS ? 0 : LEADING_MS - sinceFlush);
  } catch (err) {
    try {
      logger.warn({ err }, "error-store: failed to queue error for persistence");
    } catch {
      /* @silent:teardown nothing left to do: the logger itself failed */
    }
  }
}

/** One fault that counts every report the full buffer could not hold. */
function overflow(payload) {
  const key = `|${OVERFLOW_SIG}`;
  const at = payload.ts || new Date().toISOString();
  const hit = buffer.get(key);
  if (hit) {
    hit.count += 1;
    hit.last_seen = at;
    addRoute(hit, payload);
    return;
  }
  const entry = {
    count: 1,
    signature: OVERFLOW_SIG,
    tenant_slug: null,
    level: "error",
    origin: "server",
    message: "Fault reports were dropped because the fault store was full (the platform database was not taking writes fast enough)",
    name: "ErrorStoreOverflow",
    frames: [],
    raw_stack: null,
    module: "observability",
    route: null,
    file_path: "src/shared/observability/error-store.js",
    line_number: null,
    release: payload.release || null,
    env: payload.env || null,
    context: { first_dropped: String(payload.message || "").slice(0, 300) },
    last_seen: at,
    users: new Set(),
    routes: new Map(),
    content_failures: 0,
  };
  buffer.set(key, entry);
  addRoute(entry, payload);
}

/**
 * Put a row that could not be written back into the buffer, merged with
 * anything that arrived for the same group meanwhile. Nothing is dropped.
 */
function requeue(r) {
  const key = `${r.tenant_slug || ""}|${r.signature}`;
  const now = buffer.get(key);
  if (!now) {
    buffer.set(key, r);
    return;
  }
  now.count += r.count;
  if (String(r.last_seen) > String(now.last_seen)) now.last_seen = r.last_seen;
  for (const u of r.users || []) if (now.users.size < 200) now.users.add(u);
  for (const [route, hit] of r.routes || []) {
    const mine = now.routes.get(route);
    if (mine) {
      mine.count += hit.count;
      if (String(hit.first_seen) < String(mine.first_seen)) mine.first_seen = hit.first_seen;
    } else if (now.routes.size < MAX_ROUTES) {
      now.routes.set(route, hit);
    }
  }
  now.content_failures = Math.max(now.content_failures || 0, r.content_failures || 0);
}

/**
 * A lost connection, a pool timeout, a database that is down: retry later. A
 * SQL error with a server code (a bad value in THIS row) is a content failure.
 * Classes 08 (connection), 53 (resources), 57 (operator intervention) and 58
 * (system) are the database being unwell, not the row being wrong.
 */
function isContentFailure(err) {
  const code = err && err.code;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) && !/^(08|53|57|58)/.test(code);
}

/**
 * Arm the flush timer.
 *
 * A pending timer is REPLACED when the new request is sooner. Without that,
 * `if (timer) return` would let a repeat that armed the 2s window swallow the
 * leading-edge request of a genuinely new error arriving 10ms later — the new
 * error would then sit unrendered for the rest of that window, which is the
 * exact latency this change exists to remove.
 */
function schedule(ms) {
  const dueAt = Date.now() + ms;
  if (timer) {
    if (dueAt >= timerDueAt) return;
    clearTimeout(timer);
  }
  timerDueAt = dueAt;
  timer = setTimeout(() => {
    timer = null;
    timerDueAt = 0;
    flush().catch(() => {});
  }, ms);
  // Do not hold the process open just to flush telemetry.
  if (typeof timer.unref === "function") timer.unref();
}

/**
 * UPSERT one buffered group.
 *
 * The conflict target matches migration 0090's expression index
 * (COALESCE(tenant_id, zero-uuid), signature) — a plain (tenant_id, signature)
 * unique constraint could not work, because NULL <> NULL means every
 * platform-wide error would insert a fresh row.
 *
 * On conflict the row is REOPENED if it had been resolved: an error marked
 * fixed that fires again is not fixed, and leaving it resolved would hide a
 * regression from the exact dashboard built to surface it.
 */
const UPSERT = `
INSERT INTO platform.error_event
  (tenant_id, signature, level, origin, message, name, stack_trace, raw_stack,
   module, route, file_path, line_number, release, first_release, env, context,
   first_seen, last_seen, occurrence_count)
VALUES
  ((SELECT tenant_id FROM platform.tenant WHERE slug = $1),
   $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $13, $14, $15::jsonb,
   $16, $16, $17)
ON CONFLICT (COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), signature)
DO UPDATE SET
  occurrence_count = platform.error_event.occurrence_count + EXCLUDED.occurrence_count,
  last_seen        = GREATEST(platform.error_event.last_seen, EXCLUDED.last_seen),
  -- Escalate the stored level if this burst was worse than what we had.
  level            = CASE WHEN EXCLUDED.level = 'fatal' THEN 'fatal' ELSE platform.error_event.level END,
  message          = EXCLUDED.message,
  stack_trace      = EXCLUDED.stack_trace,
  raw_stack        = EXCLUDED.raw_stack,
  route            = COALESCE(EXCLUDED.route, platform.error_event.route),
  -- module MUST move with route, and did not.
  --
  -- It was absent from this list, so it froze at whatever the first occurrence
  -- said while route above kept following the latest. Invisible while module
  -- came from the stack — that is stable across occurrences of one signature —
  -- and immediately visible once browser errors began deriving module FROM the
  -- route, which produced a card reading:
  --
  --     Module: ai        Route: /comms/mail
  --
  -- i.e. the module of the first occurrence beside the route of the most
  -- recent, disagreeing on screen. Two fields from one source must be written
  -- on one schedule.
  --
  -- (No backticks anywhere in this query: it is a JS template literal, so one
  --  would end the string mid-SQL. Second time today.)
  module           = COALESCE(EXCLUDED.module, platform.error_event.module),
  release          = COALESCE(EXCLUDED.release, platform.error_event.release),
  context          = EXCLUDED.context,
  -- Came Back (Monitoring · Faults): a fault marked fixed that fires again is
  -- counted and dated here, in the same statement that reopens it, so two
  -- flushes can never count one return twice. These read the OLD row.
  regressions      = platform.error_event.regressions
                     + CASE WHEN platform.error_event.resolved_at IS NOT NULL THEN 1 ELSE 0 END,
  returned_at      = CASE WHEN platform.error_event.resolved_at IS NOT NULL THEN now()
                          ELSE platform.error_event.returned_at END,
  resolved_at      = NULL,
  resolved_by      = NULL,
  -- How it was closed (0137) goes with the close: platform.error_resolution
  -- keeps the history, written by its trigger as this reopens the row.
  resolved_via     = NULL,
  resolved_pr      = NULL,
  resolved_pr_url  = NULL,
  resolved_commit  = NULL
RETURNING error_id, signature, tenant_id, level, origin, message, module, route,
          file_path, line_number, occurrence_count, first_seen, last_seen,
          regressions, returned_at,
          (xmax = 0) AS is_new`;

/**
 * The hour's count and the people it happened to (platform.error_hour), which
 * Today, People and spike detection read. A second statement rather than part
 * of the upsert: it needs the row's id, and losing it loses a chart point, not
 * the fault.
 */
const HOUR_UPSERT = `
INSERT INTO platform.error_hour (error_id, hour, occurrences, users)
VALUES ($1, date_trunc('hour', $2::timestamptz), $3, $4::text[])
ON CONFLICT (error_id, hour) DO UPDATE SET
  occurrences = platform.error_hour.occurrences + EXCLUDED.occurrences,
  users = (SELECT COALESCE(array_agg(DISTINCT u), '{}')
             FROM (SELECT unnest(platform.error_hour.users || EXCLUDED.users) AS u LIMIT 400) x
            WHERE u IS NOT NULL)`;

/**
 * Per-route counts (platform.error_route, 0138): which routes a fault hit and
 * how often, so one pool outage across 30 routes reads as one fault WITH its 30
 * routes, not one fault named after whichever flushed last.
 */
const ROUTE_UPSERT = `
INSERT INTO platform.error_route (error_id, route, occurrences, first_seen, last_seen, last_request_id)
SELECT $1, r.route, r.n, r.first_seen, r.last_seen, r.request_id
  FROM jsonb_to_recordset($2::jsonb)
       AS r(route text, n integer, first_seen timestamptz, last_seen timestamptz, request_id text)
ON CONFLICT (error_id, route) DO UPDATE SET
  occurrences     = platform.error_route.occurrences + EXCLUDED.occurrences,
  first_seen      = LEAST(platform.error_route.first_seen, EXCLUDED.first_seen),
  last_seen       = GREATEST(platform.error_route.last_seen, EXCLUDED.last_seen),
  last_request_id = COALESCE(EXCLUDED.last_request_id, platform.error_route.last_request_id)`;

const upsertParams = (r) => [
  r.tenant_slug,
  r.signature,
  r.level,
  r.origin,
  r.message,
  r.name,
  JSON.stringify(r.frames),
  r.raw_stack,
  r.module,
  r.route,
  r.file_path,
  r.line_number,
  r.release,
  r.env,
  JSON.stringify(r.context),
  r.last_seen,
  r.count,
];

async function flush() {
  if (flushing || buffer.size === 0) return;
  flushing = true;

  // Cancel the pending wake-up: this call is doing the work it was scheduled
  // for, and leaving it armed means the process holds a timer whose only job is
  // to flush an empty buffer.
  //
  // It is unref'd, so it never blocked an exit — but it DID fire after Jest tore
  // the environment down, and `db()` lazily `require()`s the platform pool on
  // first use, which produced:
  //
  //   ReferenceError: You are trying to `import` a file after the Jest
  //   environment has been torn down.  at db (error-store.js:65)
  //
  // — reported as "a worker process has failed to exit gracefully". Clearing it
  // here removes the window rather than asking every test that reports an error
  // to know this timer exists.
  if (timer) {
    clearTimeout(timer);
    timer = null;
    timerDueAt = 0;
  }
  // The leading-edge floor is measured from here, so back-to-back distinct
  // errors cannot each buy their own immediate flush.
  lastFlushAt = Date.now();

  const batch = [...buffer.values()];
  buffer.clear();
  let unreachable = false;

  try {
    const query = db();
    for (let i = 0; i < batch.length; i += 1) {
      const r = batch[i];
      if (r.probe) {
        await writeProbe(r);
        continue;
      }
      // The database stopped answering on an earlier row: every row after it
      // would wait out its own connection timeout and fail the same way. Put
      // them back and try again after the backoff.
      if (unreachable) {
        requeue(r);
        continue;
      }
      let rows;
      try {
        ({ rows } = await query(UPSERT, upsertParams(r)));
      } catch (err) {
        if (isContentFailure(err)) {
          // One bad row must not discard the rest of the batch.
          r.content_failures = (r.content_failures || 0) + 1;
          if (r.content_failures >= MAX_CONTENT_FAILURES) {
            logger.error({ err, signature: r.signature }, "error-store: fault refused by the database, kept in the spill file");
            spill([r]);
          } else {
            logger.warn({ err, signature: r.signature }, "error-store: upsert failed, will retry");
            requeue(r);
          }
        } else {
          logger.warn(
            { err, signature: r.signature, pending: batch.length - i },
            "error-store: platform database unreachable, faults kept for retry",
          );
          unreachable = true;
          requeue(r);
        }
        continue;
      }
      const row = rows && rows[0];
      if (!row) continue;
      try {
        await query(HOUR_UPSERT, [row.error_id, r.last_seen, r.count, [...(r.users || [])].slice(0, 200)]);
      } catch (err) {
        logger.debug({ err: err.message }, "error-store: hourly count not written");
      }
      if (r.routes && r.routes.size) {
        try {
          await query(ROUTE_UPSERT, [row.error_id, JSON.stringify(routeRows(r))]);
        } catch (err) {
          // Loses one flush's per-route breakdown, not the fault.
          logger.warn({ err: err.message }, "error-store: per-route counts not written");
        }
      }
      if (typeof onPersist === "function") {
        try {
          onPersist(row);
        } catch {
          /* @silent:teardown a realtime listener must not break persistence */
        }
      }
    }
  } catch (err) {
    // db() itself failed (the platform pool could not be built). Nothing was
    // written, so every row goes back.
    logger.warn({ err }, "error-store: flush failed before writing, faults kept for retry");
    unreachable = true;
    for (const r of batch) {
      if (r.probe) r.probe({ ok: false, note: String((err && err.message) || err).slice(0, 300) });
      else requeue(r);
    }
  } finally {
    flushing = false;
    if (unreachable) {
      failures += 1;
      schedule(Math.min(FLUSH_MS * 2 ** (failures - 1), RETRY_MAX_MS));
    } else {
      failures = 0;
      // Anything that arrived mid-flush needs its own window.
      if (buffer.size > 0) schedule(FLUSH_MS);
    }
  }
}

function routeRows(r) {
  return [...r.routes].map(([route, h]) => ({
    route,
    n: h.count,
    first_seen: h.first_seen,
    last_seen: h.last_seen,
    request_id: h.request_id || null,
  }));
}

/* ── Shutdown and the spill file ─────────────────────────────────────────── */

function toLine(r) {
  return JSON.stringify({ ...r, users: [...(r.users || [])], routes: [...(r.routes || [])] });
}

function fromLine(line) {
  const r = JSON.parse(line);
  if (!r || !r.signature) return null;
  return {
    ...r,
    count: Number(r.count) || 1,
    users: new Set(Array.isArray(r.users) ? r.users : []),
    routes: new Map(Array.isArray(r.routes) ? r.routes : []),
    content_failures: 0,
  };
}

/** Append rows to the spill file. Synchronous: it runs as the process ends. */
function spill(rows) {
  if (!rows.length) return 0;
  try {
    const file = spillFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, rows.map(toLine).join("\n") + "\n");
    return rows.length;
  } catch (err) {
    logger.error({ err, lost: rows.length }, "error-store: could not write the spill file, faults lost");
    return 0;
  }
}

/**
 * Write everything still buffered before the process ends (SIGTERM). Flushes
 * until the buffer is empty or `timeoutMs` passes; whatever the database could
 * not take goes to the spill file for the next process to replay. Never throws.
 *
 * @returns {Promise<{written: boolean, spilled: number}>}
 */
async function drain(timeoutMs = 3000) {
  const until = Date.now() + timeoutMs;
  try {
    while (buffer.size > 0 && Date.now() < until) {
      if (flushing) {
        await new Promise((r) => setTimeout(r, 25));
        continue;
      }
      const before = failures;
      await flush();
      // The database is not answering: no point waiting out the backoff.
      if (failures > before) break;
    }
  } catch (err) {
    logger.warn({ err }, "error-store: drain failed");
  }
  if (timer) {
    clearTimeout(timer);
    timer = null;
    timerDueAt = 0;
  }
  const held = [...buffer.values()];
  buffer.clear();
  // A test the ending process had no time for says nothing about capture.
  for (const r of held) if (r.probe) r.probe({ stopping: true });
  const left = held.filter((r) => !r.probe);
  const spilled = spill(left);
  if (spilled) logger.warn({ spilled, file: spillFile() }, "error-store: faults kept in the spill file for the next start");
  return { written: left.length === 0, spilled };
}

/**
 * Load faults a previous process could not write (drain's spill file) back
 * into the buffer. Called once at boot. The file is renamed before it is read,
 * so two processes starting together cannot both replay it.
 */
function replaySpill() {
  const file = spillFile();
  const claimed = `${file}.${process.pid}.replay`;
  try {
    fs.renameSync(file, claimed);
  } catch {
    // @silent:expected — no spill file is the normal case.
    return 0;
  }
  let n = 0;
  try {
    for (const line of fs.readFileSync(claimed, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = fromLine(line);
        if (r) {
          requeue(r);
          n += 1;
        }
      } catch {
        // @silent:parse — a half-written last line from a killed process.
      }
    }
    fs.unlinkSync(claimed);
  } catch (err) {
    logger.warn({ err, file: claimed }, "error-store: spill file could not be replayed");
  }
  if (n) {
    logger.info({ replayed: n }, "error-store: replaying faults kept by the previous process");
    schedule(0);
  }
  return n;
}

/** Register the realtime broadcaster. Called once, from the realtime layer. */
function setListener(fn) {
  onPersist = fn;
}

/** Test seam. */
function __setQuery(fn) {
  queryFn = fn;
}
function __setConnect(fn) {
  connectFn = fn;
}
function __reset() {
  buffer.clear();
  if (timer) clearTimeout(timer);
  timer = null;
  timerDueAt = 0;
  // Reset to 0, not Date.now(): a test that persists immediately after a reset
  // must take the leading edge, exactly as a freshly booted process does.
  lastFlushAt = 0;
  flushing = false;
  failures = 0;
  onPersist = null;
}

module.exports = {
  persist, flush, drain, replaySpill, routeKey, setListener, __setQuery, __setConnect, __reset,
  size: () => buffer.size,
  FLUSH_MS, LEADING_MS, HARD_MAX, OVERFLOW_SIG,
};
