/**
 * Monitoring alerts (doc/OPS_PLATFORM_PLAN.md decisions 7 and 8).
 *
 *   evaluate()   every minute, after the sample: the URGENT alerts
 *   digest()     08:00 Africa/Lagos: everything else, in one summary
 *   brief()      the same summary on demand, for Download Brief
 *
 * URGENT, STRAIGHT AWAY (decision 8), from this module:
 *   app.down     the API did not answer ready for two minutes running
 *   disk.high    the main server's disk is over its warn target (85%)
 *   memory.high  its memory over its warn target (90%) for 5 minutes
 *   cpu.high     its processor over its warn target (85%) for 15 minutes
 *                (the ops server sends the same three about itself, from the
 *                outside watcher, with the same words: host-perf.js)
 *   calls.group_server  the group call server silent for 3 minutes
 *   fault.fatal  a fatal fault seen for the first time
 * The others decision 8 names are raised elsewhere: a backup failed or late
 * and a restore test failed by PR 1, and a server down by the outside watcher
 * (ops/monitoring/watcher) and the GitHub probe, which do not depend on this
 * server being alive to say it is not.
 *
 * THE OWNER'S RULE FOR EVERY ALERT (8 Dec 2026). One email when a problem
 * starts, at most ONE reminder a day while it lasts, and one All Clear when it
 * ends. The bell keeps ONE line per problem, updated in place ("Still
 * happening, 2 days") and closed by its All Clear, never a new line per
 * reminder. Why: the nightly restore test failed on 6 Dec and its hourly
 * "Still happening" reached both platform users for 2.5 days, 108 bell lines
 * and 55 emails each, while the servers were fine throughout.
 *
 * A condition may also be HELD (`holdMs`): it is noted when it starts and only
 * told once it has lasted that long. One that ends inside its hold fixed
 * itself before anyone could act, so nobody is emailed or belled; it is listed
 * in the 8am summary under Fixed Themselves (a row with sends = 0).
 *
 * A new fatal fault is an event, not a condition: it is sent once, never
 * repeated, never cleared. State lives in platform.monitor_alert, so a worker
 * restart or a deploy neither re-sends nor forgets.
 *
 * WHERE THEY GO. Email through alert-routing.raise(), which PR 1 extends to
 * every recipient in decision 7 (this module deliberately does not edit that
 * file), and a push to every console user who may read Monitoring, through
 * platform notifications, which reach the phone (platform.push_subscription).
 */
"use strict";

const _db = require("./db");
const { config } = require("../../config/env");
const { logger } = require("../../config/logger");
const hostPerf = require("./host-perf");

const read = (t, p) => _db.query(t, p);
const write = (t, p) => (_db.opsQuery || _db.query)(t, p);

/**
 * At most one reminder a day while a problem lasts (owner, 8 Dec 2026). Five
 * minutes short of the day: the sweeps that call `track` run every minute or
 * every 30 minutes, and a reminder must not slip a whole sweep because one
 * started a few seconds early.
 */
const REPEAT_MS = 24 * 60 * 60_000 - 5 * 60_000;
/** The group call server silent this long before anyone is told. */
const GROUP_SERVER_HOLD_MS = 3 * 60_000;
/** The host collector silent this long: monitoring is blind. */
const BLIND_AFTER_S = 10 * 60;
/** Urgent fault alerts in a rolling hour, the "more" alert included. */
const FAULT_ALERTS_PER_HOUR = 6;
const CONSOLE = "/#/ops";

/* ── Deciding ────────────────────────────────────────────────────────────── */

/**
 * What to do for one condition, given its stored row and whether it holds
 * now. Pure, for the tests.
 *
 *   "noted"     it has just started and is held: remember it, tell nobody yet
 *   "urgent"    tell everyone it has started (at once, or once held long enough)
 *   "still"     the daily reminder
 *   "clear"     it has ended and people were told: the All Clear
 *   "settled"   it ended inside its hold: it fixed itself, tell nobody
 *
 * A row with sends = 0 is a noted condition nobody has been told about yet.
 * @returns {"noted"|"urgent"|"still"|"clear"|"settled"|null}
 */
function decide(row, active, now = Date.now(), repeatMs = REPEAT_MS, holdMs = 0) {
  const open = row && !row.cleared_at;
  const told = open && Number(row.sends) > 0;
  if (active && !open) return holdMs > 0 ? "noted" : "urgent";
  if (active && !told) {
    const since = row.first_at ? new Date(row.first_at).getTime() : now;
    return now - since >= holdMs ? "urgent" : null;
  }
  if (active) {
    const last = row.last_sent_at ? new Date(row.last_sent_at).getTime() : 0;
    return now - last >= repeatMs ? "still" : null;
  }
  if (told) return "clear";
  if (open) return "settled";
  return null;
}

const WORD = { urgent: "Urgent", still: "Still happening", clear: "All clear" };

/** "35 minutes", "14 hours 20 minutes", "2 days 3 hours". */
function lasted(from, now = Date.now()) {
  const minutes = Math.max(0, Math.round((new Date(now).getTime() - new Date(from).getTime()) / 60_000));
  const unit = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (minutes < 60) return unit(Math.max(minutes, 1), "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    const m = minutes % 60;
    return m ? `${unit(hours, "hour")} ${unit(m, "minute")}` : unit(hours, "hour");
  }
  const days = Math.floor(hours / 24);
  const h = hours % 24;
  return h ? `${unit(days, "day")} ${unit(h, "hour")}` : unit(days, "day");
}

/**
 * How long a problem has lasted, as the bell line says it: "2 days". Whole
 * days once it is close to one, because a reminder comes once a day and
 * "23 hours 55 minutes" reads as a fault in the clock.
 */
function forHowLong(from, now = Date.now()) {
  const ms = new Date(now).getTime() - new Date(from).getTime();
  if (ms < 20 * 3_600_000) return lasted(from, now);
  const days = Math.max(1, Math.round(ms / 86_400_000));
  return `${days} day${days === 1 ? "" : "s"}`;
}

/**
 * The bell's words for one step. The line is the same row from Urgent to All
 * Clear (notifications.alertLine), so its title says where the problem stands.
 */
function bellTitle(step, title, firstAt, now = Date.now()) {
  if (step === "still" && firstAt) return `Still happening, ${forHowLong(firstAt, now)}: ${title}`;
  return `${WORD[step]}: ${title}`;
}

/**
 * Email and push one alert. Never throws: a failed delivery is logged, the state still moves.
 *
 * `alertKey` and `firstAt` name the problem and this time it happened. With
 * them, the bell keeps one line for it, rewritten at each step; without them
 * (a one-shot fault) each alert is a line of its own.
 */
async function deliver({ step, kind, title, detail, path = CONSOLE, event = null, actionLabel = null, alertKey = null, firstAt = null }) {
  const subject = `${WORD[step]}: ${title}`;
  const out = { email: false, push: 0 };
  try {
    // raise() sends to every recipient in Integrations → Ops alerts, through
    // the mail brake, and puts its own "Urgent:" in front, so the email's
    // subject carries only the follow-up words, never "Urgent: Urgent:".
    // `event` is for a caller whose alerts have their own name (the backup
    // alerts keep backup.stale and backup.failed, which the console link and
    // the people filtering their inbox already know).
    const routing = require("./alert-routing.service");
    const url = `${routing.consoleUrl()}${path}`;
    const r = await routing.raise({
      event: event || `monitor.${kind}`,
      severity: step === "clear" ? "notify" : "page",
      subject: step === "urgent" ? title : subject,
      detail: [detail, `Open the console: ${url}`].filter(Boolean).join("\n"),
      // The email's label says Urgent, Still Happening or All Clear, so its
      // headline is the plain title, never "Still happening: ..." twice.
      tone: step,
      headline: title,
      action: { label: actionLabel || (path.startsWith("/#/error-center") ? "Open Faults" : "Open Status"), url },
      // This caller keeps its own state (platform.monitor_alert) and has
      // already decided a person must hear this now: raise() must neither
      // fold it into the summary nor hold it back as a repeat.
      stateful: true,
    });
    out.email = Boolean(r && r.delivered);
  } catch (err) {
    logger.warn({ err: err.message, kind }, "monitoring alert email not sent");
  }
  try {
    const notifications = require("./notifications.service");
    const ids = await notifications.capableUserIds("ops.read");
    const line = {
      type: "system",
      title: bellTitle(step, title, firstAt),
      body: detail || title,
      metadata: { path, alert_kind: kind, step },
    };
    for (const id of ids) {
      await (alertKey && firstAt
        ? notifications.alertLine({ ...line, toUserId: id, alertKey, episode: episodeOf(firstAt) })
        : notifications.create({ ...line, toUserId: id }))
        .then(() => {
          out.push += 1;
        })
        .catch((err) => logger.warn({ err: err.message }, "monitoring alert push not sent"));
    }
  } catch (err) {
    logger.warn({ err: err.message, kind }, "monitoring alert push not sent");
  }
  return out;
}

/** Did at least one channel take the alert? */
const delivered = (out) => Boolean(out && (out.email || out.push > 0));

/**
 * The bell lines the hourly reminders left behind are merged before this
 * process sends its first step (notifications.mergeAlertRepeats), so an open
 * problem's next reminder or All Clear rewrites its one merged line instead of
 * adding another. Once per process; a failure is logged and tried again next
 * time, and never stops an alert.
 */
let merged = null;
function mergedOnce() {
  if (!merged) {
    merged = require("./notifications.service")
      .mergeAlertRepeats()
      .then((r) => {
        if (r.merged || r.removed) logger.info(r, "bell: repeated alert lines merged");
      })
      .catch((err) => {
        merged = null;
        logger.warn({ err: err.message }, "bell: repeated alert lines not merged; tried again next time");
      });
  }
  return merged;
}

/** One time a problem happened, as the bell line stores it: when it started (to the second). */
const episodeOf = (firstAt) => `${new Date(firstAt).toISOString().slice(0, 19)}Z`;

/**
 * When delivery of an alert last failed, per key, in this worker. A failed
 * alert is retried after RETRY_FAILED_MS, not every minute: a mail server that
 * refuses us must not be knocked on 60 times an hour.
 */
const failedAt = new Map();
const RETRY_FAILED_MS = 10 * 60_000;

function mayAttempt(key, now = Date.now()) {
  const at = failedAt.get(key);
  return !at || now - at >= RETRY_FAILED_MS;
}

/**
 * Move one condition's state and send what it calls for. The state moves only
 * once the alert was DELIVERED (email or a phone took it), so a send nobody
 * received is tried again rather than recorded as told.
 *
 * The row is opened (sends = 0) BEFORE the first send: its first_at is the
 * moment the problem began, which the bell line is keyed by and the reminder
 * and All Clear quote, and a held condition needs it to know when its hold
 * is over. A send that reached nobody leaves the row at sends = 0, so the next
 * sweep tries the Urgent again; one that ends before anyone was told settles
 * quietly, exactly like a held one that fixed itself.
 *
 * @param {number} [opts.holdMs]   tell nobody until it has lasted this long
 * @returns {Promise<string|null>} the step sent, if any
 */
async function track({ key, kind, active, title, detail, cleared, clearedDetail, event, path, actionLabel, repeatMs, holdMs = 0 }) {
  await mergedOnce();
  const { rows } = await write(`SELECT * FROM platform.monitor_alert WHERE alert_key = $1`, [key]);
  let row = rows[0] || null;
  const step = decide(row, active, Date.now(), repeatMs, holdMs);
  if (!step) return null;
  if (step === "settled") {
    // It ended before anyone was told: the 8am summary lists it, nobody else.
    await write(`UPDATE platform.monitor_alert SET cleared_at = now(), updated_at = now() WHERE alert_key = $1 AND cleared_at IS NULL`, [key]);
    return null;
  }
  if (!row || row.cleared_at) {
    // A new time this problem happened. Only a CLEARED row is reopened, so a
    // second process racing this one cannot restart a problem already open.
    const { rows: opened } = await write(
      `INSERT INTO platform.monitor_alert (alert_key, kind, title, detail, first_at, last_sent_at, sends, cleared_at)
       VALUES ($1, $2, $3, $4, now(), NULL, 0, NULL)
       ON CONFLICT (alert_key) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title, detail = EXCLUDED.detail,
         first_at = now(), last_sent_at = NULL, sends = 0, cleared_at = NULL, updated_at = now()
       WHERE platform.monitor_alert.cleared_at IS NOT NULL
       RETURNING *`,
      [key, kind, title, detail || null],
    );
    row = opened[0] || (await write(`SELECT * FROM platform.monitor_alert WHERE alert_key = $1`, [key])).rows[0] || null;
    if (step === "noted") return null;
  }
  if (!mayAttempt(key)) return null;
  // The All Clear names the good news ("answering again"), not the old trouble.
  // `cleared` and `clearedDetail` may be functions of the stored row, for a
  // caller whose good news depends on how the trouble began (the backup alerts).
  const isClear = step === "clear";
  const goodNews = isClear && typeof cleared === "function" ? cleared(row) : cleared;
  const clearTitle = isClear ? goodNews || (row && row.title) || title : title;
  const since = row && row.first_at ? ` It started at ${lagosTime(row.first_at)} Lagos time.` : "";
  const clearText = isClear && typeof clearedDetail === "function" ? clearedDetail(row) : `This has stopped.${since}`;
  const out = await deliver({
    step,
    kind,
    title: clearTitle,
    detail: step === "clear" ? clearText : `${detail || ""}${step === "still" ? since : ""}`.trim(),
    event,
    path,
    actionLabel,
    alertKey: key,
    firstAt: row && row.first_at,
  });
  if (!delivered(out)) {
    failedAt.set(key, Date.now());
    logger.warn({ key, step }, "monitoring alert reached nobody; it will be tried again");
    return null;
  }
  failedAt.delete(key);
  if (step === "urgent" || step === "still") {
    await write(
      `UPDATE platform.monitor_alert SET title = $2, detail = $3, last_sent_at = now(), sends = sends + 1, updated_at = now()
        WHERE alert_key = $1`,
      [key, title, detail || null],
    );
  } else {
    await write(`UPDATE platform.monitor_alert SET cleared_at = now(), updated_at = now() WHERE alert_key = $1`, [key]);
  }
  return step;
}

/**
 * A one-shot alert: sent once per key, for the life of the row, and recorded
 * only once delivered. `quiet` marks it seen without sending (sends = 0): the
 * overflow of a burst, told as "more new serious errors".
 * @returns {Promise<boolean>} true when it was sent (or, quiet, newly marked)
 */
async function once({ key, kind, title, detail, path, quiet = false }) {
  if (quiet) {
    const { rows } = await write(
      `INSERT INTO platform.monitor_alert (alert_key, kind, title, detail, one_shot, first_at, last_sent_at, sends, cleared_at)
       VALUES ($1, $2, $3, $4, true, now(), NULL, 0, now())
       ON CONFLICT (alert_key) DO NOTHING RETURNING alert_key`,
      [key, kind, title, detail || null],
    );
    return rows.length > 0;
  }
  const { rows: seen } = await write(`SELECT 1 FROM platform.monitor_alert WHERE alert_key = $1`, [key]);
  if (seen.length || !mayAttempt(key)) return false;
  const out = await deliver({ step: "urgent", kind, title, detail, path });
  if (!delivered(out)) {
    failedAt.set(key, Date.now());
    return false;
  }
  failedAt.delete(key);
  await write(
    `INSERT INTO platform.monitor_alert (alert_key, kind, title, detail, one_shot, first_at, last_sent_at, sends, cleared_at)
     VALUES ($1, $2, $3, $4, true, now(), now(), 1, now())
     ON CONFLICT (alert_key) DO NOTHING`,
    [key, kind, title, detail || null],
  );
  return true;
}

function lagosTime(at) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(at));
}

const gb = (mb) => `${Math.round((Number(mb) || 0) / 102.4) / 10} GB`;

/**
 * INCIDENT 2026-12-07. SmartLS's database connections were all held by
 * requests that would never give them back, and for 20 minutes every SmartLS
 * request failed while Postgres sat at 28 of 300 connections and the app
 * answered its ready check. Nobody was told.
 *
 * The tenant registry reports two faults per organisation, by fixed names
 * (registry.service.js): `TenantPoolExhausted` for each refused checkout, and
 * `TenantPoolReset` when the pool healed itself by closing every connection
 * and starting again. Either, recently, is this condition: one alert per
 * organisation, which says which it was, and one All Clear.
 */
const POOL_KEY = "tenant.pool:";
/** Refusals that make a burst, and how recent the last one must be. */
const POOL_BURST = 3;
const POOL_RECENT_MIN = 5;
/** How long a reset keeps the condition open: long enough to see it held. */
const POOL_RESET_MIN = 10;
/**
 * How long it may last before anyone is told (owner, 8 Dec 2026: what fixes
 * itself before anyone acts goes to the 8am summary only). The pool resets
 * itself within about a minute and the app restarts itself if that does not
 * hold, so a burst that has ended by now FIXED ITSELF; one still going is told.
 * Longer than POOL_RESET_MIN, so a reset that held always settles first.
 */
const POOL_HOLD_MIN = 15;

/**
 * Organisations whose database connections ran out just now, or were reset.
 * @returns {Promise<Array<{slug, display_name, recent: number, reset: boolean}>>}
 */
async function tenantPoolExhausted({ burst = POOL_BURST, minutes = POOL_RECENT_MIN, resetMinutes = POOL_RESET_MIN } = {}) {
  const { rows } = await read(
    `SELECT t.slug, t.display_name, e.name, max(e.last_seen) AS last_seen,
            COALESCE(sum(h.occurrences), 0)::int AS recent
       FROM platform.error_event e
       JOIN platform.tenant t ON t.tenant_id = e.tenant_id
       LEFT JOIN platform.error_hour h
              ON h.error_id = e.error_id AND h.hour >= date_trunc('hour', now() - interval '1 hour')
      WHERE (e.name = 'TenantPoolExhausted' AND e.last_seen > now() - make_interval(mins => $1::int))
         OR (e.name = 'TenantPoolReset' AND e.last_seen > now() - make_interval(mins => $2::int))
      GROUP BY t.slug, t.display_name, e.name`,
    [minutes, resetMinutes],
  );
  const by = new Map();
  for (const r of rows) {
    const o = by.get(r.slug) || { slug: r.slug, display_name: r.display_name, recent: 0, reset: false };
    if (r.name === "TenantPoolReset") o.reset = true;
    else o.recent += Number(r.recent) || 0;
    by.set(r.slug, o);
  }
  return [...by.values()].filter((o) => o.reset || o.recent >= burst);
}

const RESET_SUFFIX = "'s database connections were reset automatically";
const DOWN_SUFFIX = " cannot reach its database";
/** The organisation's name back out of a stored title, for its All Clear. */
const nameInTitle = (title) => String(title || "").replace(RESET_SUFFIX, "").replace(DOWN_SUFFIX, "");

/** Raise, repeat and clear the per organisation connection alerts. */
async function tenantPoolAlerts() {
  const sent = [];
  const now = await tenantPoolExhausted();
  const live = new Set();
  for (const r of now) {
    const key = `${POOL_KEY}${r.slug}`.slice(0, 200);
    const name = r.display_name || r.slug;
    live.add(key);
    // Told only once it has outlasted the hold, so by then a reset that is
    // still in the window and refusals still coming mean the reset did NOT fix
    // it. A reset alone that is still open is the summary's "fixed itself".
    const failing = r.recent > 0 || !r.reset;
    const step = await track({
      key,
      kind: "tenant.pool",
      active: true,
      holdMs: POOL_HOLD_MIN * 60_000,
      title: failing ? `${name}${DOWN_SUFFIX}` : `${name}${RESET_SUFFIX}`,
      cleared: `${name} is answering normally again`,
      detail: (failing
        ? [
            `Every request from ${name} is failing, sign-in and Quick PIN included: all of its database connections are in use and none is coming back.`,
            r.reset
              ? "Praxis LS has already reset its connections automatically, and that did not fix it. The other organisations are not affected."
              : "Praxis LS did not manage to reset them by itself. The other organisations are not affected.",
          ]
        : [
            `All of ${name}'s database connections were held and none was coming back, so Praxis LS closed them and opened fresh ones. Nobody had to do anything.`,
            "If it happens again within 10 minutes, the app restarts itself. The other organisations were not affected.",
          ]
      )
        .concat(r.recent ? [`Refused in the last hour: ${r.recent}.`] : [])
        .join("\n"),
      path: "/#/error-center",
      actionLabel: "Open Faults",
    });
    if (step) sent.push([key, step]);
  }
  // Every open one that is no longer happening: the All Clears. Only reached
  // when the read above succeeded, so a failed query is never good news.
  const { rows: open } = await read(
    `SELECT alert_key, title FROM platform.monitor_alert
      WHERE alert_key LIKE $1 AND cleared_at IS NULL AND NOT one_shot`,
    [`${POOL_KEY}%`],
  );
  for (const row of open) {
    if (live.has(row.alert_key)) continue;
    const step = await track({
      key: row.alert_key,
      kind: "tenant.pool",
      active: false,
      title: row.title,
      cleared: `${nameInTitle(row.title)} is answering normally again`,
      path: "/#/error-center",
      actionLabel: "Open Faults",
    });
    if (step) sent.push([row.alert_key, step]);
  }
  return sent;
}

/**
 * The urgent alerts. Called by the minute sample with what it just measured.
 * Never throws.
 */
/**
 * The call server for group calls, where one is installed. A signed question,
 * so a wrong key pair counts as down too. Held for three minutes: it answers
 * again half a second after a crash, and the people on a call are brought back
 * by their own app.
 */
async function groupServerAlert(room = require("../../modules/smartcomm/smartcomm.room.service")) {
  if (!room.configured()) return null;
  return track({
    key: "calls.group_server",
    kind: "calls.group_server",
    active: !(await room.answering()),
    holdMs: GROUP_SERVER_HOLD_MS,
    title: "The group call server is not answering",
    cleared: "The group call server is answering again",
    detail: "Nobody can start or join a group call. One-to-one calls still work. What to do: doc/GROUP_CALLS_SERVER_SETUP.md, 'When it is down'.",
  });
}

async function evaluate({ sample } = {}) {
  const sent = [];
  const performance = require("./monitoring-performance.service");
  const faults = require("./monitoring-faults.service");

  // App down: two ready checks in a row failed, so one slow answer during a
  // deploy does not page anyone.
  try {
    const { rows } = await read(`SELECT api_up FROM platform.perf_sample ORDER BY minute DESC LIMIT 2`);
    const twoDown = rows.length === 2 && rows.every((r) => r.api_up === false);
    const step = await track({
      key: "app.down",
      kind: "app.down",
      active: twoDown,
      title: "Praxis LS is not answering",
      cleared: "Praxis LS is answering again",
      detail: "The app did not answer its ready check for two minutes running. Organisations cannot use it.",
    });
    if (step) sent.push(["app.down", step]);
  } catch (err) {
    logger.warn({ err: err.message }, "app down check not evaluated");
  }

  // The host collector gone quiet: monitoring is blind. Without this, a stale
  // reading skipped the disk alert silently, and one already open was never
  // repeated or cleared: the 3 Dec failure mode, one level up. A missing file
  // counts from this worker's start, so a deploy that starts the worker before
  // the collector does not page anyone.
  let stats = null;
  try {
    stats = await performance.readHostStats();
    const blindFor = stats.doc ? stats.age_s : Math.round(process.uptime());
    // Only where a collector is EXPECTED: the main server's compose file says
    // so (MONITOR_EXPECT_COLLECTOR), or one has reported here before. A dev or
    // staging box without host-stats is not "blind", it simply has none.
    const expected =
      config.MONITOR_EXPECT_COLLECTOR ||
      (await read(`SELECT 1 FROM platform.perf_sample WHERE collector_age_s IS NOT NULL LIMIT 1`)).rows.length > 0;
    const step = await track({
      key: "monitor.blind",
      kind: "monitor.blind",
      active: expected && blindFor > BLIND_AFTER_S,
      title: "Monitoring cannot see the main server",
      cleared: "Monitoring can see the main server again",
      detail: stats.doc
        ? `The host collector last reported ${Math.round(stats.age_s / 60)} minutes ago, so disk, memory and processor are not being checked and no disk alert can be sent.`
        : "The host collector has not reported since the worker started, so disk, memory and processor are not being checked and no disk alert can be sent.",
    });
    if (step) sent.push(["monitor.blind", step]);
  } catch (err) {
    logger.warn({ err: err.message }, "collector check not evaluated");
  }

  // Disk, memory and processor over their targets: the same rules and words
  // as the ops server's (host-perf.js hostConditions). Disk on the first
  // reading over target; memory after 5 minutes, the processor after 15.
  // Only judged on a fresh reading; a stale one is the blind alert above, and
  // an open alert is left as it stands.
  try {
    const t = await performance.targets();
    const d = stats && stats.fresh && stats.doc.host && stats.doc.host.disk;
    const { rows: recent } = await read(
      `SELECT cpu_busy_pct, memory_in_use_mb, memory_total_mb FROM platform.perf_sample
        ORDER BY minute DESC LIMIT $1`,
      [Math.max(...Object.values(hostPerf.ALERT_HOLD).map((h) => Math.max(h.need, h.clearAfter)))],
    );
    const readings = stats && stats.fresh
      ? recent.map((r) => ({
          cpu_pct: r.cpu_busy_pct === null ? null : Number(r.cpu_busy_pct),
          memory_pct: hostPerf.memoryPct({ total_mb: r.memory_total_mb, in_use_mb: r.memory_in_use_mb }),
          memory: { in_use_mb: Number(r.memory_in_use_mb), total_mb: Number(r.memory_total_mb) },
        }))
      : [];
    const { rows: openRows } = await read(
      `SELECT alert_key FROM platform.monitor_alert WHERE alert_key = ANY($1::text[]) AND cleared_at IS NULL`,
      [["disk.high", "memory.high", "cpu.high"]],
    );
    const open = Object.fromEntries(openRows.map((r) => [r.alert_key, true]));
    for (const c of hostPerf.hostConditions({ who: "main", disk: d || null, readings, open, targets: t })) {
      const step = await track(c);
      if (step) sent.push([c.key, step]);
    }
  } catch (err) {
    logger.warn({ err: err.message }, "disk, memory and processor checks not evaluated");
  }

  // An organisation whose database connections have run out (incident
  // 2026-12-07): every request it makes waits 5 s and fails, sign-in included,
  // while the rest of the platform looks healthy. One condition per
  // organisation, cleared when the refusals stop.
  try {
    sent.push(...(await tenantPoolAlerts()));
  } catch (err) {
    logger.warn({ err: err.message }, "organisation connection checks not evaluated");
  }

  // The call server for group calls, where one is installed.
  try {
    const step = await groupServerAlert();
    if (step) sent.push(["calls.group_server", step]);
  } catch (err) {
    logger.warn({ err: err.message }, "group call server check not evaluated");
  }

  // A new serious (fatal) fault from the server: once per SIGNATURE, naming
  // every organisation it hit. Never from a browser: anyone can post a browser
  // error without signing in, so those go to the 8am summary only. The
  // subject is fixed: the fault's own text, which an outsider may have
  // written, stays in the body and is cut short. At most FAULT_ALERTS_PER_HOUR
  // a rolling hour in all; past that, faults are marked seen and told as one
  // "more new serious errors" alert, which counts against the same hour.
  try {
    const groups = await faults.newFatal({ minutes: 15 });
    if (groups.length) {
      const { rows } = await read(
        `SELECT count(*)::int AS n FROM platform.monitor_alert
          WHERE kind = 'fault.fatal' AND one_shot AND sends > 0 AND first_at > now() - interval '1 hour'`,
      );
      let budget = FAULT_ALERTS_PER_HOUR - ((rows[0] && rows[0].n) || 0);
      const held = [];
      for (const g of groups) {
        const key = `fault.fatal:${String(g.signature).slice(0, 200)}`;
        const orgs = (g.tenants || []).slice().sort();
        const detail = [
          `What: ${String(g.message || g.name || "unknown").replace(/\s+/g, " ").slice(0, 200)}`,
          orgs.length ? `Organisations: ${orgs.join(", ")}` : "Where: the platform itself",
          g.route && `Route: ${String(g.route).slice(0, 120)}`,
          `First seen ${lagosTime(g.first_seen)} Lagos time.`,
        ].filter(Boolean).join("\n");
        if (budget > 1) {
          const ok = await once({ key, kind: "fault.fatal", title: "New serious error in Praxis LS", detail, path: `/#/error-center?id=${encodeURIComponent(g.id)}` });
          if (ok) {
            budget -= 1;
            sent.push([key, "urgent"]);
          }
        } else if (await once({ key, kind: "fault.fatal", title: "New serious error in Praxis LS", detail, quiet: true })) {
          held.push(g);
        }
      }
      if (held.length && budget >= 1) {
        const key = `fault.fatal.more:${String(held[0].signature).slice(0, 180)}`;
        const ok = await once({
          key,
          kind: "fault.fatal",
          title: "More new serious errors in Praxis LS",
          detail: `${held.length} more new serious ${held.length === 1 ? "error was" : "errors were"} found. They are on Faults and in the 8am summary.`,
          path: "/#/error-center",
        });
        if (ok) sent.push([key, "urgent"]);
      }
    }
  } catch (err) {
    logger.warn({ err: err.message }, "new fatal faults not evaluated");
  }

  if (sample && sent.length) logger.info({ sent }, "monitoring alerts sent");
  return sent;
}

/* ── The 8am summary and the brief ───────────────────────────────────────── */

/** Today's date in Lagos, YYYY-MM-DD: the key that stops a second summary. */
function lagosDay(now = new Date()) {
  // @date-format:parts formatToParts only, nothing is rendered from this formatter
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Everything the summary says, gathered once. */
async function gather() {
  const checks = require("./monitoring-checks.service");
  const performance = require("./monitoring-performance.service");
  const faults = require("./monitoring-faults.service");
  const [status, perf, lastDay, alerts, fixed, notes, drive] = await Promise.all([
    checks.status(),
    performance.performance({ window: "day" }).catch(() => null),
    faults.lastDay().catch(() => ({ new: [], came_back: [], spiking: [] })),
    // What people were told: sends > 0. A held problem nobody was told about
    // yet is not an urgent alert, and one that fixed itself is listed below.
    read(
      `SELECT kind, title, first_at, cleared_at, sends FROM platform.monitor_alert
        WHERE sends > 0
          AND (first_at > now() - interval '24 hours' OR cleared_at > now() - interval '24 hours'
               OR cleared_at IS NULL)
        ORDER BY first_at DESC LIMIT 30`,
    ).then((r) => r.rows).catch(() => []),
    fixedThemselves().catch(() => []),
    read(
      `SELECT kind, title, detail, first_at FROM platform.monitor_alert
        WHERE alert_key LIKE 'note:%' AND first_at > now() - interval '24 hours'
        ORDER BY first_at DESC LIMIT 30`,
    ).then((r) => r.rows).catch(() => []),
    // Google Drive, the backups' third copy: what it holds and its last daily
    // retention, as the ops server last reported them.
    read(`SELECT configured, sets_held, detail FROM platform.backup_place WHERE place = 'drive'`)
      .then((r) => r.rows[0] || null)
      .catch(() => null),
  ]);
  return { status, perf, lastDay, alerts, fixed, notes, drive };
}

/**
 * Problems that ended in the last 24 hours before anyone was told: a held
 * condition that cleared inside its hold (sends = 0, not a one-shot fault).
 * The owner's rule: these reach the 8am summary and nothing else.
 */
async function fixedThemselves() {
  const { rows } = await read(
    `SELECT kind, title, first_at, cleared_at FROM platform.monitor_alert
      WHERE NOT one_shot AND sends = 0 AND cleared_at IS NOT NULL
        AND cleared_at > now() - interval '24 hours' AND alert_key NOT LIKE 'note:%'
      ORDER BY cleared_at DESC LIMIT 30`,
  );
  return rows;
}

/**
 * A notice for the 8am summary, and nowhere else (alert-routing.raise() sends
 * every `notify` event here): the calls check, a soft plan limit, a degraded
 * organisation. One per event and subject a Lagos day, numbers ignored, so a
 * notice raised every 30 minutes is listed once. Never throws.
 * @returns {Promise<boolean>} true when it is new today
 */
async function note({ event, subject, detail = null, tenant = null }) {
  try {
    const words = `${tenant ? `${tenant} ` : ""}${String(subject || "")}`.replace(/\d+(?:\.\d+)?/g, "#").slice(0, 150);
    const key = `note:${lagosDay()}:${event}:${words}`.slice(0, 200);
    const text = detail === null || detail === undefined ? null : typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 2000);
    const { rows } = await write(
      `INSERT INTO platform.monitor_alert (alert_key, kind, title, detail, one_shot, first_at, last_sent_at, sends, cleared_at)
       VALUES ($1, $2, $3, $4, true, now(), NULL, 0, now())
       ON CONFLICT (alert_key) DO UPDATE SET title = EXCLUDED.title, detail = EXCLUDED.detail, updated_at = now()
       RETURNING (xmax = 0) AS fresh`,
      [key, String(event), `${String(subject || event).slice(0, 280)}${tenant ? ` (${tenant})` : ""}`, text],
    );
    return Boolean(rows[0] && rows[0].fresh);
  } catch (err) {
    logger.warn({ err: err.message, event }, "summary notice not recorded");
    return false;
  }
}

/** The morning summary's Google Drive section, or null when Drive is not set up. */
function driveSection(drive) {
  if (!drive || !drive.configured) return null;
  const d = drive.detail || {};
  const r = d.retention;
  const facts = [["Holds", `${drive.sets_held ?? "?"} backup sets, ${d.documents_held ?? "?"} document copies`]];
  const items = [];
  if (r) {
    facts.push(["Last Clean-Up", `${lagosTime(r.at)}: kept ${r.kept} sets`]);
    if (r.stopped) items.push({ tag: "Stopped", tone: "bad", text: `Nothing was removed: ${r.stopped}.` });
    else if (r.removed.length || r.chunks_removed.length) {
      for (const id of r.removed) items.push({ tag: "Removed", tone: "neutral", text: `Backup set ${id}` });
      for (const c of r.chunks_removed) items.push({ tag: "Removed", tone: "neutral", text: `Document copy ${c}` });
    } else items.push({ tag: "Kept", tone: "ok", text: "Nothing was old enough to remove." });
    for (const e of r.errors || []) items.push({ tag: "Failed", tone: "bad", text: e });
  }
  return { title: "Google Drive", lead: "Keeps every backup of the last 30 days and one a month for 12 months.", facts, items };
}

const pctOr = (n, digits = 2) => (n === null || n === undefined ? "not measured" : `${Number(n).toFixed(digits)}%`);

/**
 * The summary as plain text. Pure, for the tests and for the brief. Plain words,
 * no dashes as punctuation: it is read by a person on a phone.
 */
function render({ status, perf, lastDay, alerts, fixed = [], notes = [] }, { heading }) {
  const lines = [];
  const notUp = status.checks.filter((c) => c.state !== "up");
  const overall = status.checks_down ? `${status.checks_down} down` : notUp.length ? `${notUp.length} need attention` : "All up";
  lines.push(heading);
  lines.push(`Overall: ${overall}. Build ${status.release ? status.release.slice(0, 12) : "unknown"}.`);
  lines.push("");

  lines.push("CHECKS");
  if (!notUp.length) lines.push(`All ${status.checks.length} checks are up.`);
  for (const c of notUp) lines.push(`${c.state.toUpperCase()}  ${c.name}: ${c.detail}`);
  lines.push("");

  if (perf) {
    const k = perf.kpis;
    const t = perf.targets;
    lines.push("LAST 24 HOURS");
    lines.push(`Availability: ${pctOr(k.availability_pct)} (target ${t.availability_pct}%)`);
    lines.push(`Response time, 95th percentile: ${k.response_p95_ms === null ? "not measured" : `${k.response_p95_ms} ms`} (target ${t.response_p95_ms} ms)`);
    lines.push(`Failed requests: ${pctOr(k.failed_pct)} (target ${t.error_pct}%)`);
    lines.push(`Requests: ${k.requests} in all, ${k.requests_per_min} a minute, peak ${k.peak_per_min} a minute`);
    if (perf.disk) {
      const d = perf.disk;
      const full = d.full_in_days ? `full in about ${d.full_in_days} days at ${d.growth_mb_per_day} MB a day` : "not filling up";
      lines.push(`Disk: ${pctOr(d.used_pct, 1)} used, ${gb(d.free_mb)} left, ${full}`);
    }
    if (perf.memory) lines.push(`Memory: ${pctOr(perf.memory.in_use_pct, 1)} in use`);
    if (perf.processor) lines.push(`Processor: ${pctOr(perf.processor.busy_pct, 1)} busy now${perf.processor.peak ? `, peak ${pctOr(perf.processor.peak.pct, 1)}` : ""}`);
    lines.push("");
  }

  lines.push("FAULTS");
  lines.push(`Open: ${status.faults.open ?? "?"}. New today: ${status.faults.new_today ?? "?"}. Came back: ${status.faults.came_back ?? "?"}. Spiking: ${status.faults.spiking ?? "?"}.`);
  const fault = (f) => `${f.level.toUpperCase()}  ${String(f.message).slice(0, 140)}${f.tenant_slug ? ` [${f.tenant_slug}]` : ""} (${f.last_day} in 24h)`;
  if (lastDay.new.length) {
    lines.push("New:");
    for (const f of lastDay.new.slice(0, 10)) lines.push(`  ${fault(f)}`);
  }
  if (lastDay.came_back.length) {
    lines.push("Came back after being marked fixed:");
    for (const f of lastDay.came_back.slice(0, 10)) lines.push(`  ${fault(f)}`);
  }
  if (lastDay.spiking.length) {
    lines.push("Spiking:");
    for (const f of lastDay.spiking.slice(0, 10)) lines.push(`  ${fault(f)}`);
  }
  lines.push("");

  lines.push("URGENT ALERTS");
  if (!alerts.length) lines.push("None in the last 24 hours.");
  for (const a of alerts) {
    lines.push(`${a.cleared_at ? "Over" : "Still on"}: ${a.title} (from ${lagosTime(a.first_at)}${a.cleared_at ? ` to ${lagosTime(a.cleared_at)}` : ""})`);
  }
  if (fixed.length) {
    lines.push("");
    lines.push("FIXED THEMSELVES");
    for (const a of fixed) lines.push(`${a.title} (from ${lagosTime(a.first_at)} to ${lagosTime(a.cleared_at)})`);
  }
  if (notes.length) {
    lines.push("");
    lines.push("NOTICES");
    for (const n of notes) lines.push(`${n.title} (${lagosTime(n.first_at)})`);
  }
  return lines.join("\n");
}

const STATE_TONE = { down: "bad", degraded: "warn", warn: "warn", unknown: "neutral", up: "ok" };
const LEVEL_TONE = { fatal: "bad", error: "bad", warn: "warn", warning: "warn", info: "info" };

/**
 * The summary as a branded email (src/services/platform/alert-mail.js): the
 * same facts as render(), as headed sections with coloured tags. Pure, for
 * the tests. `render()` stays the Download Brief's plain text.
 */
function summaryMail({ status, perf, lastDay, alerts, fixed = [], notes = [], drive = null }, { day, consoleUrl }) {
  const notUp = status.checks.filter((c) => c.state !== "up");
  const sections = [];

  sections.push({
    title: "Checks",
    items: notUp.length
      ? notUp.map((c) => ({ tag: c.state, tone: STATE_TONE[c.state] || "warn", text: `${c.name}: ${c.detail}` }))
      : [{ tag: "up", tone: "ok", text: `All ${status.checks.length} checks are up.` }],
  });

  if (perf) {
    const k = perf.kpis;
    const t = perf.targets;
    const facts = [
      ["Availability", `${pctOr(k.availability_pct)} (target ${t.availability_pct}%)`],
      ["Response Time, 95th Percentile", `${k.response_p95_ms === null ? "not measured" : `${k.response_p95_ms} ms`} (target ${t.response_p95_ms} ms)`],
      ["Failed Requests", `${pctOr(k.failed_pct)} (target ${t.error_pct}%)`],
      ["Requests", `${k.requests} in all, ${k.requests_per_min} a minute, peak ${k.peak_per_min} a minute`],
    ];
    if (perf.disk) {
      const d = perf.disk;
      const full = d.full_in_days ? `full in about ${d.full_in_days} days at ${d.growth_mb_per_day} MB a day` : "not filling up";
      facts.push(["Disk", `${pctOr(d.used_pct, 1)} used, ${gb(d.free_mb)} left, ${full}`]);
    }
    if (perf.memory) facts.push(["Memory", `${pctOr(perf.memory.in_use_pct, 1)} in use`]);
    if (perf.processor) facts.push(["Processor", `${pctOr(perf.processor.busy_pct, 1)} busy now${perf.processor.peak ? `, peak ${pctOr(perf.processor.peak.pct, 1)}` : ""}`]);
    sections.push({ title: "Last 24 Hours", facts });
  }

  const f = status.faults;
  const fault = (x) => ({
    tag: x.level,
    tone: LEVEL_TONE[x.level] || "neutral",
    text: `${String(x.message).slice(0, 140)}${x.tenant_slug ? ` [${x.tenant_slug}]` : ""} (${x.last_day} in 24h)`,
  });
  sections.push({
    title: "Faults",
    lead: `Open: ${f.open ?? "?"}. New today: ${f.new_today ?? "?"}. Came back: ${f.came_back ?? "?"}. Spiking: ${f.spiking ?? "?"}.`,
    groups: [
      lastDay.new.length && { title: "New", items: lastDay.new.slice(0, 10).map(fault) },
      lastDay.came_back.length && { title: "Came back after being marked fixed", items: lastDay.came_back.slice(0, 10).map(fault) },
      lastDay.spiking.length && { title: "Spiking", items: lastDay.spiking.slice(0, 10).map(fault) },
    ].filter(Boolean),
  });

  sections.push({
    title: "Urgent Alerts",
    lead: alerts.length ? null : "None in the last 24 hours.",
    items: alerts.map((a) => ({
      tag: a.cleared_at ? "Over" : "Still on",
      tone: a.cleared_at ? "ok" : "bad",
      text: `${a.title} (from ${lagosTime(a.first_at)}${a.cleared_at ? ` to ${lagosTime(a.cleared_at)}` : ""})`,
    })),
  });

  // What went wrong and came right again before anyone had to act: told here
  // only, never by email or the bell (owner, 8 Dec 2026).
  if (fixed.length) {
    sections.push({
      title: "Fixed Themselves",
      items: fixed.map((a) => ({
        tag: "Fixed",
        tone: "ok",
        text: `${a.title} (from ${lagosTime(a.first_at)} to ${lagosTime(a.cleared_at)})`,
      })),
    });
  }
  if (notes.length) {
    sections.push({
      title: "Notices",
      items: notes.map((n) => ({ tag: "Notice", tone: "info", text: `${n.title} (${lagosTime(n.first_at)})` })),
    });
  }

  const ds = driveSection(drive);
  if (ds) sections.push(ds);

  const n = status.checks_down || notUp.length;
  const title = status.checks_down
    ? `${n} ${n === 1 ? "check is" : "checks are"} down`
    : n
      ? `${n} ${n === 1 ? "check needs" : "checks need"} attention`
      : "All checks are up";
  return {
    tone: "summary",
    label: "Morning Summary",
    title,
    lead: `Your summary for ${day.split("-").reverse().join("/")}, 8am Lagos time. Build ${status.release ? status.release.slice(0, 12) : "unknown"}.`,
    sections,
    action: { label: "Open Status", url: `${consoleUrl}${CONSOLE}` },
    event: "monitor.summary",
    sender: "main",
    consoleUrl,
  };
}

/** Download Brief: the summary as it stands now. */
async function brief() {
  return render(await gather(), { heading: `Praxis LS status brief, ${lagosTime(new Date())} Lagos time` });
}

/** Where the summary is emailed: every email destination alert routing knows. */
async function summaryRecipients() {
  const routing = require("./alert-routing.service");
  const list = await routing.recipients("notify");
  return [...new Set(list.filter((d) => d.kind === "email").map((d) => String(d.to).trim()).filter(Boolean))];
}

/**
 * The 8am summary. Once per Lagos day, whatever restarts or retries: the row is
 * claimed first, and given back if nothing could be sent, so BullMQ's retry
 * tries again.
 */
async function digest({ now = new Date() } = {}) {
  const day = lagosDay(now);
  const claimed = await write(
    `INSERT INTO platform.monitor_digest (day) VALUES ($1::date) ON CONFLICT (day) DO NOTHING RETURNING day`,
    [day],
  );
  if (!claimed.rows.length) return { sent: false, reason: "already sent today", day };

  try {
    const data = await gather();
    const notUp = data.status.checks.filter((c) => c.state !== "up").length;
    const headline = data.status.checks_down ? `${data.status.checks_down} down` : notUp ? `${notUp} need attention` : "all up";
    const subject = `Praxis LS morning summary: ${headline}`;
    const routingForUrl = require("./alert-routing.service");
    const { html, text } = require("./alert-mail").render(summaryMail(data, { day, consoleUrl: routingForUrl.consoleUrl() }));

    const to = await summaryRecipients();
    let emailed = false;
    if (to.length) {
      // Through the same brake as every alert email: one sign-in for all the
      // recipients, none while the mail server is refusing us.
      const routing = require("./alert-routing.service");
      const held = await routing.mailBrake.held();
      if (held) {
        logger.warn({ held }, "morning summary email held by the mail brake");
      } else {
        const mail = require("./platform-mail.service");
        const r = await mail.send({ to, subject, text, html });
        await routing.mailBrake.record(r);
        emailed = Boolean(r && r.ok);
      }
    }

    let pushed = 0;
    try {
      const notifications = require("./notifications.service");
      for (const id of await notifications.capableUserIds("ops.read")) {
        await notifications.create({
          toUserId: id,
          type: "system",
          title: subject,
          body: `Faults open ${data.status.faults.open ?? "?"}, new ${data.status.faults.new_today ?? "?"}, came back ${data.status.faults.came_back ?? "?"}.`,
          metadata: { path: CONSOLE, summary: true },
        });
        pushed += 1;
      }
    } catch (err) {
      logger.warn({ err: err.message }, "morning summary push not sent");
    }

    if (!emailed && !pushed) throw new Error(to.length ? "the summary email was not accepted" : "no recipient for the summary");
    await write(`UPDATE platform.monitor_digest SET summary = $2::jsonb WHERE day = $1::date`, [
      day,
      JSON.stringify({ subject, emailed, pushed, recipients: to.length }),
    ]);
    return { sent: true, day, emailed, pushed };
  } catch (err) {
    await write(`DELETE FROM platform.monitor_digest WHERE day = $1::date`, [day]).catch(() => {
      /* @silent:teardown the retry will find the row and skip; logged below */
    });
    logger.error({ err: err.message, day }, "morning summary not sent");
    throw err;
  }
}

/** Keep a quarter of alert history and summaries. */
async function purge({ days = 90 } = {}) {
  const a = await write(
    `DELETE FROM platform.monitor_alert WHERE cleared_at IS NOT NULL AND cleared_at < now() - make_interval(days => $1::int)`,
    [days],
  );
  const d = await write(`DELETE FROM platform.monitor_digest WHERE day < (now() - make_interval(days => $1::int))::date`, [days]);
  return { alerts: a.rowCount || 0, digests: d.rowCount || 0 };
}

module.exports = { tenantPoolExhausted, tenantPoolAlerts, groupServerAlert, POOL_HOLD_MIN, BLIND_AFTER_S, FAULT_ALERTS_PER_HOUR, evaluate, digest, brief, render, summaryMail, driveSection, decide, track, once, note, fixedThemselves, deliver, lagosDay, gather, summaryRecipients, purge, REPEAT_MS, lagosTime, lasted, forHowLong, bellTitle };
