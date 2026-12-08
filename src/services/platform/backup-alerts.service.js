/**
 * The backup alerts, with a memory (doc/OPS_PLATFORM_PLAN.md decision 8).
 *
 * WHY THIS EXISTS. On 4 Dec 2026 the owner was told "no backup for 14 hours".
 * A good set ran at 10:39 UTC and nothing said so. The alert had no state: a
 * timer in memory repeated it, and nothing ever noticed it had ended. Every
 * urgent email now ends in a second one, "All clear".
 *
 * HOW. Each problem the Backups overview reports (backup-overview.problems) is
 * a condition, kept in platform.monitor_alert exactly like the monitoring
 * conditions (monitoring-alerts.service.js, whose `track` does the work):
 *
 *   starts          one Urgent email, at once
 *   still true      one "Still happening" email an hour later, and hourly
 *   stops           one All Clear, naming the set that fixed it and how long
 *                   it lasted
 *
 * State is in the database, so a restart or a deploy neither re-sends an alert
 * the owner already has nor forgets one that is still open. The state moves
 * only once an email (or a push) was DELIVERED, so a send nobody received is
 * tried again.
 *
 * Quiet problems (the backup screen's "not set up yet") are never emailed and
 * never kept here.
 *
 * Two callers: the sweep after each ops alert evaluation (every 30 minutes, and
 * straight after each backup cycle so the All Clear is not 30 minutes late) and
 * the backup cycle itself, which reports a failure the moment it happens
 * instead of waiting for the sweep.
 */
"use strict";

const _db = require("./db");
const { logger } = require("../../config/logger");
const alerts = require("./monitoring-alerts.service");

const write = (t, p) => (_db.opsQuery || _db.query)(t, p);

/** Our rows in platform.monitor_alert. Tenant staleness has its own prefix. */
const SET_PREFIX = "backup:set:";
const TENANT_KEY = "backup:tenants";
const PATH = "/#/ops/backups";
const ACTION = "Open Backups";

/**
 * The sweep runs every 30 minutes. A repeat "at most hourly" must not slip to
 * an hour and a half because one sweep started a few seconds early, so a
 * repeat is due 5 minutes short of the hour.
 */
const REPEAT_MS = 55 * 60_000;

/**
 * A failing restore test reminds ONCE A DAY, not hourly (the owner's decision,
 * 7 Dec 2026). The test runs once a night, so an hourly "Still happening"
 * repeated the same result 23 times before anything could have changed: the
 * 6 Dec failure piled about 40 of them into the console's notifications. The
 * All Clear is unchanged and still comes the moment a test passes. Five
 * minutes short of the day, for the same reason as REPEAT_MS.
 */
const DAILY_REPEAT_MS = 24 * 60 * 60_000 - 5 * 60_000;
const DAILY_EVENTS = new Set(["restore.test.failed"]);

/** How often an open condition of this kind repeats. */
const repeatFor = (event) => (DAILY_EVENTS.has(event) ? DAILY_REPEAT_MS : REPEAT_MS);

/** Which condition a problem is. Numbers are ignored: "9 hours" and "10 hours" are one problem. */
function keyOf(p) {
  const name = p.id ? `${p.event}:${p.id}` : `${p.event}:${String(p.subject).replace(/\d+(?:\.\d+)?/g, "#")}`;
  return `${SET_PREFIX}${name}`.slice(0, 200);
}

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
 * The words of the good news, from how the trouble was told. The stored title
 * is all that is known when it ends, so this reads the title back; the test
 * suite checks that every title overview.problems() writes has a line here.
 */
function clearedTitle(row) {
  const key = String(row.alert_key || "");
  const title = String(row.title || "");
  if (key === TENANT_KEY) return "Every organisation is back inside the backup window";
  if (key.startsWith(`${SET_PREFIX}backup.failed:set-failed`)) return "Backups are working again";
  if (key.startsWith(`${SET_PREFIX}backup.failed:cloud-copy-failed`)) return "The cloud has its backup copy again";
  let m;
  if (/^No backup set has ever been made/.test(title)) return "A backup has been made";
  if (/^No backup has been made for/.test(title)) return "Backups are being made again";
  if ((m = /^(.+) has lost or never received /.exec(title))) return `${m[1]} has its document copies again`;
  if (/^The ops server has not collected backups/.test(title)) return "The ops server is collecting backups again";
  if ((m = /^(.+) could not be checked$/.exec(title))) return `${m[1]} can be checked again`;
  if ((m = /^(.+) does not have the latest backup/.exec(title))) return `${m[1]} has the latest backup again`;
  if (/^The latest restore test/.test(title)) return "The restore test passed";
  if (/^No restore test has/.test(title)) return "A restore test has run";
  return `Resolved: ${title}`;
}

/**
 * What the All Clear says under its headline. `ctx` is the overview at the
 * moment the condition ended: the set that fixed it is the newest good one.
 */
function clearedDetail(row, ctx = {}, now = Date.now()) {
  const lines = [];
  const key = String(row.alert_key || "");
  const set = ctx.fixedBy;
  if (key === TENANT_KEY) {
    lines.push("Every organisation has a backup inside the window again.");
  } else if (row.kind === "restore.test.failed") {
    const t = ctx.test;
    if (t && t.set_id) lines.push(`The restore test of backup ${t.set_id} passed.`);
    else lines.push("A restore test has passed.");
  } else if (set && set.set_id) {
    const at = set.finished_at ? ` at ${alerts.lagosTime(set.finished_at)} Lagos time` : "";
    lines.push(`Backup ${set.set_id}, made${at}, fixed this.`);
  } else {
    lines.push("This has stopped.");
  }
  if (row.first_at) {
    lines.push(`It lasted ${lasted(row.first_at, now)}.`);
    lines.push(`Started: ${alerts.lagosTime(row.first_at)} Lagos time`);
  }
  return lines.join("\n");
}

/** A problem's detail as the plain lines `track` and the email layout read. */
function detailText(detail) {
  if (detail === null || detail === undefined || detail === "") return "";
  if (typeof detail === "string") return detail;
  const alertMail = require("./alert-mail");
  const parts = alertMail.fromDetail(detail);
  return [
    ...parts.facts.map(([k, v]) => `${k}: ${v}`),
    ...parts.items,
    ...parts.sections.flatMap((s) => [`${s.title}: ${s.items.join(", ")}`]),
  ].join("\n");
}

/** Move one condition and send what it calls for. Returns the step sent, or null. */
function trackOne(p, ctx) {
  return alerts.track({
    key: p.key,
    kind: p.event,
    event: p.event,
    active: true,
    title: p.subject,
    detail: detailText(p.detail),
    cleared: clearedTitle,
    clearedDetail: (row) => clearedDetail(row, ctx),
    path: PATH,
    actionLabel: ACTION,
    repeatMs: repeatFor(p.event),
  });
}

/**
 * Bring the stored state in line with what is wrong now.
 *
 * @param {Array} problems   what is wrong now (backup-overview.problems), quiet ones included
 * @param {object} [opts]
 * @param {string} [opts.scope]  "set" for the Backups overview, "tenants" for the per organisation check
 * @param {object} [opts.context] what the All Clear names: { fixedBy: latest good set, test: latest restore test }
 * @returns {Promise<Array<[string, string]>>} [key, step] for each email sent
 *
 * Only a COMPLETE look closes a condition. The caller leaves this uncalled when
 * its data could not be read, so a failed query is never mistaken for good news.
 */
async function sweep(problems, { scope = "set", context = {} } = {}) {
  const sent = [];
  const prefix = scope === "tenants" ? TENANT_KEY : SET_PREFIX;
  const live = new Map();
  for (const p of problems) {
    if (p.quiet) continue;
    const key = scope === "tenants" ? TENANT_KEY : keyOf(p);
    live.set(key, { ...p, key });
  }

  for (const p of live.values()) {
    try {
      const step = await trackOne(p, context);
      if (step) sent.push([p.key, step]);
    } catch (err) {
      logger.warn({ err: err.message, key: p.key }, "backup alert not tracked");
    }
  }

  // Everything open that is no longer wrong: the All Clears.
  const { rows: open } = await write(
    `SELECT alert_key, kind, title FROM platform.monitor_alert
      WHERE alert_key LIKE $1 AND cleared_at IS NULL AND NOT one_shot`,
    [`${prefix.replace(/[\\%_]/g, "\\$&")}%`],
  );
  for (const row of open) {
    if (live.has(row.alert_key)) continue;
    try {
      const step = await alerts.track({
        key: row.alert_key,
        kind: row.kind,
        event: row.kind,
        active: false,
        title: row.title,
        cleared: clearedTitle,
        clearedDetail: (r) => clearedDetail(r, context),
        path: PATH,
        actionLabel: ACTION,
        repeatMs: REPEAT_MS,
      });
      if (step) sent.push([row.alert_key, step]);
    } catch (err) {
      logger.warn({ err: err.message, key: row.alert_key }, "backup alert not cleared");
    }
  }
  return sent;
}

/**
 * The backup cycle's own report of a failure, the moment it happens. It goes
 * through the same state as the sweep, so the sweep's next look finds the
 * condition already told and does not tell it again. The condition is the one
 * overview.problems() derives from the same facts (a set row that is FAILED or
 * PARTIAL, a cloud copy row that is FAILED), so the sweep keeps it open until
 * those facts change.
 *
 * Never throws: a backup that failed must not fail again on its way to say so.
 */
async function reportFailure({ id, subject, detail }) {
  try {
    const p = { event: "backup.failed", id, subject, detail };
    const step = await trackOne({ ...p, key: keyOf(p) }, {});
    return step;
  } catch (err) {
    logger.error({ err: err.message }, "could not report the backup failure");
    return null;
  }
}

/**
 * One full evaluation: the Backups overview, and the per organisation check
 * the older backup service makes. Each is judged only if it could be read.
 * Never throws.
 */
async function evaluate() {
  const sent = [];
  try {
    const o = await require("./backup-overview.service").overview();
    sent.push(...(await sweep(o.problems, { scope: "set", context: { fixedBy: o.latest_good_set, test: o.last_test } })));
  } catch (err) {
    logger.error({ err }, "backup set alert evaluation failed");
  }

  try {
    const s = await require("./backup.service").backupStatus();
    const stale = s.tenants.filter((t) => t.stale);
    const problems = stale.length
      ? [
          {
            event: "backup.stale",
            subject: `${stale.length} organisation(s) outside the ${s.rpo_hours}h backup window`,
            detail: stale.map((t) => ({ slug: t.slug, last_ok_at: t.last_ok_at, never: t.never_backed_up })),
          },
        ]
      : [];
    sent.push(...(await sweep(problems, { scope: "tenants" })));
  } catch (err) {
    logger.error({ err }, "organisation backup alert evaluation failed");
  }
  return sent;
}

module.exports = { evaluate, sweep, reportFailure, keyOf, clearedTitle, clearedDetail, lasted, detailText, REPEAT_MS, DAILY_REPEAT_MS, repeatFor, SET_PREFIX, TENANT_KEY };
