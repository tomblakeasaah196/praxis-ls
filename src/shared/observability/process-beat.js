"use strict";
/**
 * Each API and worker process says it is alive once a minute
 * (platform.process_beat, migration 0130).
 *
 *   processBeat.start("api");     // server.js, once listening
 *   processBeat.start("worker");  // jobs/workers.js main()
 *
 * The Status screen's Worker check reads the newest worker beat: a worker
 * whose beat is older than three minutes is Down, which is the one failure the
 * worker cannot report about itself. A new row is a start, so restarts are
 * counted from `started_at` too.
 *
 * Also records what the process costs (resident memory, heap) and how late the
 * event loop runs, the first sign of a process doing too much on one thread.
 *
 * The same minute also drives this process's test of its own fault capture,
 * one minute after it starts and every ten minutes after (capture-self-test.js).
 *
 * Never throws: a beat that fails to write is the same as a missed beat, and
 * that is exactly what the check reads it as.
 */
const os = require("node:os");
const { monitorEventLoopDelay } = require("node:perf_hooks");
const { logger } = require("../../config/logger");
const captureTest = require("./capture-self-test");

const BEAT_MS = 60_000;
/** Rows of processes gone this long are deleted, so the table stays one row per live process. */
const FORGET_DAYS = 7;

let timer = null;
let histogram = null;
let queryFn = null;
const startedAt = new Date();

const dbQuery = (sql, params) => {
  if (queryFn) return queryFn(sql, params);
  const db = require("../../services/platform/db");
  return (db.opsQuery || db.query)(sql, params);
};

function instanceOf(role) {
  return `${role}:${os.hostname()}:${process.pid}`;
}

/** Write one beat now. */
async function beat(role) {
  const mem = process.memoryUsage();
  let loopDelay = null;
  if (histogram) {
    // p99 of the last minute, in ms; reset so each beat reports its own minute.
    loopDelay = Math.round(histogram.percentile(99) / 1e6);
    histogram.reset();
  }
  try {
    const { config } = require("../../config/env");
    await dbQuery(
      `INSERT INTO platform.process_beat
         (instance, role, host, pid, release, started_at, last_beat_at, memory_mb, heap_mb, loop_delay_ms)
       VALUES ($1, $2, $3, $4, $5, $6, now(), $7, $8, $9)
       ON CONFLICT (instance) DO UPDATE SET
         last_beat_at = now(), memory_mb = EXCLUDED.memory_mb,
         heap_mb = EXCLUDED.heap_mb, loop_delay_ms = EXCLUDED.loop_delay_ms`,
      [
        instanceOf(role),
        role,
        os.hostname(),
        process.pid,
        config.BUILD_SHA || null,
        startedAt.toISOString(),
        Math.round(mem.rss / 1048576),
        Math.round(mem.heapUsed / 1048576),
        loopDelay,
      ],
    );
    return true;
  } catch (err) {
    logger.warn({ err: err.message, role }, "process beat not written");
    return false;
  }
}

/** Begin beating every minute. Safe to call twice. */
function start(role) {
  if (timer) return;
  try {
    histogram = monitorEventLoopDelay({ resolution: 20 });
    histogram.enable();
  } catch {
    histogram = null; /* @silent:teardown loop delay is a nice-to-have figure */
  }
  beat(role);
  let minute = 0;
  timer = setInterval(() => {
    beat(role);
    if (minute % captureTest.EVERY_MINUTES === 0) void captureTest.run(role, instanceOf(role));
    minute += 1;
  }, BEAT_MS);
  if (timer.unref) timer.unref();
}

/** Forget processes that stopped beating a week ago. Run by the daily purge. */
async function purge() {
  const { rowCount } = await dbQuery(
    "DELETE FROM platform.process_beat WHERE last_beat_at < now() - make_interval(days => $1::int)",
    [FORGET_DAYS],
  );
  return { deleted: rowCount || 0 };
}

/** Tests only. */
function __reset({ query } = {}) {
  if (timer) clearInterval(timer);
  timer = null;
  histogram = null;
  queryFn = query || null;
}

module.exports = { start, beat, purge, instanceOf, __reset, BEAT_MS };
