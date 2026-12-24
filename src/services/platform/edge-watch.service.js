/**
 * Faults for what only the host sees (audit of 08/12/2026, Infra 1 and 2):
 * nginx answering 502/503/504 because the app did not, and containers that
 * restart, are killed for memory or report unhealthy.
 *
 * The host collector counts them each minute (scripts/ops/edge-log.js,
 * scripts/ops/container-state.js) into host-stats.json; the worker's
 * monitoring job hands that reading here after writing the minute's sample.
 *
 * The owner's split (decisions of 08/12): PLANNED work, a deploy's roll or a
 * restart we started, stays in Monitoring (the counts are in perf_sample, marked
 * planned). Anything else is a fault, through the reporter, so the alert rules
 * of PR #757 apply: one email when it starts, at most one reminder a day, an
 * All Clear when it stops. A minute that repeats it adds an occurrence to the
 * SAME fault: the message carries no count.
 *
 * The database being away (24/12/2026) is not the app failing to answer: the
 * app answers 504 for it (error-handler.js), and an outage that lasts is one
 * fault of its own (db-outage.js). So a minute's 504s are left out when the
 * database was away or has just restarted. 502 and 503 always count: they are
 * the app not being there, which a database restart must never cause again.
 *
 * Planned work is announced by writing data/monitoring/planned-work.json
 * ({ from, to?, what }): scripts/deploy.sh around its roll, the post-deploy
 * watch around its restart. A window with no `to` counts for PLANNED_MAX_MS at
 * most, so a deploy that died mid-roll cannot hide the next hour's errors. A
 * fleet-wide maintenance window in the console counts too.
 */

"use strict";

const fs = require("fs/promises");
const path = require("path");
const { config } = require("../../config/env");
const { kindOf, wasAwayWithin } = require("../../shared/db/db-outage");

/** 502/503/504 in one unplanned minute that make a fault. 500s are the app's own and already reported by it. */
const EDGE_MIN = 3;
/** Restarts of one service in 15 minutes that make a restart loop rather than a crash. */
const LOOP_MIN = 3;
const PLANNED_MAX_MS = 20 * 60_000;
const PLANNED_GRACE_MS = 60_000;
/** A reading covers the minute before it and is judged up to a minute later. */
const DB_AWAY_MS = 3 * 60_000;

function plannedFile() {
  return path.resolve(path.dirname(config.MONITOR_HOST_STATS_FILE || "./data/monitoring/host-stats.json"), "planned-work.json");
}

/** Is `now` inside planned work? Never throws. */
async function isPlanned(now = Date.now(), { file = plannedFile(), query = null } = {}) {
  try {
    const w = JSON.parse(await fs.readFile(file, "utf8"));
    const from = Date.parse(w.from);
    const to = w.to ? Date.parse(w.to) : from + PLANNED_MAX_MS;
    if (Number.isFinite(from) && now >= from - PLANNED_GRACE_MS && now <= Math.min(to, from + PLANNED_MAX_MS) + PLANNED_GRACE_MS) {
      return { planned: true, what: String(w.what || "planned work") };
    }
  } catch {
    // @silent:storage — no planned work announced.
  }
  if (query) {
    try {
      const { rows } = await query(
        `SELECT title FROM platform.maintenance_window
          WHERE tenant_id IS NULL AND cancelled_at IS NULL AND now() BETWEEN starts_at AND ends_at LIMIT 1`,
      );
      if (rows.length) return { planned: true, what: rows[0].title };
    } catch {
      // @silent:teardown — the database not answering must not turn an outage into planned work.
    }
  }
  return { planned: false, what: null };
}

function fault(name, message) {
  const err = new Error(message);
  err.name = name;
  return err;
}

/**
 * Judge one reading. Returns what it reported, for the job's log and the tests.
 * @param {{ doc: object|null, fresh: boolean }} reading  readHostStats()
 * @param {{ report: Function, planned: { planned: boolean, what: string|null }, databaseAway?: () => Promise<boolean> }} deps
 */
async function judge(reading, { report, planned, databaseAway = async () => false }) {
  const out = [];
  const doc = reading && reading.fresh ? reading.doc : null;
  if (!doc) return out;

  const edge = doc.edge;
  if (edge) {
    const notThere = (edge.s502 || 0) + (edge.s503 || 0);
    const gateway = notThere + (edge.s504 || 0);
    if (gateway >= EDGE_MIN && !planned.planned && (notThere >= EDGE_MIN || !(await databaseAway()))) {
      out.push("edge");
      await report(fault("EdgeGatewayErrors", "nginx answered 502/503/504 because the app did not"), {
        origin: "server",
        severity: "error",
        route: "edge/gateway",
        extra: { minute: doc.taken_at, s502: edge.s502, s503: edge.s503, s504: edge.s504, requests: edge.total, asked_for: edge.gateway },
      });
    }
  }

  for (const [service, c] of Object.entries(doc.containers || {})) {
    // A restart we started (a deploy recreates containers, which is not a
    // restart; the post-deploy watch's restart is) is planned work.
    if (c.restarts_new > 0 && !planned.planned) {
      const loop = c.restarts_15m >= LOOP_MIN;
      out.push(`${service}:${loop ? "loop" : "restart"}`);
      await report(
        fault(loop ? "ContainerRestartLoop" : "ContainerRestarted", loop ? `${service} keeps restarting` : `${service} crashed and was restarted`),
        {
          origin: "server",
          severity: loop ? "fatal" : "error",
          route: `container/${service}`,
          extra: { restarts_new: c.restarts_new, restarts_15m: c.restarts_15m, exit_code: c.exit_code, running: c.running, containers: c.containers },
        },
      );
    }
    if (c.oom_new > 0) {
      out.push(`${service}:oom`);
      await report(fault("ContainerOutOfMemory", `${service}: a process was killed for running out of memory`), {
        origin: "server",
        severity: "error",
        route: `container/${service}`,
        extra: { oom_kills: c.oom_new },
      });
    }
    if (c.health === "unhealthy" && !planned.planned) {
      out.push(`${service}:unhealthy`);
      await report(fault("ContainerUnhealthy", `${service} fails its healthcheck`), {
        origin: "server",
        severity: "error",
        route: `container/${service}`,
        extra: { running: c.running, containers: c.containers },
      });
    }
  }
  return out;
}

/** Planned work right now, the file and the console's fleet-wide windows. Never throws. */
function plannedNow() {
  const db = require("./db");
  return isPlanned(Date.now(), { query: db.opsQuery || db.query });
}

/** Was the database away, or did it restart, in the last few minutes? Never throws. */
async function databaseWasAway({ query = null } = {}) {
  if (wasAwayWithin(DB_AWAY_MS)) return true;
  try {
    const db = query ? null : require("./db");
    const { rows } = await (query || db.opsQuery || db.query)(
      "SELECT pg_postmaster_start_time() > now() - $1::int * interval '1 millisecond' AS restarted",
      [DB_AWAY_MS],
    );
    return !!(rows[0] && rows[0].restarted);
  } catch (err) {
    return !!kindOf(err);
  }
}

/** The monitoring job's entry point. Never throws. */
async function check(reading, planned) {
  try {
    const { report } = require("../../shared/observability/error-reporter");
    return await judge(reading, { report, planned: planned || (await plannedNow()), databaseAway: databaseWasAway });
  } catch (err) {
    require("../../shared/observability/capture").capture(err, { route: "job/monitoring/edge", origin: "worker" });
    return [];
  }
}

module.exports = { check, judge, databaseWasAway, isPlanned, plannedNow, plannedFile, EDGE_MIN, LOOP_MIN, PLANNED_MAX_MS };
