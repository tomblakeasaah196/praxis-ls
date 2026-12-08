/**
 * The server figures of Monitoring · Performance, worked out the SAME way for
 * both servers (doc/OPS_MONITORING.md, "Two servers, one design").
 *
 *   main server   monitoring-performance.service.js reads its minute samples
 *                 from platform.perf_sample; monitoring-alerts.service.js
 *                 sends its alerts
 *   ops server    the watch service (ops-server/watch/watch.js) reads the
 *                 collector's files; the outside watcher
 *                 (ops/monitoring/watcher/watcher.js) sends its alerts
 *
 * Both read the one collector (scripts/ops/host-collector.js), and both shape
 * the Processor, Memory, Disk and Network cards, the levels and the alerts
 * through this file, so the two servers cannot drift apart in what "High"
 * means or in what an email says.
 *
 * Pure and dependency free: ops-server/deploy/bundle.sh copies it beside the
 * watch service and the watcher, which run plain Node with no packages.
 */
"use strict";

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

/** The targets that judge a SERVER (the rest judge the app). */
const SERVER_TARGETS = Object.freeze(["disk_warn_pct", "disk_down_pct", "memory_warn_pct", "memory_down_pct", "cpu_warn_pct", "cpu_down_pct"]);

/**
 * How long a reading must hold before it is news. The disk does not flicker,
 * so it alerts on the first reading over its target, as it always has. Memory
 * and the processor do: a build or a restore test runs the processor flat out
 * for a few minutes, and that is work, not trouble. Each clears only after
 * `clearAfter` readings in a row under the target, so one quiet minute in a
 * bad hour does not send an All Clear and then a new Urgent.
 */
const ALERT_HOLD = Object.freeze({
  disk: { need: 1, clearAfter: 1 },
  memory: { need: 5, clearAfter: 5 },
  cpu: { need: 15, clearAfter: 5 },
});

const round = (n, places = 0) => {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return null;
  const f = 10 ** places;
  return Math.round(Number(n) * f) / f;
};

const num = (v) => (v === null || v === undefined ? null : Number(v));

/** Targets as numbers, any missing or nonsense one replaced by its default. */
function targetsOf(input) {
  const out = { ...DEFAULT_TARGETS };
  for (const k of Object.keys(DEFAULT_TARGETS)) {
    const v = input ? Number(input[k]) : NaN;
    if (input && input[k] !== null && input[k] !== undefined && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/**
 * How full the disk is, the way df says it: used / (used + available). The
 * filesystem keeps a reserve (5% on ext4) that only root may write, so used /
 * total read 95% at the moment Postgres could no longer write at all.
 */
function diskUsedPct(d) {
  if (!d) return null;
  const used = Number(d.used_mb);
  const free = Number(d.free_mb);
  if (d.used_mb === null || d.free_mb === null || !Number.isFinite(used) || !Number.isFinite(free) || used + free <= 0) return null;
  return Math.round((used * 1000) / (used + free)) / 10;
}

/** Memory in use as a share of the whole, or null. */
function memoryPct(m) {
  if (!m) return null;
  const total = Number(m.total_mb);
  const used = Number(m.in_use_mb);
  if (m.total_mb === null || m.in_use_mb === null || !(total > 0) || !Number.isFinite(used)) return null;
  return round((used * 100) / total, 1);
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

/**
 * One minute's row, from the collector's reading: the shape of a
 * platform.perf_sample row on the main server, and of the ops server's
 * reading. A stale reading gives nulls, never old figures drawn as now.
 */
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
    // nginx's answers this minute and each service's restarts/OOM/health
    // (audit 08/12, Infra 1 and 2); null when the collector has none.
    edge: (stats.fresh && stats.doc && stats.doc.edge) || null,
    containers: (stats.fresh && stats.doc && stats.doc.containers) || null,
    collector_age_s: stats.age_s,
    api_up: apiUp,
  };
}

/** Each group of containers as a person reads it, in the order drawn. */
function serviceList(services, field, labels) {
  const order = Object.keys(labels);
  return Object.entries(services || {})
    .map(([key, v]) => ({ key, label: labels[key] || key, value: v ? num(v[field]) : null, containers: v ? v.containers : null }))
    .filter((x) => x.value !== null)
    .sort((x, y) => {
      const a = order.indexOf(x.key);
      const b = order.indexOf(y.key);
      return (a === -1 ? order.length : a) - (b === -1 ? order.length : b);
    });
}

/**
 * The Processor, Memory, Disk and Network cards from the latest row. The
 * window's peak and totals, the disk's trend and what fills it come from
 * wherever each server keeps its history.
 */
function resourceCards({ row: s, facts = {}, targets, labels, peak = {}, trend = { days: null, growth_mb_per_day: null }, parts = null, partsAt = null }) {
  if (!s) return { processor: null, memory: null, disk: null, network: null };
  const tgt = targetsOf(targets);
  const memTotal = num(s.memory_total_mb);
  const memUse = num(s.memory_in_use_mb);
  const memPct = memoryPct({ total_mb: memTotal, in_use_mb: memUse });
  const diskFree = num(s.disk_free_mb);
  const diskPct = diskUsedPct({ used_mb: num(s.disk_used_mb), free_mb: diskFree });
  const net = peak.net || null;
  const perSecond = (kbMinute) => (kbMinute === null || kbMinute === undefined ? null : round(Number(kbMinute) / 60, 1));
  return {
    processor: {
      state: levelOf(num(s.cpu_busy_pct), tgt.cpu_warn_pct, tgt.cpu_down_pct),
      busy_pct: num(s.cpu_busy_pct),
      steal_pct: num(s.cpu_steal_pct),
      iowait_pct: num(s.cpu_iowait_pct),
      load_1m: num(s.load_1m),
      cores: s.cores === null || s.cores === undefined ? null : Number(s.cores),
      model: facts.cpu_model || null,
      services: serviceList(s.services, "cpu_pct", labels),
      peak: peak.cpu || null,
    },
    memory: {
      state: levelOf(memPct, tgt.memory_warn_pct, tgt.memory_down_pct),
      total_mb: memTotal,
      in_use_mb: memUse,
      in_use_pct: memPct,
      cache_mb: num(s.memory_cache_mb),
      free_mb: num(s.memory_free_mb),
      swap_total_mb: num(s.swap_total_mb),
      swap_used_mb: num(s.swap_used_mb),
      services: serviceList(s.services, "memory_mb", labels),
    },
    disk: {
      state: levelOf(diskPct, tgt.disk_warn_pct, tgt.disk_down_pct),
      total_mb: num(s.disk_total_mb),
      used_mb: num(s.disk_used_mb),
      free_mb: diskFree,
      used_pct: diskPct,
      read_kb_s: perSecond(s.disk_read_kb),
      written_kb_s: perSecond(s.disk_written_kb),
      busy_pct: num(s.disk_busy_pct),
      full_in_days: trend.days,
      growth_mb_per_day: trend.growth_mb_per_day,
      parts,
      parts_at: partsAt,
    },
    network: {
      in_kb_s: perSecond(s.network_in_kb),
      out_kb_s: perSecond(s.network_out_kb),
      peak_in_kb_s: net && net.in_kb !== null && net.in_kb !== undefined ? round(net.in_kb / 60, 1) : null,
      peak_out_kb_s: net && net.out_kb !== null && net.out_kb !== undefined ? round(net.out_kb / 60, 1) : null,
      total_in_mb: net && net.total_in_kb !== null && net.total_in_kb !== undefined ? round(net.total_in_kb / 1024, 1) : null,
      total_out_mb: net && net.total_out_kb !== null && net.total_out_kb !== undefined ? round(net.total_out_kb / 1024, 1) : null,
      tcp_connections: s.tcp_connections === undefined ? null : s.tcp_connections,
    },
  };
}

/**
 * Does a condition hold, given its last readings (newest first)? A closed
 * condition opens after `need` readings in a row at or over the threshold; an
 * open one closes only after `clearAfter` in a row under it. A missing
 * reading breaks a run either way: what was not measured is not evidence.
 */
function sustained({ values, threshold, open, need, clearAfter }) {
  const list = Array.isArray(values) ? values : [];
  const run = (n, test) => list.length >= n && list.slice(0, n).every((v) => v !== null && v !== undefined && Number.isFinite(Number(v)) && test(Number(v)));
  if (open) return !run(clearAfter, (v) => v < threshold);
  return run(need, (v) => v >= threshold);
}

const gb = (mb) => `${Math.round((Number(mb) || 0) / 102.4) / 10} GB`;
const minutesWord = (n) => `${n} minute${n === 1 ? "" : "s"}`;

/**
 * The disk, memory and processor alerts of one server, as conditions for the
 * sender's own Urgent, Still Happening and All Clear machinery. `who` is "main"
 * or "ops"; `readings` is newest first, each { cpu_pct, memory_pct, memory }.
 * `open` says which are open now, so each holds or clears by its own rule.
 * A condition with no reading at all is left out: the sender's "Monitoring
 * cannot see" alert covers that, and an open alert stays as it stands.
 */
function hostConditions({ who, disk, readings = [], open = {}, targets }) {
  const t = targetsOf(targets);
  const name = who === "ops" ? "The ops server's" : "The main server's";
  const out = [];

  const dPct = diskUsedPct(disk);
  if (dPct !== null) {
    out.push({
      key: "disk.high",
      kind: "disk.high",
      active: sustained({ values: [dPct], threshold: t.disk_warn_pct, open: !!open["disk.high"], ...ALERT_HOLD.disk }),
      title: `${name} disk is ${Math.round(dPct)}% full`,
      cleared: `${name} disk is back under ${t.disk_warn_pct}%`,
      detail: `${gb(disk.used_mb)} used, ${gb(disk.free_mb)} left. The alert level is ${t.disk_warn_pct}%.`,
    });
  }

  const latest = readings[0] || null;
  const memValues = readings.map((r) => (r ? r.memory_pct : null));
  if (latest && latest.memory_pct !== null && latest.memory_pct !== undefined) {
    const m = latest.memory || {};
    const hold = ALERT_HOLD.memory;
    out.push({
      key: "memory.high",
      kind: "memory.high",
      active: sustained({ values: memValues, threshold: t.memory_warn_pct, open: !!open["memory.high"], ...hold }),
      title: `${name} memory is ${Math.round(latest.memory_pct)}% in use`,
      cleared: `${name} memory is back under ${t.memory_warn_pct}%`,
      detail: `Over ${t.memory_warn_pct}% for ${minutesWord(hold.need)} or more. ${m.in_use_mb !== undefined && m.total_mb ? `${gb(m.in_use_mb)} of ${gb(m.total_mb)} in use. ` : ""}When it runs out, the system stops services to free memory.`,
    });
  }

  const cpuValues = readings.map((r) => (r ? r.cpu_pct : null));
  if (latest && latest.cpu_pct !== null && latest.cpu_pct !== undefined) {
    const hold = ALERT_HOLD.cpu;
    out.push({
      key: "cpu.high",
      kind: "cpu.high",
      active: sustained({ values: cpuValues, threshold: t.cpu_warn_pct, open: !!open["cpu.high"], ...hold }),
      title: `${name} processor is ${Math.round(latest.cpu_pct)}% busy`,
      cleared: `${name} processor is back under ${t.cpu_warn_pct}%`,
      detail: `Over ${t.cpu_warn_pct}% for ${minutesWord(hold.need)} running. Pages and backups slow down while it lasts.`,
    });
  }
  return out;
}

/* ── A server whose history is a file (the ops server) ─────────────────── */

/** The Performance page's windows: span and the size of one point, in minutes. */
const WINDOWS = Object.freeze({
  hour: { minutes: 60, stepMinutes: 1 },
  day: { minutes: 1440, stepMinutes: 15 },
  week: { minutes: 10080, stepMinutes: 60 },
  month: { minutes: 43200, stepMinutes: 360 },
});

const avg = (s, n) => (n > 0 ? s / n : null);

/**
 * The window's chart, peaks and disk trend from the collector's history
 * (host-collector.js addToHistory): minutes for the Hour and Day, hours for the
 * Week and Month. The same fields the main server works out in SQL.
 */
function historyView(history, window = "day", now = Date.now()) {
  const w = WINDOWS[window] || WINDOWS.day;
  const from = now - w.minutes * 60_000;
  const minutes = ((history && history.minutes) || []).filter((m) => Date.parse(m.at) >= from);
  const hours = ((history && history.hours) || []).filter((h) => Date.parse(h.at) >= from - 3_600_000 + 1);
  const useMinutes = w.minutes <= 1440;
  const stepMs = w.stepMinutes * 60_000;
  const ok = (x) => x !== null && x !== undefined && Number.isFinite(Number(x));

  const bins = new Map();
  const bin = (at) => {
    const key = Math.floor(Date.parse(at) / stepMs) * stepMs;
    if (!bins.has(key)) bins.set(key, { cpu_sum: 0, cpu_n: 0, mem_sum: 0, mem_n: 0 });
    return bins.get(key);
  };
  let cpuPeak = null;
  const net = { in_kb: null, out_kb: null, total_in_kb: null, total_out_kb: null };
  const addNet = (inKb, outKb, inMax, outMax) => {
    if (ok(inKb)) net.total_in_kb = (net.total_in_kb || 0) + Number(inKb);
    if (ok(outKb)) net.total_out_kb = (net.total_out_kb || 0) + Number(outKb);
    if (ok(inMax)) net.in_kb = net.in_kb === null ? Number(inMax) : Math.max(net.in_kb, Number(inMax));
    if (ok(outMax)) net.out_kb = net.out_kb === null ? Number(outMax) : Math.max(net.out_kb, Number(outMax));
  };
  if (useMinutes) {
    for (const m of minutes) {
      const b = bin(m.at);
      if (ok(m.cpu)) {
        b.cpu_sum += Number(m.cpu);
        b.cpu_n += 1;
        if (!cpuPeak || Number(m.cpu) > cpuPeak.pct) cpuPeak = { pct: Number(m.cpu), at: m.at };
      }
      if (ok(m.mem)) {
        b.mem_sum += Number(m.mem);
        b.mem_n += 1;
      }
      addNet(m.in_kb, m.out_kb, m.in_kb, m.out_kb);
    }
  } else {
    for (const h of hours) {
      const b = bin(h.at);
      b.cpu_sum += h.cpu_sum || 0;
      b.cpu_n += h.cpu_n || 0;
      b.mem_sum += h.mem_sum || 0;
      b.mem_n += h.mem_n || 0;
      if (ok(h.cpu_max) && (!cpuPeak || h.cpu_max > cpuPeak.pct)) cpuPeak = { pct: Number(h.cpu_max), at: h.at };
      addNet(h.in_kb, h.out_kb, h.in_max, h.out_max);
    }
  }
  const series = [...bins.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([at, b]) => ({
      at: new Date(at).toISOString(),
      requests_per_min: null,
      failed_pct: null,
      p95_ms: null,
      cpu_pct: round(avg(b.cpu_sum, b.cpu_n), 1),
      memory_pct: round(avg(b.mem_sum, b.mem_n), 1),
      up_pct: null,
    }));

  const weekFrom = now - 7 * 86_400_000;
  const trend = ((history && history.hours) || [])
    .filter((h) => Date.parse(h.at) >= weekFrom && h.used_n > 0)
    .map((h) => ({ at: h.at, used_mb: h.used_sum / h.used_n }));
  return { series, peak: { cpu: cpuPeak ? { pct: round(cpuPeak.pct, 2), at: cpuPeak.at } : null, net }, trend };
}

/**
 * The last `count` minutes, newest first, one per minute and null where no
 * reading landed: a gap breaks a run, so ten minutes of silence between two
 * busy readings is never "busy for twelve minutes".
 */
function recentReadings(history, count, now = Date.now(), memory = null) {
  const byMinute = new Map(((history && history.minutes) || []).map((m) => [Math.floor(Date.parse(m.at) / 60_000), m]));
  const newest = Math.floor(now / 60_000);
  // The reading for this minute may not have landed yet: start from the
  // newest of this minute and the one before.
  const start = byMinute.has(newest) ? newest : newest - 1;
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const m = byMinute.get(start - i);
    out.push(m ? { cpu_pct: m.cpu ?? null, memory_pct: m.mem ?? null, memory: i === 0 ? memory : null } : null);
  }
  return out;
}

/** The ops server's groups (host-collector.js OPS_GROUPS), as a person reads them, in the order drawn. */
const OPS_SERVICE_LABELS = Object.freeze({
  standby_db: "Standby Database Copy",
  standby_app: "Standby App",
  backups: "Backup Agent",
  watcher: "Watcher",
  console: "Admin Console",
  calls: "Call Relay",
  other: "Other Containers",
});

/** A collector reading older than this is a stopped collector. */
const STALE_MS = 5 * 60_000;

/**
 * The ops server's Performance page, from the collector's two files: the same
 * shape the main server's performance() returns, so the console draws both
 * with the same cards. There is no app traffic on that server, so the app's
 * figures (availability, response time, routes) are null and empty.
 */
function fileServerView({ stats, history, targets, window = "day", now = Date.now() }) {
  const win = window in WINDOWS ? window : "day";
  const doc = stats && stats.doc && stats.doc.version === 1 ? stats.doc : null;
  const age = doc ? now - Date.parse(doc.taken_at) : null;
  const fresh = age !== null && age >= 0 && age < STALE_MS;
  const reading = { doc, fresh, age_s: age === null ? null : Math.max(0, Math.round(age / 1000)) };
  const row = doc ? rowOf(new Date(Date.parse(doc.taken_at)), reading, null) : null;
  const tgt = targetsOf(targets);
  const h = historyView(history, win, now);
  const facts = (doc && doc.facts) || {};
  const cards = resourceCards({
    row: fresh ? row : null,
    facts,
    targets: tgt,
    labels: OPS_SERVICE_LABELS,
    peak: h.peak,
    trend: fullIn(h.trend, row ? num(row.disk_free_mb) : null),
    parts: doc && doc.uses ? doc.uses : null,
    partsAt: (doc && doc.uses_at) || null,
  });
  const containers = Object.values((fresh && doc.services) || {}).reduce((a, s) => a + ((s && s.containers) || 0), 0);
  return {
    source: "ops",
    window: win,
    targets: { ...tgt, is_default: !targets },
    kpis: null,
    series: h.series,
    collector: { fresh, age_s: reading.age_s, measured_at: fresh ? row.minute : null },
    processor: cards.processor,
    memory: cards.memory,
    disk: cards.disk,
    network: cards.network,
    server: {
      os: facts.os || null,
      kernel: facts.kernel || null,
      up_since: facts.up_since || null,
      versions: { node: null, postgres: null, redis: null },
      release: null,
      processes: [],
      restarts: 0,
      containers: fresh ? containers : null,
    },
    slowest_routes: [],
  };
}

module.exports = {
  OPS_SERVICE_LABELS,
  STALE_MS,
  fileServerView,
  WINDOWS,
  historyView,
  recentReadings,
  DEFAULT_TARGETS,
  SERVER_TARGETS,
  ALERT_HOLD,
  round,
  targetsOf,
  diskUsedPct,
  memoryPct,
  levelOf,
  fullIn,
  rowOf,
  serviceList,
  resourceCards,
  sustained,
  hostConditions,
};
