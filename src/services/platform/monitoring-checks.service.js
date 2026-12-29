/**
 * Monitoring · Status: the check registry (doc/OPS_PLATFORM_PLAN.md PR 2;
 * MyCity's src/http/health.js and system_health.service, adapted).
 *
 * One list of checks, each answering Up, Degraded, Down or Unknown with a short
 * detail a person can act on, and where to look next. The Status screen draws
 * them; Checks Down is the count of Down; the 8am summary lists every one that
 * is not Up; the Download Brief writes them out.
 *
 * Every check is bounded (CHECK_MS) and never throws: a check that hangs or
 * fails is itself reported as Down or Unknown, because the screen must still
 * draw when the thing it describes is broken.
 *
 * Unknown is not Up. A check with nothing to read (no collector deployed, a
 * worker that never beat) says so, rather than reading as healthy.
 */
"use strict";

const _db = require("./db");
const { config } = require("../../config/env");
const performance = require("./monitoring-performance.service");

const read = (t, p) => _db.query(t, p);

/** How long one check may take before it is called Down. */
const CHECK_MS = 3000;
/** A process or sampler silent this long is not running. */
const SILENT_MS = 3 * 60_000;

const up = (detail, extra = {}) => ({ state: "up", detail, ...extra });
const degraded = (detail, extra = {}) => ({ state: "degraded", detail, ...extra });
const down = (detail, extra = {}) => ({ state: "down", detail, ...extra });
const unknown = (detail, extra = {}) => ({ state: "unknown", detail, ...extra });

function withDeadline(p, ms = CHECK_MS) {
  let timer;
  return Promise.race([
    p,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
      if (timer.unref) timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}

const ago = (at) => {
  if (!at) return "never";
  const s = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 1000));
  if (s < 90) return `${s} seconds ago`;
  if (s < 5400) return `${Math.round(s / 60)} minutes ago`;
  if (s < 172800) return `${Math.round(s / 3600)} hours ago`;
  return `${Math.round(s / 86400)} days ago`;
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* ── The checks ──────────────────────────────────────────────────────────── */

async function database() {
  const started = Date.now();
  await read("SELECT 1");
  return up(`answered in ${Date.now() - started} ms`);
}

async function cache() {
  const { getClient } = require("../../config/redis");
  const started = Date.now();
  await getClient().ping();
  return up(`answered in ${Date.now() - started} ms`);
}

/** The API as the worker's minute probe last saw it (this request proves only this process). */
async function app() {
  const { rows } = await read(
    `SELECT minute, api_up FROM platform.perf_sample ORDER BY minute DESC LIMIT 2`,
  );
  if (!rows.length) return unknown("no sample yet: the worker takes one a minute");
  const last = rows[0];
  if (Date.now() - new Date(last.minute).getTime() > SILENT_MS) {
    return unknown(`last sample ${ago(last.minute)}`);
  }
  if (last.api_up) return up("answering ready");
  if (rows[1] && rows[1].api_up === false) return down("not answering ready for two minutes");
  return degraded("missed one ready check");
}

async function worker() {
  const { rows } = await read(
    `SELECT last_beat_at, started_at FROM platform.process_beat
      WHERE role = 'worker' ORDER BY last_beat_at DESC LIMIT 1`,
  );
  if (!rows.length) return unknown("has never reported");
  const r = rows[0];
  if (Date.now() - new Date(r.last_beat_at).getTime() > SILENT_MS) return down(`silent since ${ago(r.last_beat_at)}`);
  return up(`answering, running since ${ago(r.started_at)}`);
}

async function schedulers() {
  const { rows } = await read(
    // Each process's test of its own fault capture has its own check, below.
    `SELECT name, last_run_at, ok, note FROM platform.schedule_run
      WHERE name NOT LIKE 'capture-test:%' ORDER BY last_run_at DESC NULLS LAST`,
  );
  if (!rows.length) return unknown("no scheduled job has run yet");
  const sampler = rows.find((r) => r.name === "monitoring:sample");
  const failing = rows.filter((r) => r.ok === false);
  if (sampler && Date.now() - new Date(sampler.last_run_at).getTime() > SILENT_MS) {
    return down(`the minute sampler last ran ${ago(sampler.last_run_at)}`);
  }
  if (failing.length) {
    return degraded(`${plural(failing.length, "job")} failing: ${failing.slice(0, 3).map((r) => r.name).join(", ")}`, {
      items: failing.map((r) => ({ name: r.name, at: r.last_run_at, note: r.note })),
    });
  }
  return up(`${plural(rows.length, "scheduled job")}, all working`);
}

/** Jobs waiting in every queue: a growing backlog is a worker falling behind. */
async function events() {
  const { getClient } = require("../../config/redis");
  const redis = getClient();
  let cursor = "0";
  let waiting = 0;
  let queues = 0;
  let rounds = 0;
  do {
    const [next, keys] = await redis.scan(cursor, "MATCH", "bull:*:wait", "COUNT", 200);
    cursor = next;
    for (const k of keys) {
      queues += 1;
      waiting += Number(await redis.llen(k)) || 0;
    }
    rounds += 1;
  } while (cursor !== "0" && rounds < 50);
  if (waiting >= 10_000) return down(`${waiting} jobs waiting`);
  if (waiting >= 1_000) return degraded(`${waiting} jobs waiting`);
  return up(`${waiting} waiting across ${plural(queues, "queue")}`);
}

/** Write, read back and delete a small file where documents are kept. */
async function storage() {
  const store = require("../storage.service");
  const key = `monitoring/probe-${process.pid}-${Date.now()}.txt`;
  const body = Buffer.from(`probe ${new Date().toISOString()}`);
  const started = Date.now();
  await store.put(body, { key, contentType: "text/plain" });
  const back = await store.get(key);
  await store.delete(key).catch(() => {
    /* @silent:teardown a probe file left behind is harmless */
  });
  const ok = back && Buffer.from(back).toString() === body.toString();
  return ok ? up(`wrote and read back in ${Date.now() - started} ms`) : down("the file read back was not the file written");
}

async function host() {
  const stats = await performance.readHostStats();
  if (!stats.doc) return unknown("the host collector is not running here");
  if (!stats.fresh) return down(`last reading ${ago(stats.doc.taken_at)}`);
  return up(`reading ${ago(stats.doc.taken_at)}`);
}

async function disk() {
  const [stats, t] = await Promise.all([performance.readHostStats(), performance.targets()]);
  const d = stats.fresh && stats.doc.host && stats.doc.host.disk;
  const pct = performance.diskUsedPct(d);
  if (pct === null) return unknown("not measured");
  const detail = `${pct}% used, ${Math.round(d.free_mb / 102.4) / 10} GB left`;
  const level = performance.levelOf(pct, t.disk_warn_pct, t.disk_down_pct);
  return { state: level, detail, value: pct };
}

async function memory() {
  const [stats, t] = await Promise.all([performance.readHostStats(), performance.targets()]);
  const m = stats.fresh && stats.doc.host && stats.doc.host.memory;
  if (!m || !m.total_mb) return unknown("not measured");
  const pct = Math.round((m.in_use_mb * 1000) / m.total_mb) / 10;
  return { state: performance.levelOf(pct, t.memory_warn_pct, t.memory_down_pct), detail: `${pct}% in use`, value: pct };
}

async function email() {
  const mail = await require("./mail-fallback.service").resolve();
  if (!mail || !mail.smtp_host || !mail.from) return down("no sending address is set: alerts cannot be emailed");
  return up(`sends as ${mail.from}`);
}

async function push() {
  const pushSvc = require("../../shared/push/push.service");
  const key = await pushSvc.getPublicKey().catch(() => null);
  if (!key) return degraded("device alerts are not set up on this server");
  const { rows } = await read(`SELECT count(*)::int AS n FROM platform.push_subscription`);
  const n = rows[0] ? rows[0].n : 0;
  return n ? up(`${plural(n, "device")} will be alerted`) : degraded("no device has turned alerts on");
}

async function backups() {
  const { rows } = await read(
    `SELECT max(finished_at) FILTER (WHERE status = 'OK') AS last_ok,
            max(finished_at) FILTER (WHERE status = 'FAILED') AS last_failed
       FROM platform.backup_run`,
  );
  const r = rows[0] || {};
  if (!r.last_ok) return unknown("no backup recorded yet");
  const age = Date.now() - new Date(r.last_ok).getTime();
  if (r.last_failed && new Date(r.last_failed) > new Date(r.last_ok)) return down(`the last backup failed, ${ago(r.last_failed)}`);
  if (age > 26 * 3_600_000) return degraded(`last good copy ${ago(r.last_ok)}`);
  return up(`last good copy ${ago(r.last_ok)}`);
}

async function organisations() {
  const fleet = await require("./health-rollup.service").fleetHealth();
  if (!fleet.tenants.length) return unknown("no live organisation");
  if (fleet.red) return down(`${plural(fleet.red, "organisation")} cannot be served`, { items: fleet.tenants.filter((t) => t.status === "RED").map((t) => ({ name: t.slug, note: (t.reasons || []).join(", ") })) });
  if (fleet.amber) return degraded(`${plural(fleet.amber, "organisation")} ${fleet.amber === 1 ? "needs" : "need"} attention`);
  if (fleet.unknown) return degraded(`${plural(fleet.unknown, "organisation")} never measured`);
  return up(`${plural(fleet.tenants.length, "organisation")}, all serving`);
}

/** Each process sends itself a test fault every ten minutes (capture-self-test.js). */
async function capture() {
  const c = await require("./health.service").captureHealth();
  if (c.stale) {
    const said = c.problems.map((p) => {
      const where = p.role === "worker" ? "the worker" : "the app";
      return p.reason === "test_failed" ? `in ${where} the test failed ${ago(p.at)} (${p.note || "no reason given"})` : `in ${where} the last test was ${ago(p.at)}`;
    });
    return down(`fault capture has stopped: ${said.join("; ")}`);
  }
  if (!c.tested_at) return unknown("the first test has not run yet");
  return up(`tested ${ago(c.tested_at)}, works`);
}

/**
 * Online Signing (E2E-04): the signing secret this process mints links and
 * codes with. Read from this process's own environment, which is the API's,
 * the one that serves the client pages.
 */
async function signing() {
  const ready = require("../signatures/tokens").signingReady();
  return ready
    ? up("clients can sign and accept quotations online")
    : down("the signing secret is not set: no client can sign or accept a quotation online");
}

/**
 * The registry, in the order drawn. `open` is the console page to look at
 * next. Adding a check is adding a line here.
 */
const CHECKS = [
  { key: "database", name: "Database", run: database, open: "/ops/performance" },
  { key: "cache", name: "Cache and Sessions", run: cache, open: "/ops/performance" },
  { key: "app", name: "App", run: app, open: "/ops/performance" },
  { key: "worker", name: "Worker", run: worker, open: "/ops/performance" },
  { key: "schedulers", name: "Schedulers", run: schedulers },
  { key: "events", name: "Job Backlog", run: events },
  { key: "storage", name: "File Storage", run: storage },
  { key: "disk", name: "Disk", run: disk, open: "/ops/performance" },
  { key: "memory", name: "Memory", run: memory, open: "/ops/performance" },
  { key: "host", name: "Host Collector", run: host, open: "/ops/performance" },
  { key: "backups", name: "Backups", run: backups, open: "/ops/backups" },
  { key: "organisations", name: "Organisations", run: organisations, open: "/ops" },
  { key: "email", name: "Email", run: email, open: "/integrations" },
  { key: "signing", name: "Online Signing", run: signing },
  { key: "push", name: "Device Alerts", run: push },
  { key: "capture", name: "Error Capture", run: capture, open: "/error-center" },
];

/** Run every check at once, each bounded. */
async function runChecks({ only } = {}) {
  const list = only ? CHECKS.filter((c) => only.includes(c.key)) : CHECKS;
  return Promise.all(
    list.map(async (c) => {
      const started = Date.now();
      let result;
      try {
        result = await withDeadline(c.run());
      } catch (err) {
        result = down(String((err && err.message) || err).slice(0, 200));
      }
      return { key: c.key, name: c.name, open: c.open || null, ms: Date.now() - started, ...result };
    }),
  );
}

/** Everything the Status screen draws, in one call. */
async function status() {
  const faults = require("./monitoring-faults.service");
  const [checks, f, alerts] = await Promise.all([
    runChecks(),
    faults.summary().catch(() => ({ open: null, new_today: null, came_back: null, spiking: null })),
    read(
      `SELECT alert_key, kind, title, detail, first_at, last_sent_at, sends FROM platform.monitor_alert
        WHERE cleared_at IS NULL AND NOT one_shot AND sends > 0 ORDER BY first_at DESC LIMIT 20`,
    ).then((r) => r.rows).catch(() => []),
  ]);
  return {
    release: config.BUILD_SHA || null,
    checked_at: new Date().toISOString(),
    checks_down: checks.filter((c) => c.state === "down").length,
    checks_degraded: checks.filter((c) => c.state === "degraded").length,
    faults: f,
    alerts,
    checks,
  };
}

module.exports = { status, runChecks, CHECKS, ago };
