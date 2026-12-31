/**
 * Paid services that stop answering: pause, re-test, redo, All Clear
 * (owner's decision 4, audit of 08/12/2026, Backend 7).
 *
 * WHY. Until 8 Dec 2026 only AI chat reported a provider failing. The rest
 * degraded in silence: embeddings returned nothing (knowledge-base grounding
 * quietly off), transcription returned null, OCR wrote a FAILED row, push and
 * notification email logged a warning, and a storage error was served to the
 * browser as "not found". Claude could run out of credit and nobody would know
 * until a tenant said "the AI is not working".
 *
 * THE OWNER'S RULE, for a service we pay for (Claude credit, storage, the email
 * provider, SMS):
 *   1. one fault, and one alert that says exactly what to do;
 *   2. a re-test by itself every 15 minutes;
 *   3. once it answers, the failed work that is SAFE to repeat is redone (AI
 *      answers, summaries, documents, syncs); never anything that could happen
 *      twice (an email, a payment, a message);
 *   4. then the fault closes with an All Clear;
 *   5. meanwhile tenants see a calm "Temporarily unavailable, we're on it" on
 *      THAT feature only (SERVICE_PAUSED, 424, Retry-After 900).
 *
 * HOW.
 *   failure(service, err)   at every call site's catch. The error is sorted:
 *                           the PROVIDER refused or did not answer (counts
 *                           toward a pause), OUR request was wrong (a fault
 *                           for a code fix, never a pause), or nothing is
 *                           wrong (a missing file, a bad recipient).
 *                           3 provider failures in 5 minutes pause it; an
 *                           out-of-credit answer pauses it at once.
 *   success(service)        a real call answered. If it was paused, it is
 *                           recovered: the fault closes and the safe work is
 *                           put back on its queues.
 *   isPaused(service)       read before calling. While paused, one call per
 *                           15 minutes is let through as the re-test (the
 *                           "trial"), shared across every process through the
 *                           row, so a service with no cheap probe still heals.
 *   pausedError(service)    the SERVICE_PAUSED AppError a request answers with.
 *   deferRedo(...)          a SAFE job parks itself until the service is back
 *                           (src/jobs/workers.js does this for every job in
 *                           SAFE_REDO that throws SERVICE_PAUSED).
 *   sweep()                 every minute from the monitoring job: re-tests the
 *                           paused services that are due (with a probe when one
 *                           is registered) and moves their alert (track():
 *                           one email, at most one reminder a day, All Clear).
 *
 * WHICH ARE HELD BACK WHILE PAUSED. AI, embeddings, transcription and OCR:
 * work that can wait, or answer without (embeddings fall back to words). File
 * storage, email and push are never held back: one flaky minute of the bucket
 * must not stop every image and document for 15 minutes, and an OTP must
 * always be tried. For those a pause is the alert and the fault; the first real
 * call that succeeds is the recovery. No SMS provider is wired yet; `sms` is
 * listed so the day one is, it reports here.
 *
 * State is in platform.service_health so the two API containers and the worker
 * agree; each process caches it for CACHE_MS so a call costs no query.
 */
"use strict";

const _db = require("./db");
const { logger } = require("../../config/logger");
const { AppError } = require("../../utils/errors");

const write = (t, p) => (_db.opsQuery || _db.query)(t, p);
/**
 * Logging that never throws: this module is called from the catch of every
 * paid-service call, and a suite that stubs the logger with only the levels it
 * reads must not turn a health note into a failed call.
 */
const log = (level, ...args) => {
  if (logger && typeof logger[level] === "function") logger[level](...args);
};

const WINDOW_MIN = 5;
const PAUSE_AFTER = 3;
const RETEST_MIN = 15;
const RETRY_AFTER_S = RETEST_MIN * 60;
const CACHE_MS = 30_000;
const REDO_BATCH = 200;
const PAUSED_MESSAGE = "Temporarily unavailable, we're on it.";

/**
 * The paid services, with the words the alert and the fault use. `todo` is
 * the one thing the owner should do, in his words: the alert must say exactly
 * what to do (decision 4).
 */
const SERVICES = {
  ai: {
    label: "Praxis AI (Claude)",
    todo: "Check the Claude credit balance at console.anthropic.com and top it up if it has run out. If the credit is fine, check the key in the admin console, under Integrations, AI providers.",
  },
  embeddings: {
    label: "AI knowledge search",
    todo: "Check the credit and the key of the embeddings provider in the admin console, under Integrations, AI providers. Until it answers, Praxis AI answers without the knowledge base.",
  },
  transcription: {
    label: "Voice transcription",
    todo: "Check the credit and the key of the transcription provider (Groq), in the admin console, under Integrations, AI providers. Meanwhile Gemini transcribes instead; a recording neither can read is kept and transcribed once one answers.",
    limitTodo: "Nothing is lost: meanwhile Gemini transcribes instead. To stop it happening, raise the plan at the transcription provider (Groq's free plan allows 30 minutes of audio an hour).",
  },
  ocr: {
    label: "Document reading (OCR)",
    todo: "Check the credit and the key of the AI provider that reads scanned documents, in the admin console, under Integrations, AI providers. The documents waiting are read once it answers.",
  },
  storage: {
    label: "File storage",
    todo: "Check the Cloudflare R2 bucket and its access key in the Cloudflare dashboard (billing, the key's permissions, the bucket's status).",
  },
  email: {
    label: "Email sending",
    todo: "Check the email provider's account and the sending credentials in the admin console. Emails that failed are NOT sent again by themselves: they show as failed where they were sent from.",
  },
  sms: {
    label: "SMS sending",
    todo: "Check the SMS provider's balance and its key. Messages that failed are NOT sent again by themselves.",
  },
  push: {
    label: "Phone notifications",
    todo: "Check the push settings (VAPID keys) in the server's settings. Notifications still appear in the bell inside the app.",
  },
};

/* ── Sorting an error ────────────────────────────────────────────────────── */

const NETWORK_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNABORTED",
  "EHOSTUNREACH", "ENETUNREACH", "EPIPE", "ESOCKET", "ETIMEOUT", "ECONNECTION", "EAUTH",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_SOCKET",
]);
const MISSING_NAMES = new Set(["NoSuchKey", "NotFound"]);
const OUT_OF_CREDIT = /credit balance|insufficient[_ ]quota|billing|payment required|exceeded your current quota|account (?:is )?suspended/i;
const PROVIDER_WORDS = /overloaded|rate limit|too many requests|service unavailable|bad gateway|gateway timeout|timed? ?out|socket hang up/i;
/**
 * A provider saying "slow down", not "you have no credit". Groq's 429 ends
 * "Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/
 * settings/billing": the word "billing" in that LINK read as out of credit, so
 * one short wait paused transcription at once and told the owner to check the
 * credit (fault 59d8520d, 17/12/2026). Links are not the provider's words, and
 * a rate limit is a wobble that counts toward a pause like any other.
 *
 * `blocked_api_access`: the monthly amount the owner set at Groq is reached. It
 * comes as a 400, which read as a mistake in our own request, but it is a limit
 * like the others: the next service takes over, until the first of the month
 * (console.groq.com/docs/spend-limits).
 */
const RATE_LIMITED = /rate[_ ]?limit|too many requests|try again in \d|blocked_api_access/i;
const QUOTA_GONE = /credit balance|insufficient[_ ]quota|exceeded your current quota|account (?:is )?suspended/i;
const LINKS = /\bhttps?:\/\/\S+/gi;
const LIMIT_TODO = "Wait for the limit to reset, or raise the plan's limits at the provider.";

function statusOf(err) {
  if (!err) return null;
  const s =
    (err.response && err.response.status) ??
    err.status ??
    err.statusCode ??
    (err.$metadata && err.$metadata.httpStatusCode) ??
    null;
  return typeof s === "number" ? s : Number.isFinite(Number(s)) ? Number(s) : null;
}

/** The provider's own words, on one line, without anything secret-shaped. */
function wordsOf(err) {
  if (!err) return "";
  const body = err.response && err.response.data;
  let said = "";
  if (body && typeof body === "object") {
    const e = body.error || body;
    said = (e && (e.message || e.error || e.code)) || "";
    if (typeof said !== "string") said = JSON.stringify(said);
  } else if (typeof body === "string") {
    said = body;
  }
  const text = [statusOf(err), err.code, said || err.message].filter(Boolean).join(" ");
  let out = text.replace(/\s+/g, " ").trim().slice(0, 300);
  try {
    out = require("../../shared/observability/scrub").scrub(out, { max: 300 });
  } catch {
    /* @silent:parse the scrubber is a nicety on words already one line; the raw line is still bounded. */
  }
  return out;
}

/** The provider asked us to slow down (and did not say the credit is gone). */
function isRateLimited(err) {
  if (!err) return false;
  const words = `${err.message || ""} ${wordsOf(err)}`.replace(LINKS, " ");
  if (QUOTA_GONE.test(words)) return false;
  return statusOf(err) === 429 || RATE_LIMITED.test(words);
}

/** What the owner should do, for the cause the provider gave. */
function todoFor(service, words) {
  const s = SERVICES[service];
  const said = String(words || "").replace(LINKS, " ");
  if (!QUOTA_GONE.test(said) && RATE_LIMITED.test(said)) return s.limitTodo || LIMIT_TODO;
  return s.todo;
}

/**
 * "provider"  the provider refused or did not answer: counts toward a pause
 * "credit"    the provider says the account has no credit: pauses at once
 * "ours"      our request was wrong (a 400, a bug): a fault, never a pause
 * "ignore"    nothing is broken: a file that is not there, a recipient refused
 */
function classify(err) {
  if (!err) return "ignore";
  if (err.code === "SERVICE_PAUSED") return "ignore";
  // Our own refusal (a vault size limit, a validation): not the provider's
  // doing, and a code fault is captured where it is thrown.
  if (err.name === "AppError") return "ignore";
  const name = err.name || (err.Code ? String(err.Code) : "");
  if (MISSING_NAMES.has(name) || err.Code === "NoSuchKey" || err.code === "ENOENT") return "ignore";
  const words = `${err.message || ""} ${wordsOf(err)}`.replace(LINKS, " ");
  if (isRateLimited(err)) return "provider";
  if (OUT_OF_CREDIT.test(words)) return "credit";
  const status = statusOf(err);
  const smtp = typeof err.responseCode === "number" ? err.responseCode : null;
  if (smtp) {
    // 550-553: the RECIPIENT was refused, which is that address's problem.
    if (smtp >= 550 && smtp <= 553) return "ignore";
    if (smtp >= 421 || smtp === 535 || smtp === 534 || smtp === 530) return "provider";
  }
  if (status === 402) return "credit";
  if (status === 404 && /storage|s3|r2/i.test(name)) return "ignore";
  if (status === 401 || status === 403 || status === 408 || status === 429) return "provider";
  if (status && status >= 500) return "provider";
  if (status && status >= 400) return "ours";
  if (NETWORK_CODES.has(err.code) || NETWORK_CODES.has(err.errno)) return "provider";
  if (err.name === "TimeoutError" || err.name === "AbortError") return "provider";
  if (PROVIDER_WORDS.test(words)) return "provider";
  return "ours";
}

/* ── State, cached per process ───────────────────────────────────────────── */

const cache = new Map(); // service -> { row, at }
const probes = new Map(); // service -> async () => void (throws when still down)

function known(service) {
  if (!SERVICES[service]) throw new Error(`service-health: unknown service "${service}"`);
}

async function load(service, { fresh = false, now = Date.now() } = {}) {
  const hit = cache.get(service);
  if (!fresh && hit && now - hit.at < CACHE_MS) return hit.row;
  let rows;
  try {
    ({ rows } = await write(`SELECT * FROM platform.service_health WHERE service = $1`, [service]));
  } catch (err) {
    // Keep what we knew for another CACHE_MS, so a database that is down is
    // asked twice a minute, not on every call.
    cache.set(service, { row: hit ? hit.row : null, at: now });
    throw err;
  }
  const row = rows[0] || null;
  cache.set(service, { row, at: now });
  return row;
}

function remember(service, row) {
  cache.set(service, { row: row || null, at: Date.now() });
  return row;
}

/**
 * True while the service is paused and its call should not be made. Once its
 * re-test is due, ONE caller across the fleet claims the trial (moving the next
 * test 15 minutes on) and is let through; every other caller still sees paused.
 * A database that cannot be read never pauses anything: it fails open.
 */
async function isPaused(service) {
  known(service);
  let row;
  try {
    row = await load(service);
  } catch (err) {
    log("debug", { err, service }, "service health unreadable; calling the service anyway");
    return false;
  }
  if (!row || row.state !== "paused") return false;
  if (row.next_test_at && Date.parse(row.next_test_at) > Date.now()) return true;
  try {
    const { rows } = await write(
      `UPDATE platform.service_health
          SET next_test_at = now() + make_interval(mins => $2::int), tests = tests + 1, updated_at = now()
        WHERE service = $1 AND state = 'paused' AND (next_test_at IS NULL OR next_test_at <= now())
        RETURNING *`,
      [service, RETEST_MIN],
    );
    if (rows[0]) {
      remember(service, rows[0]);
      return false; // this call is the re-test
    }
    await load(service, { fresh: true });
    return true;
  } catch (err) {
    log("debug", { err, service }, "service re-test not claimed; calling the service anyway");
    return false;
  }
}

/** The SERVICE_PAUSED answer (424, Retry-After 900) in the agreed shape. */
function pausedError(service, since = null) {
  const err = new AppError("SERVICE_PAUSED", PAUSED_MESSAGE, 424, {
    service,
    retryable: true,
    retry_after_s: RETRY_AFTER_S,
    ...(since ? { since: new Date(since).toISOString() } : {}),
  });
  err.retryAfter = RETRY_AFTER_S;
  return err;
}

/** Throw SERVICE_PAUSED when the service is paused (and this is not its re-test). */
async function assertAvailable(service) {
  if (await isPaused(service)) {
    const hit = cache.get(service);
    throw pausedError(service, hit && hit.row && hit.row.paused_at);
  }
}

/* ── Failure and success ─────────────────────────────────────────────────── */

function reporter() {
  return require("../../shared/observability/error-reporter");
}

/**
 * A real call failed. Never throws: a broken health table must not turn one
 * failed call into two.
 * @returns {Promise<{kind: string, paused?: boolean}>}
 */
async function failure(service, err, { tenant = null, route = null, what = null } = {}) {
  let kind = "ignore";
  try {
    known(service);
    kind = classify(err);
    if (kind === "ignore") return { kind };
    const words = wordsOf(err);
    if (kind === "ours") {
      // Our request was wrong: a code fix. One fault per kind of failure, at
      // `error`; the escalation rules decide whether it emails.
      // The provider's words go in `extra`, not the message: the message is
      // the fingerprint, and one wrong request type must stay one fault.
      const e = new Error(`${SERVICES[service].label} refused our request${statusOf(err) ? ` (HTTP ${statusOf(err)})` : ""}`);
      e.name = "ServiceCallFailed";
      reporter().report(e, {
        origin: "server",
        severity: "error",
        route: route || `service/${service}`,
        tenant,
        extra: { service, what, status: statusOf(err), said: words },
      });
      return { kind };
    }
    const { rows } = await write(
      `INSERT INTO platform.service_health AS s (service, failures, window_start, last_error, last_failure_at, updated_at)
       VALUES ($1, 1, now(), $2, now(), now())
       ON CONFLICT (service) DO UPDATE SET
         failures = CASE WHEN s.window_start > now() - make_interval(mins => $3::int) THEN s.failures + 1 ELSE 1 END,
         window_start = CASE WHEN s.window_start > now() - make_interval(mins => $3::int) THEN s.window_start ELSE now() END,
         last_error = $2, last_failure_at = now(), updated_at = now()
       RETURNING *`,
      [service, words || null, WINDOW_MIN],
    );
    let row = remember(service, rows[0]);
    if (row.state === "paused") {
      // The re-test (a trial call) failed too: still paused, next test in 15.
      return { kind, paused: true };
    }
    if (kind !== "credit" && row.failures < PAUSE_AFTER) return { kind, paused: false };
    const { rows: paused } = await write(
      `UPDATE platform.service_health
          SET state = 'paused', paused_at = now(), recovered_at = NULL, tests = 0,
              next_test_at = now() + make_interval(mins => $2::int), updated_at = now()
        WHERE service = $1 AND state = 'ok'
        RETURNING *`,
      [service, RETEST_MIN],
    );
    if (!paused[0]) return { kind, paused: true }; // another process paused it first
    row = remember(service, paused[0]);
    const s = SERVICES[service];
    // One fault per service and cause: the message is fixed per cause (it is
    // the fingerprint), and the provider's own words travel in `extra`. A
    // rate limit says so, never "check the credit" (errors say what happened).
    const limited = isRateLimited(err);
    const todo = limited ? s.limitTodo || LIMIT_TODO : s.todo;
    const e = new Error(limited
      ? `${s.label} is paused: the provider's usage limit was reached (too many requests). ${todo}`
      : `${s.label} is paused: the provider refused or did not answer. ${todo}`);
    e.name = "ServicePaused";
    reporter().report(e, {
      origin: "server",
      severity: "error",
      route: `service/${service}`,
      tenant,
      extra: { service, cause: "paid_service", limit: limited, todo, last_error: words, failures: row.failures, what },
    });
    log("error", { service, last_error: words }, "paid service paused; re-tested every 15 minutes");
    return { kind, paused: true };
  } catch (e2) {
    log("warn", { err: e2, service }, "service health not recorded");
    return { kind };
  }
}

/**
 * A real call answered. Cheap when nothing was wrong (the cached row says ok
 * and nothing is counted). When it was paused, this is the recovery.
 */
async function success(service) {
  try {
    known(service);
    const row = await load(service);
    if (!row || (row.state === "ok" && !row.failures)) return false;
    if (row.state !== "paused") {
      const { rows } = await write(
        `UPDATE platform.service_health SET failures = 0, window_start = NULL, last_ok_at = now(), updated_at = now()
          WHERE service = $1 RETURNING *`,
        [service],
      );
      remember(service, rows[0]);
      return false;
    }
    return await recover(service);
  } catch (err) {
    log("warn", { err, service }, "service recovery not recorded; the next sweep tries again");
    return false;
  }
}

/** Paused → ok: close the fault and put the safe work back on its queues. */
async function recover(service) {
  const { rows } = await write(
    `UPDATE platform.service_health
        SET state = 'ok', failures = 0, window_start = NULL, recovered_at = now(), last_ok_at = now(),
            next_test_at = NULL, updated_at = now()
      WHERE service = $1 AND state = 'paused'
      RETURNING *`,
    [service],
  );
  if (!rows[0]) return false; // another process recovered it
  remember(service, rows[0]);
  await write(
    `UPDATE platform.error_event
        SET resolved_at = now(), resolved_via = 'service', resolved_by = NULL,
            resolved_pr = NULL, resolved_pr_url = NULL, resolved_commit = NULL
      WHERE resolved_at IS NULL AND name = 'ServicePaused' AND route = $1`,
    [`service/${service}`],
  ).catch((err) => log("warn", { err, service }, "paused-service fault not closed; it closes when quiet for 3 days"));
  const redone = await redo(service).catch((err) => {
    log("warn", { err, service }, "safe work not redone yet; the next sweep tries again");
    return 0;
  });
  log("info", { service, redone }, "paid service answering again");
  return true;
}

/* ── Safe redo ───────────────────────────────────────────────────────────── */

/**
 * The jobs that are safe to run twice: each REPLACES its result (a transcript,
 * a summary, a read document, a rendered PDF, a mailbox sync) and sends
 * nothing to anyone. Never add a job that sends an email, an SMS, a push, a
 * chat message, or moves money: decision 4 forbids redoing anything that
 * could happen twice.
 */
const SAFE_REDO = new Set([
  "ai-transcribe",
  "call-transcribe-part",
  "call-summary-regenerate",
  "mail-ocr-extract",
  "mail-sync",
  "pdf",
  "help-index",
]);

/**
 * Park a safe job until its service answers again. Idempotent per
 * (service, key): parking the same job twice keeps one.
 * @returns {Promise<boolean>} true when parked
 */
async function deferRedo(service, { queue, jobName, data, key, tenant = null }) {
  known(service);
  if (!SAFE_REDO.has(queue)) return false;
  const payload = { ...(data || {}) };
  delete payload.__ctx;
  const dedupe = String(key || `${queue}:${jobName}:${JSON.stringify(payload)}`).slice(0, 500);
  await write(
    `INSERT INTO platform.service_redo (service, queue, job_name, payload, dedupe_key, tenant)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)
     ON CONFLICT (service, dedupe_key) DO UPDATE SET payload = EXCLUDED.payload, redone_at = NULL, created_at = now()`,
    [service, queue, jobName || queue, JSON.stringify(payload), dedupe, tenant],
  );
  return true;
}

/** Put every parked job of a service back on its queue. */
async function redo(service, { limit = REDO_BATCH } = {}) {
  const { enqueue } = require("../../jobs/queue-producer");
  let total = 0;
  for (;;) {
    const { rows } = await write(
      `UPDATE platform.service_redo SET redone_at = now()
        WHERE redo_id IN (SELECT redo_id FROM platform.service_redo
                           WHERE service = $1 AND redone_at IS NULL
                           ORDER BY created_at LIMIT $2 FOR UPDATE SKIP LOCKED)
        RETURNING *`,
      [service, limit],
    );
    for (const r of rows) {
      if (!SAFE_REDO.has(r.queue)) continue;
      try {
        await enqueue(r.queue, r.job_name, r.payload);
        total += 1;
      } catch (err) {
        await write(`UPDATE platform.service_redo SET redone_at = NULL WHERE redo_id = $1`, [r.redo_id]).catch(() => {
          /* @silent:degraded-optional the row stays marked; the job is lost only if the queue AND the database both failed this second. */
        });
        throw err;
      }
    }
    if (rows.length < limit) return total;
  }
}

/* ── The sweep: re-tests and alerts ──────────────────────────────────────── */

/** A cheap call that throws while the service is still down. */
function registerProbe(service, fn) {
  known(service);
  probes.set(service, fn);
}

/**
 * Every minute from the monitoring job. For each paused service whose re-test
 * is due: run its probe if it has one, otherwise put ONE parked job back as the
 * trial (that job's own call claims it). Then move every service's alert.
 * Never throws.
 */
async function sweep() {
  const out = { retested: [], recovered: [], alerts: [] };
  let rows = [];
  try {
    ({ rows } = await write(`SELECT * FROM platform.service_health`));
  } catch (err) {
    log("warn", { err }, "service health not swept");
    return out;
  }
  for (const row of rows) {
    if (!SERVICES[row.service]) continue;
    remember(row.service, row);
    if (row.state === "paused" && (!row.next_test_at || Date.parse(row.next_test_at) <= Date.now())) {
      try {
        out.retested.push(row.service);
        const probe = probes.get(row.service);
        if (probe) {
          const { rows: claimed } = await write(
            `UPDATE platform.service_health
                SET next_test_at = now() + make_interval(mins => $2::int), tests = tests + 1, updated_at = now()
              WHERE service = $1 AND state = 'paused' AND (next_test_at IS NULL OR next_test_at <= now())
              RETURNING *`,
            [row.service, RETEST_MIN],
          );
          if (claimed[0]) {
            remember(row.service, claimed[0]);
            try {
              await probe();
              if (await recover(row.service)) out.recovered.push(row.service);
            } catch (err) {
              await failure(row.service, err, { what: "re-test" });
            }
          }
        } else {
          await redo(row.service, { limit: 1 }).catch((err) => log("warn", { err, service: row.service }, "re-test job not queued"));
        }
      } catch (err) {
        log("warn", { err, service: row.service }, "service re-test failed to run");
      }
    }
  }
  try {
    out.alerts = await alerts();
  } catch (err) {
    log("warn", { err }, "paused-service alerts not evaluated");
  }
  return out;
}

const fmtSince = (at) => {
  try {
    return require("./monitoring-alerts.service").lagosTime(at);
  } catch {
    return new Date(at).toISOString();
  }
};

/**
 * One alert per service through track(): an email when it pauses, at most one
 * reminder a day, an All Clear when it answers again. A pause that heals
 * inside its first re-test (15 minutes) is held, so a provider's blip is told
 * only in the 8am summary.
 */
async function alerts() {
  const track = require("./monitoring-alerts.service").track;
  const { rows } = await write(`SELECT * FROM platform.service_health`);
  const sent = [];
  for (const row of rows) {
    const s = SERVICES[row.service];
    if (!s) continue;
    const active = row.state === "paused";
    const redoCount = active
      ? Number(
          (await write(`SELECT count(*)::int AS n FROM platform.service_redo WHERE service = $1 AND redone_at IS NULL`, [row.service]))
            .rows[0].n,
        )
      : 0;
    const step = await track({
      key: `service.paused.${row.service}`,
      kind: "service.paused",
      active,
      holdMs: RETEST_MIN * 60_000,
      // @french:keep the platform console, in English, is who reads it
      title: `${s.label} is paused`,
      detail: active
        ? [
            `What to do: ${todoFor(row.service, row.last_error)}`,
            row.last_error ? `The provider said: ${row.last_error}` : null,
            row.paused_at ? `Paused at ${fmtSince(row.paused_at)} Lagos time.` : null,
            "Praxis LS re-tests it every 15 minutes. People using this feature see \"Temporarily unavailable, we're on it\"; the rest of the app works normally.",
            redoCount ? `Waiting to be redone once it answers: ${redoCount}.` : null,
          ]
            .filter(Boolean)
            .join("\n")
        : undefined,
      cleared: `${s.label} is working again`,
      clearedDetail: (r) =>
        `It answered again${row.recovered_at ? ` at ${fmtSince(row.recovered_at)} Lagos time` : ""}. The work that was waiting has been redone, and the fault is closed.${
          r && r.first_at ? ` It was paused from ${fmtSince(r.first_at)}.` : ""
        }`,
      event: "service.paused",
      path: "/#/error-center",
      actionLabel: "Open Faults",
    });
    if (step) sent.push([row.service, step]);
  }
  return sent;
}

/** Test seam. */
function __reset() {
  cache.clear();
  probes.clear();
}

module.exports = {
  SERVICES,
  SAFE_REDO,
  PAUSE_AFTER,
  WINDOW_MIN,
  RETEST_MIN,
  RETRY_AFTER_S,
  PAUSED_MESSAGE,
  classify,
  isRateLimited,
  wordsOf,
  isPaused,
  assertAvailable,
  pausedError,
  failure,
  success,
  recover,
  deferRedo,
  redo,
  registerProbe,
  sweep,
  alerts,
  __reset,
};
