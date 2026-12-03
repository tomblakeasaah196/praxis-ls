"use strict";
/**
 * When each REPEATING job last ran, how long it took and whether it worked
 * (platform.schedule_run, migration 0130), for the Schedulers check on Status.
 *
 * MyCity's first System Health shipped with its own schedulers unregistered and
 * nothing said so for an hour. A scheduler that stops is invisible: no error,
 * no log line, just an absence. This turns the absence into a date a check can
 * read.
 *
 * Called by jobs/workers.js for every job that BullMQ started from a repeat
 * (`job.repeatJobKey`), never for one-off jobs, so a tenant fan-out of
 * thousands of jobs does not become thousands of writes.
 *
 * Never throws: recording a run must not fail the run.
 */
const { logger } = require("../../config/logger");

let queryFn = null;

const dbQuery = (sql, params) => {
  if (queryFn) return queryFn(sql, params);
  const db = require("../../services/platform/db");
  return (db.opsQuery || db.query)(sql, params);
};

/** Only jobs a repeat started are scheduler runs. */
function isScheduled(job) {
  return Boolean(job && (job.repeatJobKey || (job.opts && job.opts.repeat)));
}

/**
 * @param {string} name   "queue:job"
 * @param {number} ms     how long it ran
 * @param {boolean} ok
 * @param {string} [note] the error message when it failed
 */
async function record(name, ms, ok, note = null) {
  try {
    const took = Math.max(0, Math.round(Number(ms) || 0));
    await dbQuery(
      `INSERT INTO platform.schedule_run
         (name, last_run_at, duration_ms, ok, note, runs, failures, last_failure_at, total_ms, max_ms)
       VALUES ($1, now(), $2::int, $3::boolean, $4, 1, $5::int,
               CASE WHEN $3::boolean THEN NULL ELSE now() END, $2::int, $2::int)
       ON CONFLICT (name) DO UPDATE SET
         last_run_at = now(), duration_ms = EXCLUDED.duration_ms, ok = EXCLUDED.ok, note = EXCLUDED.note,
         runs = platform.schedule_run.runs + 1,
         failures = platform.schedule_run.failures + EXCLUDED.failures,
         last_failure_at = COALESCE(EXCLUDED.last_failure_at, platform.schedule_run.last_failure_at),
         total_ms = platform.schedule_run.total_ms + EXCLUDED.total_ms,
         max_ms = GREATEST(platform.schedule_run.max_ms, EXCLUDED.max_ms)`,
      [String(name).slice(0, 200), took, Boolean(ok), note ? String(note).slice(0, 500) : null, ok ? 0 : 1],
    );
  } catch (err) {
    logger.debug({ err: err.message, name }, "schedule run not recorded");
  }
}

/** Tests only. */
function __reset({ query } = {}) {
  queryFn = query || null;
}

module.exports = { record, isScheduled, __reset };
