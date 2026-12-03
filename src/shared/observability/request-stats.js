"use strict";
/**
 * Every /api/ request, counted in memory and written once a minute, so
 * Monitoring · Performance can show how fast the app answered and what share
 * of requests failed (ported from MyCity's request-stats, migration 0130).
 *
 *   requestStats.record(ms, statusCode, { method, route });  // middleware/access-log.js
 *   await requestStats.flush();                              // on the timer
 *
 * Two tables, both ADDED to rather than replaced, so the primary API, the
 * standby and a restart inside one minute all land in one row:
 *
 *   platform.request_stat  a minute of all /api/ requests
 *   platform.route_stat    a quarter hour of one route, as templated by
 *                          metrics.templatePath, so the rows stay bounded
 *
 * Each row carries latency BUCKETS: how many requests took at most each bound
 * in BOUNDS_MS, and how many took longer. Bucket counts add across processes,
 * so the 95th percentile is worked out from them at read time
 * (platform.perf_percentile). A p95 stored by each process could not be
 * combined, which is why the Prometheus figures in metrics.js are not used:
 * they live in the process that served the request, and the screen is drawn
 * from the database.
 *
 * Never throws and never delays a request. A minute that fails to write is
 * logged and dropped: losing a minute of a chart matters less than holding a
 * process open with a retry queue.
 */
const { logger } = require("../../config/logger");

/** A request at or over this is counted as slow. */
const SLOW_MS = 1000;
const FLUSH_MS = 60_000;
/** How long one route_stat row covers. */
const ROUTE_BUCKET_MS = 15 * 60_000;
/** Distinct routes held between flushes; past this they are counted as "(other)". */
const MAX_ROUTES = 300;

/**
 * Upper bounds of the latency buckets, in ms. 800 is the response time
 * target's default, so "under target" is read exactly. One more count past
 * the last bound holds everything slower.
 */
const BOUNDS_MS = Object.freeze([25, 50, 100, 200, 300, 500, 800, 1000, 1500, 2000, 3000, 5000, 10000]);

let minutes = new Map();
let routes = new Map();
let timer = null;
let queryFn = null;

const dbQuery = (sql, params) => {
  if (queryFn) return queryFn(sql, params);
  const db = require("../../services/platform/db");
  return (db.opsQuery || db.query)(sql, params);
};

const minuteOf = (at = Date.now()) => new Date(Math.floor(at / 60_000) * 60_000).toISOString();
const quarterOf = (at = Date.now()) => new Date(Math.floor(at / ROUTE_BUCKET_MS) * ROUTE_BUCKET_MS).toISOString();

/** The first bound a duration is at or under, or the one past the last. */
function bucketOf(ms) {
  for (let i = 0; i < BOUNDS_MS.length; i += 1) if (ms <= BOUNDS_MS[i]) return i;
  return BOUNDS_MS.length;
}

const empty = () => ({
  requests: 0,
  errors: 0,
  client_errors: 0,
  slow: 0,
  total_ms: 0,
  max_ms: 0,
  buckets: new Array(BOUNDS_MS.length + 1).fill(0),
});

function add(b, took, status) {
  b.requests += 1;
  if (status >= 500) b.errors += 1;
  else if (status >= 400) b.client_errors += 1;
  if (took >= SLOW_MS) b.slow += 1;
  b.total_ms += Math.round(took);
  if (took > b.max_ms) b.max_ms = Math.round(took);
  b.buckets[bucketOf(took)] += 1;
}

/**
 * One finished request.
 * @param {number} ms how long it took
 * @param {number} status the status sent
 * @param {{ method?: string, route?: string }} [where] the templated route; omitted, the minute only
 */
function record(ms, status, where) {
  try {
    const took = Math.max(0, Number(ms) || 0);
    const now = Date.now();
    const minute = minuteOf(now);
    if (!minutes.has(minute)) minutes.set(minute, empty());
    add(minutes.get(minute), took, Number(status) || 0);
    if (where && where.method) {
      const bucket = quarterOf(now);
      let route = String(where.route || "(no route)").slice(0, 200);
      let key = `${bucket} ${where.method} ${route}`;
      if (!routes.has(key) && routes.size >= MAX_ROUTES) {
        route = "(other)";
        key = `${bucket} ${where.method} ${route}`;
      }
      if (!routes.has(key)) routes.set(key, { bucket, method: where.method, route, ...empty() });
      add(routes.get(key), took, Number(status) || 0);
    }
    start();
  } catch {
    /* @silent:teardown counting a request must never break it */
  }
}

function start() {
  if (timer) return;
  timer = setInterval(() => {
    flush().catch(() => {
      /* @silent:teardown flush logs its own failures */
    });
  }, FLUSH_MS);
  if (timer.unref) timer.unref();
}

/** Two arrays added element by element in SQL, so concurrent writers never lose a count. */
const MERGE_BUCKETS = (table) => `buckets = (
  SELECT COALESCE(array_agg(COALESCE(a, 0) + COALESCE(b, 0) ORDER BY i), '{}')
    FROM unnest(platform.${table}.buckets, EXCLUDED.buckets) WITH ORDINALITY AS t(a, b, i))`;

/** Write what is buffered. Called on the timer. */
async function flush() {
  if (minutes.size === 0 && routes.size === 0) return 0;
  const batch = minutes;
  const routeBatch = routes;
  minutes = new Map();
  routes = new Map();
  let written = 0;
  for (const [minute, b] of batch) {
    try {
      await dbQuery(
        `INSERT INTO platform.request_stat (minute, requests, errors, client_errors, slow, total_ms, max_ms, buckets)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (minute) DO UPDATE SET
           requests = platform.request_stat.requests + EXCLUDED.requests,
           errors = platform.request_stat.errors + EXCLUDED.errors,
           client_errors = platform.request_stat.client_errors + EXCLUDED.client_errors,
           slow = platform.request_stat.slow + EXCLUDED.slow,
           total_ms = platform.request_stat.total_ms + EXCLUDED.total_ms,
           max_ms = GREATEST(platform.request_stat.max_ms, EXCLUDED.max_ms),
           ${MERGE_BUCKETS("request_stat")}`,
        [minute, b.requests, b.errors, b.client_errors, b.slow, b.total_ms, b.max_ms, b.buckets],
      );
      written += 1;
    } catch (err) {
      // The table is missing until 0130 runs, or the database is what is wrong.
      // Either way the minute is dropped: a chart is not worth a retry queue.
      logger.warn({ err: err.message }, "a minute of request figures was not written");
    }
  }
  for (const b of routeBatch.values()) {
    try {
      await dbQuery(
        `INSERT INTO platform.route_stat (bucket, method, route, requests, errors, client_errors, slow, total_ms, max_ms, buckets)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (bucket, method, route) DO UPDATE SET
           requests = platform.route_stat.requests + EXCLUDED.requests,
           errors = platform.route_stat.errors + EXCLUDED.errors,
           client_errors = platform.route_stat.client_errors + EXCLUDED.client_errors,
           slow = platform.route_stat.slow + EXCLUDED.slow,
           total_ms = platform.route_stat.total_ms + EXCLUDED.total_ms,
           max_ms = GREATEST(platform.route_stat.max_ms, EXCLUDED.max_ms),
           ${MERGE_BUCKETS("route_stat")}`,
        [b.bucket, b.method, b.route, b.requests, b.errors, b.client_errors, b.slow, b.total_ms, b.max_ms, b.buckets],
      );
      written += 1;
    } catch (err) {
      logger.warn({ err: err.message }, "a quarter hour of route figures was not written");
    }
  }
  return written;
}

/** Tests only. */
function __reset({ query } = {}) {
  minutes = new Map();
  routes = new Map();
  queryFn = query || null;
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { record, flush, __reset, SLOW_MS, FLUSH_MS, ROUTE_BUCKET_MS, MAX_ROUTES, BOUNDS_MS, bucketOf, minuteOf, quarterOf };
