/**
 * Monitoring · Performance (doc/OPS_PLATFORM_PLAN.md PR 2; ported from MyCity's
 * system_health.sample / .performance / .targets, adapted to Docker).
 *
 *   sample()          the worker, once a minute: one platform.perf_sample row
 *   performance(w)    the screen: availability, response time, failed requests,
 *                     requests a minute against targets, and the Processor,
 *                     Memory, Disk, Network and Server cards
 *   targets()/setTargets()   Edit Targets
 *
 * WHERE THE SERVER'S FIGURES COME FROM. The worker runs in a container and
 * cannot see the server. The `host-stats` container (scripts/ops/host-collector.js)
 * reads them from the host side and writes host-stats.json into ./data, which
 * the worker mounts. This service only reads that file. A file older than five
 * minutes is a stopped collector, and its figures are not used: a stale "12%
 * busy" drawn as now is worse than Not Measured.
 *
 * AVAILABILITY counts minutes the API answered /api/health/ready with 200,
 * against the minutes that SHOULD have a sample. A minute with no sample is a
 * minute down, because the sampler running is part of the platform working (the
 * same reasoning as health.service.js). It is measured from the first sample, so
 * a fresh install does not report 3% on day one.
 *
 * RESPONSE TIME is the 95th percentile worked out from the latency buckets every
 * API process adds to platform.request_stat, never an average of per process
 * percentiles (which cannot be combined).
 */
"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const _db = require("./db");
const { config } = require("../../config/env");
const { logger } = require("../../config/logger");
const { BOUNDS_MS } = require("../../shared/observability/request-stats");

/** Reads for the screen use the serving pool; the worker's writes use the ops pool. */
const read = (t, p) => _db.query(t, p);
const write = (t, p) => (_db.opsQuery || _db.query)(t, p);

/** A collector reading older than this is a stopped collector. */
const STALE_MS = 5 * 60_000;
/** Minutes of rows held while the database does not answer, written once it does. */
const HOLD = 120;
/** Retention: a month for the Month view, and a little over. */
const RETENTION_DAYS = 35;
/** How long the API has to answer ready. */
const PROBE_MS = 3000;

const DEFAULT_TARGETS = Object.freeze({
  availability_pct: 99.9,
  response_p95_ms: 800,
  error_pct: 1,
  disk_warn_pct: 85,
  disk_down_pct: 95,
  memory_warn_pct: 90,
  memory_down_pct: 95,
  cpu_warn_pct: 85,
  cpu_down_pct: 95,
});

/** Window name -> span in minutes and the size of one point on the chart. */
const WINDOWS = Object.freeze({
  hour: { minutes: 60, step: "1 minute", stepMinutes: 1 },
  day: { minutes: 1440, step: "15 minutes", stepMinutes: 15 },
  week: { minutes: 10080, step: "1 hour", stepMinutes: 60 },
  month: { minutes: 43200, step: "6 hours", stepMinutes: 360 },
});

/** The groups the collector names, as a person reads them, in the order drawn. */
const SERVICE_LABELS = Object.freeze({
  api: "App",
  worker: "Worker",
  database: "Database",
  cache: "Cache",
  calls: "Calls Relay",
  monitoring: "Monitoring",
  other: "Other Containers",
});

let held = [];

function hostStatsFile() {
  return path.resolve(config.MONITOR_HOST_STATS_FILE || "./data/monitoring/host-stats.json");
}

/** The collector's last reading, its age, and whether it is fresh enough to use. */
async function readHostStats(file = hostStatsFile()) {
  try {
    const doc = JSON.parse(await fs.readFile(file, "utf8"));
    if (!doc || doc.version !== 1) return { doc: null, age_s: null, fresh: false };
    const age = Date.now() - new Date(doc.taken_at).getTime();
    return { doc, age_s: Math.max(0, Math.round(age / 1000)), fresh: age >= 0 && age < STALE_MS };
  } catch {
    // No file: the collector is not deployed here (a laptop, a test box).
    return { doc: null, age_s: null, fresh: false };
  }
}

/**
 * The app answers /api/health/ready with 200 (ready or degraded) within 3
 * seconds, from ANY of the comma-separated MONITOR_API_URL bases. The default
 * names the primary and the standby: nginx sends users to the standby while a
 * deploy restarts the primary, so the app is up for users if either answers,
 * and a deploy must not page anyone.
 */
async function apiReady(bases = config.MONITOR_API_URL) {
  const list = String(bases || "").split(",").map((b) => b.trim().replace(/\/$/, "")).filter(Boolean);
  const one = async (base) => {
    try {
      const res = await fetch(`${base}/api/health/ready`, { signal: AbortSignal.timeout(PROBE_MS) });
      return res.status === 200;
    } catch {
      return false;
    }
  };
  const answers = await Promise.all(list.map(one));
  return answers.some(Boolean);
}

const minuteOf = (d) => new Date(Math.floor(d.getTime() / 60_000) * 60_000);

/** The perf_sample row for one minute, from the collector's reading. Pure, for the tests. */
function rowOf(minute, stats, apiUp) {
  const h = (stats.fresh && stats.doc && stats.doc.host) || {};
  const mem = h.memory || {};
  const dsk = h.disk || {};
  const v = (x) => (x === undefined ? null : x);
  return {
    minute: minute.toISOString(),
    cores: v(h.cores),
    cpu_busy_pct: v(h.cpu_busy_pct),
    cpu_steal_pct: v(h.cpu_steal_pct),
    cpu_iowait_pct: v(h.cpu_iowait_pct),
    load_1m: v(h.load_1m),
    memory_total_mb: v(mem.total_mb),
    memory_in_use_mb: v(mem.in_use_mb),
    memory_cache_mb: v(mem.cache_mb),
    memory_free_mb: v(mem.free_mb),
    swap_total_mb: v(mem.swap_total_mb),
    swap_used_mb: v(mem.swap_used_mb),
    disk_total_mb: v(dsk.total_mb),
    disk_used_mb: v(dsk.used_mb),
    disk_free_mb: v(dsk.free_mb),
    disk_read_kb: v(h.disk_read_kb),
    disk_written_kb: v(h.disk_written_kb),
    disk_busy_pct: v(h.disk_busy_pct),
    network_in_kb: v(h.network_in_kb),
    network_out_kb: v(h.network_out_kb),
    tcp_connections: v(h.tcp),
    services: (stats.fresh && stats.doc && stats.doc.services) || {},
    collector_age_s: stats.age_s,
    api_up: apiUp,
  };
}

const COLUMNS = [
  "minute", "cores", "cpu_busy_pct", "cpu_steal_pct", "cpu_iowait_pct", "load_1m",
  "memory_total_mb", "memory_in_use_mb", "memory_cache_mb", "memory_free_mb", "swap_total_mb", "swap_used_mb",
  "disk_total_mb", "disk_used_mb", "disk_free_mb", "disk_read_kb", "disk_written_kb", "disk_busy_pct",
  "network_in_kb", "network_out_kb", "tcp_connections", "services", "collector_age_s", "api_up",
];

async function addSample(row) {
  const values = COLUMNS.map((c) => (c === "services" ? JSON.stringify(row[c] || {}) : row[c]));
  await write(
    `INSERT INTO platform.perf_sample (${COLUMNS.join(", ")})
     VALUES (${COLUMNS.map((c, i) => (c === "services" ? `$${i + 1}::jsonb` : `$${i + 1}`)).join(", ")})
     ON CONFLICT (minute) DO NOTHING`,
    values,
  );
}

/**
 * What fills the disk, hourly: the collector's folder sizes, and the
 * databases measured by Postgres itself (tenant databases summed, the platform
 * database on its own). Never throws.
 */
async function recordDiskUse(stats) {
  const parts = { ...((stats.doc && stats.doc.uses) || {}) };
  try {
    const { rows } = await write(
      `SELECT d.datname,
              pg_database_size(d.datname)::bigint AS bytes,
              d.datname = current_database() AS is_platform,
              EXISTS (SELECT 1 FROM platform.tenant_database t WHERE t.db_name = d.datname) AS is_tenant
         FROM pg_database d
        WHERE NOT d.datistemplate AND has_database_privilege(d.datname, 'CONNECT')`,
    );
    let tenants = 0;
    let tenantCount = 0;
    let other = 0;
    let platform = 0;
    for (const r of rows) {
      const n = Number(r.bytes) || 0;
      if (r.is_platform) platform += n;
      else if (r.is_tenant) {
        tenants += n;
        tenantCount += 1;
      } else other += n;
    }
    parts.tenant_databases = tenants;
    parts.tenant_database_count = tenantCount;
    parts.platform_database = platform;
    parts.other_databases = other;
  } catch (err) {
    logger.warn({ err: err.message }, "database sizes not measured");
  }
  if (!Object.keys(parts).length) return false;
  await write(
    `INSERT INTO platform.disk_use (taken_at, parts) VALUES (date_trunc('minute', now()), $1::jsonb)
     ON CONFLICT (taken_at) DO NOTHING`,
    [JSON.stringify(parts)],
  );
  return true;
}

/**
 * Take this minute's sample and write it, with any rows held from minutes the
 * database did not answer. Never throws: the sampler stopping silently is the
 * failure this whole module exists to prevent.
 */
async function sample({ now = new Date(), stats, apiUp } = {}) {
  const reading = stats || (await readHostStats());
  const up = apiUp === undefined ? await apiReady() : apiUp;
  held.push(rowOf(minuteOf(now), reading, up));
  if (held.length > HOLD) held = held.slice(held.length - HOLD);

  let written = 0;
  while (held.length) {
    try {
      await addSample(held[0]);
    } catch (err) {
      logger.warn({ err: err.message, held: held.length }, "performance sample held until the database answers");
      break;
    }
    held.shift();
    written += 1;
  }

  // Hourly, by what is recorded rather than the clock, so a missed minute
  // does not lose the hour.
  try {
    const { rows } = await write(`SELECT 1 FROM platform.disk_use WHERE taken_at > now() - interval '55 minutes' LIMIT 1`);
    if (!rows.length) await recordDiskUse(reading);
  } catch (err) {
    logger.warn({ err: err.message }, "disk use not recorded");
  }
  return { written, held: held.length, api_up: up, collector_fresh: reading.fresh, collector_age_s: reading.age_s };
}

/* ── Targets ─────────────────────────────────────────────────────────────── */

const num = (v) => (v === null || v === undefined ? null : Number(v));

async function targets() {
  const { rows } = await read(`SELECT * FROM platform.performance_target WHERE singleton LIMIT 1`);
  const r = rows[0];
  if (!r) return { ...DEFAULT_TARGETS, updated_at: null, is_default: true };
  const out = {};
  for (const k of Object.keys(DEFAULT_TARGETS)) out[k] = num(r[k]);
  return { ...out, updated_at: r.updated_at, is_default: false };
}

/** Edit Targets. Validated by the route; the warn-below-down rule is checked here too. */
async function setTargets(input, actorId = null) {
  const t = { ...(await targets()), ...input };
  for (const [warn, down] of [["disk_warn_pct", "disk_down_pct"], ["memory_warn_pct", "memory_down_pct"], ["cpu_warn_pct", "cpu_down_pct"]]) {
    if (Number(t[warn]) >= Number(t[down])) {
      const { AppError } = require("../../utils/errors");
      throw new AppError("MONITOR_TARGET_ORDER", `${warn} must be below ${down}.`, 422);
    }
  }
  const keys = Object.keys(DEFAULT_TARGETS);
  await write(
    `INSERT INTO platform.performance_target (singleton, ${keys.join(", ")}, updated_by)
     VALUES (true, ${keys.map((_, i) => `$${i + 1}`).join(", ")}, $${keys.length + 1})
     ON CONFLICT (singleton) DO UPDATE SET
       ${keys.map((k) => `${k} = EXCLUDED.${k}`).join(", ")}, updated_by = EXCLUDED.updated_by`,
    [...keys.map((k) => t[k]), actorId],
  );
  return targets();
}

/* ── The screen ──────────────────────────────────────────────────────────── */

const round = (n, places = 0) => {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return null;
  const f = 10 ** places;
  return Math.round(Number(n) * f) / f;
};

/**
 * How full the disk is, the way df says it: used / (used + available). The
 * filesystem keeps a reserve (5% on ext4) that only root may write, so used /
 * total read 95% at the moment Postgres could no longer write at all.
 */
function diskUsedPct(d) {
  if (!d) return null;
  const used = Number(d.used_mb);
  const free = Number(d.free_mb);
  if (!Number.isFinite(used) || !Number.isFinite(free) || used + free <= 0) return null;
  return Math.round((used * 1000) / (used + free)) / 10;
}

/** Level of a share against a warn and a down threshold. */
function levelOf(value, warn, down) {
  if (value === null || value === undefined) return "unknown";
  if (value >= down) return "down";
  if (value >= warn) return "degraded";
  return "up";
}

/**
 * Days until the disk is full at the rate it grew over the last week: a least
 * squares line through hourly averages. Null when it is not growing or there is
 * less than a day of history (a slope from an hour of data is noise).
 */
function fullIn(points, freeMb) {
  if (!Array.isArray(points) || points.length < 24 || !(freeMb > 0)) return { days: null, growth_mb_per_day: null };
  const xs = points.map((p) => new Date(p.at).getTime() / 86_400_000);
  const ys = points.map((p) => Number(p.used_mb));
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i += 1) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  const slope = sxx > 0 ? sxy / sxx : 0; // MB a day
  return {
    growth_mb_per_day: round(slope, 1),
    days: slope > 0.5 ? Math.round(freeMb / slope) : null,
  };
}

/** Availability over a window, against expected minutes from the first sample. */
function availabilityOf({ up, first, windowMinutes, now = Date.now() }) {
  if (!first) return null;
  const from = Math.max(new Date(first).getTime(), now - windowMinutes * 60_000);
  const expected = Math.max(1, Math.round((now - from) / 60_000));
  return round((Math.min(up, expected) / expected) * 100, 2);
}

async function performance({ window = "day" } = {}) {
  const w = WINDOWS[window] || WINDOWS.day;
  const bounds = [...BOUNDS_MS];

  const [traffic, avail, series, latest, host, disk, diskTrend, peaks, routes, procs, tgt, versions] = await Promise.all([
    read(
      `WITH r AS (SELECT * FROM platform.request_stat WHERE minute >= now() - make_interval(mins => $1::int)),
            b AS (SELECT u.i, sum(u.v)::bigint AS s FROM r, unnest(r.buckets) WITH ORDINALITY AS u(v, i) GROUP BY u.i)
       SELECT COALESCE(sum(r.requests), 0)::bigint AS requests,
              COALESCE(sum(r.errors), 0)::bigint AS errors,
              COALESCE(max(r.requests), 0)::bigint AS peak,
              min(r.minute) AS first_minute,
              (SELECT platform.perf_percentile(ARRAY(SELECT s FROM b ORDER BY i), $2::int[], 0.95)) AS p95,
              (SELECT minute FROM r ORDER BY requests DESC LIMIT 1) AS peak_at
         FROM r`,
      [w.minutes, bounds],
    ),
    read(
      `SELECT count(*) FILTER (WHERE api_up)::int AS up,
              (SELECT min(minute) FROM platform.perf_sample) AS first
         FROM platform.perf_sample WHERE minute >= now() - make_interval(mins => $1::int)`,
      [w.minutes],
    ),
    read(
      `WITH s AS (
         SELECT date_bin($2::interval, minute, TIMESTAMPTZ '2000-01-01') AS at,
                avg(cpu_busy_pct) AS cpu,
                avg(memory_in_use_mb * 100.0 / NULLIF(memory_total_mb, 0)) AS mem,
                count(*) FILTER (WHERE api_up)::int AS up, count(*)::int AS samples
           FROM platform.perf_sample WHERE minute >= now() - make_interval(mins => $1::int) GROUP BY 1),
       r AS (
         SELECT date_bin($2::interval, minute, TIMESTAMPTZ '2000-01-01') AS at,
                sum(requests)::bigint AS requests, sum(errors)::bigint AS errors
           FROM platform.request_stat WHERE minute >= now() - make_interval(mins => $1::int) GROUP BY 1),
       rb AS (
         SELECT date_bin($2::interval, q.minute, TIMESTAMPTZ '2000-01-01') AS at, x.i, sum(x.v)::bigint AS n
           FROM platform.request_stat q, unnest(q.buckets) WITH ORDINALITY AS x(v, i)
          WHERE q.minute >= now() - make_interval(mins => $1::int) GROUP BY 1, 2),
       rp AS (
         SELECT at, platform.perf_percentile(array_agg(n ORDER BY i), $3::int[], 0.95) AS p95 FROM rb GROUP BY at)
       SELECT COALESCE(s.at, r.at) AS at, s.cpu, s.mem, s.up, s.samples, r.requests, r.errors, rp.p95
         FROM s FULL JOIN r ON r.at = s.at
         LEFT JOIN rp ON rp.at = COALESCE(s.at, r.at)
        ORDER BY 1`,
      [w.minutes, w.step, bounds],
    ),
    read(`SELECT * FROM platform.perf_sample WHERE collector_age_s IS NOT NULL AND cores IS NOT NULL ORDER BY minute DESC LIMIT 1`),
    readHostStats(),
    read(`SELECT taken_at, parts FROM platform.disk_use ORDER BY taken_at DESC LIMIT 1`),
    read(
      `SELECT date_trunc('hour', minute) AS at, avg(disk_used_mb) AS used_mb
         FROM platform.perf_sample WHERE minute >= now() - interval '7 days' AND disk_used_mb IS NOT NULL
        GROUP BY 1 ORDER BY 1`,
    ),
    read(
      `SELECT (SELECT json_build_object('pct', cpu_busy_pct, 'at', minute) FROM platform.perf_sample
                WHERE minute >= now() - make_interval(mins => $1::int) AND cpu_busy_pct IS NOT NULL
                ORDER BY cpu_busy_pct DESC LIMIT 1) AS cpu,
              (SELECT json_build_object('in_kb', max(network_in_kb), 'out_kb', max(network_out_kb),
                                        'total_in_kb', sum(network_in_kb), 'total_out_kb', sum(network_out_kb))
                 FROM platform.perf_sample WHERE minute >= now() - make_interval(mins => $1::int)) AS net`,
      [w.minutes],
    ),
    read(
      `WITH r AS (SELECT * FROM platform.route_stat WHERE bucket >= now() - make_interval(mins => $1::int)),
            g AS (SELECT method, route, sum(requests)::bigint AS requests, sum(errors)::bigint AS errors,
                         sum(total_ms)::bigint AS total_ms, max(max_ms) AS max_ms FROM r GROUP BY 1, 2),
            b AS (SELECT r.method, r.route, u.i, sum(u.v)::bigint AS s
                    FROM r, unnest(r.buckets) WITH ORDINALITY AS u(v, i) GROUP BY 1, 2, 3)
       SELECT g.*, platform.perf_percentile(
                ARRAY(SELECT s FROM b WHERE b.method = g.method AND b.route = g.route ORDER BY i), $2::int[], 0.95) AS p95
         FROM g WHERE g.requests >= 5 ORDER BY p95 DESC NULLS LAST, g.requests DESC LIMIT 10`,
      [w.minutes, bounds],
    ),
    read(
      `SELECT role, host, release, started_at, last_beat_at, memory_mb, heap_mb, loop_delay_ms,
              (last_beat_at > now() - interval '3 minutes') AS alive
         FROM platform.process_beat ORDER BY role, started_at DESC LIMIT 20`,
    ),
    targets(),
    read(`SELECT current_setting('server_version') AS postgres`).catch(() => ({ rows: [{}] })),
  ]);

  const t = traffic.rows[0] || {};
  const a = avail.rows[0] || {};
  const requests = Number(t.requests) || 0;
  const errors = Number(t.errors) || 0;
  const spanStart = Math.max(Date.now() - w.minutes * 60_000, t.first_minute ? new Date(t.first_minute).getTime() : Date.now());
  const spanMinutes = Math.max(1, (Date.now() - spanStart) / 60_000);
  const s = latest.rows[0] || null;
  const services = (s && s.services) || {};

  const memTotal = s ? Number(s.memory_total_mb) : null;
  const memUse = s ? Number(s.memory_in_use_mb) : null;
  const memPct = memTotal ? round((memUse * 100) / memTotal, 1) : null;
  const diskTotal = s ? Number(s.disk_total_mb) : null;
  const diskUsed = s ? Number(s.disk_used_mb) : null;
  const diskFree = s ? Number(s.disk_free_mb) : null;
  const diskPct = s ? diskUsedPct({ used_mb: diskUsed, free_mb: diskFree }) : null;
  const trend = fullIn(diskTrend.rows, diskFree);
  const facts = (host.doc && host.doc.facts) || {};

  let redisVersion = null;
  try {
    const { getClient } = require("../../config/redis");
    const info = await Promise.race([getClient().info("server"), new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 1500))]);
    redisVersion = (/redis_version:([^\r\n]+)/.exec(info) || [])[1] || null;
  } catch {
    redisVersion = null; /* @silent:teardown the version line is informational */
  }

  const serviceList = (field) =>
    Object.entries(services)
      .map(([key, v]) => ({ key, label: SERVICE_LABELS[key] || key, value: v ? num(v[field]) : null, containers: v ? v.containers : null }))
      .filter((x) => x.value !== null)
      .sort((x, y) => Object.keys(SERVICE_LABELS).indexOf(x.key) - Object.keys(SERVICE_LABELS).indexOf(y.key));

  const peak = peaks.rows[0] || {};
  return {
    window: window in WINDOWS ? window : "day",
    targets: tgt,
    kpis: {
      availability_pct: availabilityOf({ up: Number(a.up) || 0, first: a.first, windowMinutes: w.minutes }),
      response_p95_ms: num(t.p95),
      failed_pct: requests ? round((errors * 100) / requests, 2) : null,
      requests,
      requests_per_min: requests ? round(requests / spanMinutes, 2) : 0,
      peak_per_min: Number(t.peak) || 0,
      peak_at: t.peak_at || null,
    },
    series: series.rows.map((r) => ({
      at: r.at,
      requests_per_min: r.requests === null ? null : round(Number(r.requests) / w.stepMinutes, 2),
      failed_pct: r.requests ? round((Number(r.errors) * 100) / Number(r.requests), 2) : null,
      p95_ms: num(r.p95),
      cpu_pct: round(r.cpu, 1),
      memory_pct: round(r.mem, 1),
      up_pct: r.samples ? round((r.up * 100) / Math.max(r.samples, w.stepMinutes), 1) : null,
    })),
    collector: { fresh: host.fresh, age_s: host.age_s, measured_at: s ? s.minute : null },
    processor: s && {
      state: levelOf(num(s.cpu_busy_pct), tgt.cpu_warn_pct, tgt.cpu_down_pct),
      busy_pct: num(s.cpu_busy_pct),
      steal_pct: num(s.cpu_steal_pct),
      iowait_pct: num(s.cpu_iowait_pct),
      load_1m: num(s.load_1m),
      cores: s.cores,
      model: facts.cpu_model || null,
      services: serviceList("cpu_pct"),
      peak: peak.cpu || null,
    },
    memory: s && {
      state: levelOf(memPct, tgt.memory_warn_pct, tgt.memory_down_pct),
      total_mb: memTotal,
      in_use_mb: memUse,
      in_use_pct: memPct,
      cache_mb: num(s.memory_cache_mb),
      free_mb: num(s.memory_free_mb),
      swap_total_mb: num(s.swap_total_mb),
      swap_used_mb: num(s.swap_used_mb),
      services: serviceList("memory_mb"),
    },
    disk: s && {
      state: levelOf(diskPct, tgt.disk_warn_pct, tgt.disk_down_pct),
      total_mb: diskTotal,
      used_mb: diskUsed,
      free_mb: diskFree,
      used_pct: diskPct,
      read_kb_s: s.disk_read_kb === null ? null : round(Number(s.disk_read_kb) / 60, 1),
      written_kb_s: s.disk_written_kb === null ? null : round(Number(s.disk_written_kb) / 60, 1),
      busy_pct: num(s.disk_busy_pct),
      full_in_days: trend.days,
      growth_mb_per_day: trend.growth_mb_per_day,
      parts: disk.rows[0] ? disk.rows[0].parts : null,
      parts_at: disk.rows[0] ? disk.rows[0].taken_at : null,
    },
    network: s && {
      in_kb_s: s.network_in_kb === null ? null : round(Number(s.network_in_kb) / 60, 1),
      out_kb_s: s.network_out_kb === null ? null : round(Number(s.network_out_kb) / 60, 1),
      peak_in_kb_s: peak.net && peak.net.in_kb !== null ? round(peak.net.in_kb / 60, 1) : null,
      peak_out_kb_s: peak.net && peak.net.out_kb !== null ? round(peak.net.out_kb / 60, 1) : null,
      total_in_mb: peak.net && peak.net.total_in_kb !== null ? round(peak.net.total_in_kb / 1024, 1) : null,
      total_out_mb: peak.net && peak.net.total_out_kb !== null ? round(peak.net.total_out_kb / 1024, 1) : null,
      tcp_connections: s.tcp_connections,
    },
    server: {
      os: facts.os || null,
      kernel: facts.kernel || null,
      up_since: facts.up_since || null,
      versions: { node: process.version, postgres: (versions.rows[0] || {}).postgres || null, redis: redisVersion },
      release: config.BUILD_SHA || null,
      processes: procs.rows,
      restarts: procs.rows.filter((p) => new Date(p.started_at).getTime() >= Date.now() - w.minutes * 60_000).length,
    },
    slowest_routes: routes.rows.map((r) => ({
      method: r.method,
      route: r.route,
      requests: Number(r.requests),
      failed_pct: Number(r.requests) ? round((Number(r.errors) * 100) / Number(r.requests), 1) : 0,
      mean_ms: Number(r.requests) ? Math.round(Number(r.total_ms) / Number(r.requests)) : null,
      p95_ms: num(r.p95),
      max_ms: num(r.max_ms),
    })),
  };
}

/** Retention, run by the daily purge. */
async function purge({ days = RETENTION_DAYS } = {}) {
  const out = {};
  for (const [table, col] of [["perf_sample", "minute"], ["request_stat", "minute"], ["route_stat", "bucket"], ["disk_use", "taken_at"]]) {
    const { rowCount } = await write(
      `DELETE FROM platform.${table} WHERE ${col} < now() - make_interval(days => $1::int)`,
      [days],
    );
    out[table] = rowCount || 0;
  }
  return out;
}

/** Tests only. */
function __reset() {
  held = [];
}

module.exports = {
  sample,
  performance,
  targets,
  setTargets,
  readHostStats,
  recordDiskUse,
  apiReady,
  rowOf,
  fullIn,
  levelOf,
  diskUsedPct,
  availabilityOf,
  purge,
  __reset,
  DEFAULT_TARGETS,
  WINDOWS,
  SERVICE_LABELS,
  STALE_MS,
};
