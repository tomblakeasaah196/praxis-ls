/**
 * Health endpoints.
 *
 * Audit OBS-A2 / TEST-D4 (2026-08-04). There was one endpoint:
 *
 *     router.get("/health", (_req, res) => res.json({ ok: true, ts: ... }));
 *
 * It could not fail. It did not touch Postgres, Redis, or the module table — it
 * returned `{ok:true}` as long as the Node process could serve a request. And
 * it was load-bearing in two places: the last line of `scripts/deploy.sh` used
 * it as the gate that says a deploy succeeded, and it was the only thing an
 * external monitor could have watched. A deploy that rolled a container which
 * could not reach the database passed that gate, every time.
 *
 * The audit verified this empirically by taking the database down and watching
 * it still answer 200.
 *
 * Two endpoints now, because they answer different questions and conflating
 * them is what produced the original bug:
 *
 *   GET /api/health        LIVENESS.  "Is this process alive?" Never touches a
 *                          dependency, always 200 while the event loop turns.
 *                          Safe for a container restart policy — a probe that
 *                          fails when the DATABASE is down would restart every
 *                          API container during a database blip, turning a
 *                          degradation into an outage.
 *
 *   GET /api/health/ready  READINESS. "Can this process actually serve?" Probes
 *                          Postgres and Redis, reports the mounted module table
 *                          and the build identity, and returns 503 when a hard
 *                          dependency is down. THIS is the deploy gate and the
 *                          uptime-monitor target.
 *
 * Both are unauthenticated on purpose (a monitor has no credentials) and both
 * are deliberately thin on detail: they report component status and build id,
 * never connection strings, hostnames or error text.
 */

"use strict";

const express = require("express");
const { config } = require("../config/env");
const { mountReport } = require("../shared/http/module-loader");
const { rateLimitStoreKind } = require("../shared/http/rate-limit");
const { isMainAway } = require("../shared/db/db-outage");
const { SYSTEM } = require("../shared/db/viewer");

const router = express.Router();

/** How long a single dependency probe may take before it counts as down. */
const PROBE_TIMEOUT_MS = 2000;

/** Wall-clock process start, so readiness can report uptime. */
const STARTED_AT = new Date();

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} probe timed out after ${ms}ms`)), ms).unref(),
    ),
  ]);
}

/**
 * Build identity (TEST-R2 / OBS-I5). Before this, a running container could not
 * say which commit it was — so "is the fix deployed?" and "what do I roll back
 * to?" were both unanswerable from the running system. Injected at image build
 * time; reports "unknown" honestly rather than guessing.
 */
function buildInfo() {
  return {
    version: require("../../package.json").version,
    commit: config.BUILD_SHA || "unknown",
    built_at: config.BUILD_TIME || "unknown",
    node: process.version,
    env: config.NODE_ENV,
  };
}

/**
 * Probe the PLATFORM database — the pool this process actually uses.
 *
 * The first version of this probe called `config/database.js`'s `query()`. That
 * module exports `initDatabase()`, which is **never called anywhere in src/**,
 * so its pool is permanently null and every query throws
 * "db pool not initialised". The probe therefore reported Postgres down on a
 * perfectly healthy server, returned 503, and failed the deploy at the
 * readiness gate — a false negative that looked exactly like a real outage.
 *
 * What the API genuinely depends on is `services/platform/db.js`: the lazily
 * created pool behind host→tenant resolution and platform auth. If that is
 * unreachable, no request can be routed to a tenant and the process cannot
 * serve, which is precisely the condition readiness should report.
 *
 * Per-tenant pools (registry.service.js) are deliberately NOT probed: they are
 * created on demand per tenant, and opening one here would mean choosing a
 * tenant arbitrarily and paying a connection against the ~12-tenant ceiling
 * (PERF S1) on every health check.
 */
async function probePostgres() {
  // Required lazily so importing this module never opens a connection.
  const platformDb = require("../services/platform/db");
  const started = Date.now();
  await withTimeout(platformDb.query("SELECT 1"), PROBE_TIMEOUT_MS, "postgres");
  return { status: "up", latency_ms: Date.now() - started };
}

async function probeRedis() {
  const { getClient } = require("../config/redis");
  const started = Date.now();
  await withTimeout(getClient().ping(), PROBE_TIMEOUT_MS, "redis");
  return { status: "up", latency_ms: Date.now() - started };
}


/**
 * Count permanently-undelivered business events across every active tenant.
 *
 * OBS-A6. Best-effort by construction: this walks tenant databases, and a
 * single unreachable tenant must not make the whole process report unready.
 * Anything it cannot read is reported as `unknown` rather than silently zero —
 * a census that quietly returns 0 when it failed is the same class of bug as
 * the health check that could not fail.
 */
async function deadLetterSummary() {
  try {
    const registry = require("../services/tenant/registry.service");
    const { countDeadLetters } = require("../orchestration/dispatcher");

    // listActiveTenants() is the real API and already returns connection metas
    // in the same shape resolveByHost gives — the shape withTenantConnection
    // wants. It is what the orchestration fan-out itself uses.
    const tenants = await withTimeout(
      registry.listActiveTenants(),
      PROBE_TIMEOUT_MS,
      "dead-letter tenant list",
    );

    let total = 0;
    const byTenant = {};
    const unreadable = [];

    for (const meta of tenants) {
      try {
         
        const dl = await withTimeout(
          registry.withTenantConnection(meta, "live", (c) => countDeadLetters(c), { viewer: SYSTEM }),
          PROBE_TIMEOUT_MS,
          `dead-letters:${meta.slug}`,
        );
        if (dl.total > 0) byTenant[meta.slug] = dl.total;
        total += dl.total;
      } catch {
        unreadable.push(meta.slug);
      }
    }

    return {
      status: total > 0 ? "degraded" : unreadable.length ? "unknown" : "up",
      total,
      ...(Object.keys(byTenant).length ? { by_tenant: byTenant } : {}),
      ...(unreadable.length ? { unreadable } : {}),
    };
  } catch (err) {
    return { status: "unknown", error: err.message };
  }
}

/**
 * LIVENESS — no dependencies, cannot fail while the process is serving.
 * Shape kept backward-compatible: `{ ok, ts }` plus additive fields, so any
 * existing caller (deploy script, nginx, a bookmark) still works.
 */
router.get("/health", (_req, res) => {
  res.json({
    ok: true,
    ts: new Date().toISOString(),
    status: "alive",
    uptime_s: Math.floor(process.uptime()),
    build: buildInfo(),
    // The live copy on the ops server says so (doc/STANDBY.md); the standby
    // agent reads this to tell the copy's app from one that has taken over.
    ...(config.STANDBY_MODE ? { standby: true } : {}),
    // Known from requests that already failed, never asked here, so this stays
    // a liveness answer. The browser's connection screen reads it: "the server
    // is there" is not "it can load your work", and without this the screen
    // cleared every few seconds of an outage and came straight back.
    ...(isMainAway() ? { database: "away" } : {}),
  });
});

/**
 * READINESS — probes real dependencies. 200 when servable, 503 when not.
 *
 * Redis is reported but NOT fatal: the app is designed to boot degraded without
 * it (OBS-A3 notes it does so silently, which is a separate fix). Postgres is
 * fatal — there is no meaningful request this API can serve without it.
 */
router.get("/health/ready", async (_req, res) => {
  const checks = {};

  const [pg, redis] = await Promise.allSettled([probePostgres(), probeRedis()]);

  checks.postgres =
    pg.status === "fulfilled" ? pg.value : { status: "down", error: pg.reason.message };
  checks.redis =
    redis.status === "fulfilled"
      ? redis.value
      : {
          status: "down",
          error: redis.reason.message,
          // OBS-A3: name what is actually broken. "redis: down" understates it —
          // with Redis gone, sessions, rate limiting, the identity cache,
          // socket.io pub-sub and ALL job enqueueing stop working while the API
          // keeps answering 200s.
          degrades: ["sessions", "rate_limiting", "identity_cache", "socketio_pubsub", "job_enqueueing"],
        };

  // API F-19: a module whose require() throws is skipped and boot continues, so
  // a process can serve an incomplete API and look perfectly healthy. Surfacing
  // it here means the deploy gate and the monitor both see it.
  const mount = mountReport();
  checks.modules = {
    status: mount.skipped.length === 0 ? "up" : "degraded",
    mounted: mount.mounted.length,
    skipped: mount.skipped.map((s) => s.module),
  };

  // SEC-H5: an in-memory limiter store in a multi-container deploy silently
  // multiplies every configured limit by the container count. Worth seeing.
  checks.rate_limit_store = { status: "up", kind: rateLimitStoreKind() };

  // PERF S1: the tenant connection budget, which used to be invisible until
  // Postgres started refusing an unrelated tenant with "too many clients
  // already". `waiting` is the number that matters — anything sustained above
  // zero means requests are queueing for a connection, which is the shape the
  // load test showed before the pool cap and per-request pinning went in.
  try {
    const p = require("../services/tenant/registry.service").poolStats();
    checks.tenant_pools = {
      status: p.waiting > 0 ? "degraded" : "up",
      pools: p.pools,
      cap: p.cap,
      connections: p.connections,
      idle: p.idle,
      waiting: p.waiting,
      // PERF S10: the Host-header cache, which any client can push entries into.
      host_cache: require("../services/tenant/registry.service").hostCacheStats(),
    };
  } catch (err) {
    checks.tenant_pools = { status: "unknown", error: err.message };
  }

  // OBS-A6: dead-lettered business events. Reported here as well as by the
  // worker sweep so the number is available on demand — during an incident you
  // want to know NOW whether money-path events have been dropped, not at the
  // next sweep. Counted across the platform's tenants, best-effort: a census
  // failure must never make the process look unready.
  checks.dead_letters = await deadLetterSummary();

  const fatal = checks.postgres.status === "down";
  const degraded =
    checks.redis.status === "down" ||
    checks.modules.status === "degraded" ||
    checks.dead_letters.status === "degraded" ||
    checks.tenant_pools.status === "degraded";
  // Note that `degraded` still answers 200. Connection queueing must NOT pull
  // the instance out of the load balancer: shedding an instance because it is
  // busy sends its traffic to its equally busy siblings, which is how a slow
  // afternoon becomes an outage. It is reported, not acted on.

  res.status(fatal ? 503 : 200).json({
    ok: !fatal,
    status: fatal ? "unavailable" : degraded ? "degraded" : "ready",
    ts: new Date().toISOString(),
    started_at: STARTED_AT.toISOString(),
    uptime_s: Math.floor(process.uptime()),
    build: buildInfo(),
    checks,
  });
});

/**
 * Can every organisation reach its own database? (Incident 2026-12-07.)
 *
 * SmartLS's connections were all held for 20 minutes while /health/ready
 * answered 200: Postgres was fine, and ready asks Postgres, not each
 * organisation's pool. This checks out one connection from EACH active
 * organisation's pool in this process, the exact path a sign-in takes, and
 * answers 503 when any of them cannot.
 *
 * Polled by the GitHub probe and the ops server's outside watcher. It is
 * unauthenticated and the repository and its probe logs are public, so it says
 * HOW MANY organisations failed, never which: the monitoring worker's alert
 * names the organisation, privately (monitoring-alerts `tenantPoolAlerts`).
 *
 * The answer is cached for TENANT_CHECK_CACHE_MS and concurrent calls share one
 * check, so hammering this cannot cost more than one connection per
 * organisation every half minute.
 */
const TENANT_CHECK_TIMEOUT_MS = 7_000; // past the pool's own 5 s checkout timeout
const TENANT_CHECK_CACHE_MS = 30_000;
let tenantCheck = null; // { at, promise }

async function checkTenantDatabases() {
  const registry = require("../services/tenant/registry.service");
  const tenants = await withTimeout(registry.listActiveTenants(), PROBE_TIMEOUT_MS, "tenant list");
  const results = await Promise.all(
    tenants.map((meta) =>
      withTimeout(
        registry.withTenantConnection(meta, "live", (c) => c.query("SELECT 1"), { viewer: SYSTEM }),
        TENANT_CHECK_TIMEOUT_MS,
        "tenant database",
      ).then(
        () => "ok",
        // EXHAUSTED is this process's own pool refusing a checkout: the one
        // failure a restart of this process fixes. Anything else (a database
        // that is down, a password that changed) a restart would not.
        (err) => (/timeout exceeded when trying to connect/i.test(String(err && err.message)) ? "exhausted" : "failing"),
      ),
    ),
  );
  const failing = results.filter((r) => r !== "ok").length;
  const exhausted = results.filter((r) => r === "exhausted").length;
  return { tenants: tenants.length, failing, exhausted };
}

/**
 * `?only=exhausted` is the CONTAINER's healthcheck (docker-compose.yml) and
 * so the deploy's `up --wait` gate: it fails only on exhaustion, the failure
 * this process can cure by restarting, so one organisation's database being
 * down for its own reasons cannot block every deploy or mark the API unhealthy.
 * Without the parameter, any organisation failing is a 503: the outside
 * watchers want to know about both.
 */
router.get("/health/tenants", async (req, res) => {
  const onlyExhausted = req.query && req.query.only === "exhausted";
  const now = Date.now();
  if (!tenantCheck || now - tenantCheck.at > TENANT_CHECK_CACHE_MS) {
    tenantCheck = { at: now, promise: checkTenantDatabases() };
    // A failed census must not be served from the cache for half a minute.
    tenantCheck.promise.catch(() => {
      tenantCheck = null;
    });
  }
  try {
    const { tenants, failing, exhausted } = await tenantCheck.promise;
    const bad = onlyExhausted ? exhausted > 0 : failing > 0;
    res.status(bad ? 503 : 200).json({
      ok: !bad,
      status: exhausted ? "exhausted" : failing ? "failing" : "answering",
      organisations: tenants,
      failing,
      exhausted,
    });
  } catch {
    // The platform database did not list the organisations: /health/ready
    // says that one. This check cannot tell, so it does not claim either way;
    // the container healthcheck passes, because a restart would not help.
    res.status(onlyExhausted ? 200 : 503).json({ ok: onlyExhausted, status: "unknown" });
  }
});

/**
 * Is anything watching from inside? (Monitoring, doc/OPS_MONITORING.md.)
 *
 * The minute sample, the urgent alerts and the 8am summary all run in the
 * WORKER, and /health/ready does not look at the worker: a dead worker meant
 * a server that answered "ready" while nothing inside it could alert anyone.
 * This answers 503 when the last performance sample or the last worker beat
 * is over five minutes old, and the outside watcher and the GitHub probe poll
 * it, so a silent monitor is itself an alert.
 *
 * Unauthenticated like the rest of /health, so it says only how old the two
 * marks are. Unknown (200) before migration 0130 has run, so a fresh install is
 * not reported as broken.
 */
const MONITOR_STALE_S = 300;

/** The server levels from Edit Targets, or null when there are none yet (the defaults apply). */
async function serverTargets(db) {
  const { SERVER_TARGETS } = require("../services/platform/host-perf");
  try {
    const { rows } = await Promise.race([
      db.query(`SELECT ${SERVER_TARGETS.join(", ")} FROM platform.performance_target WHERE singleton LIMIT 1`),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), PROBE_TIMEOUT_MS)),
    ]);
    if (!rows[0]) return null;
    return Object.fromEntries(SERVER_TARGETS.map((k) => [k, rows[0][k] === null ? null : Number(rows[0][k])]));
  } catch {
    return null; /* @silent:teardown the watcher keeps the levels it last had, or the defaults */
  }
}

router.get("/health/monitor", async (_req, res) => {
  try {
    const db = require("../services/platform/db");
    const { rows } = await Promise.race([
      db.query(
        `SELECT EXTRACT(EPOCH FROM now() - (SELECT max(minute) FROM platform.perf_sample))::int AS sample_age_s,
                EXTRACT(EPOCH FROM now() - (SELECT max(last_beat_at) FROM platform.process_beat WHERE role = 'worker'))::int AS worker_age_s`,
      ),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), PROBE_TIMEOUT_MS)),
    ]);
    const r = rows[0] || {};
    const ages = [r.sample_age_s, r.worker_age_s];
    const stale = ages.some((a) => a === null || a === undefined || a > MONITOR_STALE_S);
    res.status(stale ? 503 : 200).json({
      ok: !stale,
      status: stale ? "stale" : "watching",
      sample_age_s: r.sample_age_s ?? null,
      worker_age_s: r.worker_age_s ?? null,
      // The disk, memory and processor levels set in Edit Targets. The outside
      // watcher reads them every minute, so the ops server is judged by the
      // same levels as this one (host-perf.js). Levels only, nothing private.
      server_targets: await serverTargets(db),
    });
  } catch (err) {
    if (err && err.code === "42P01") return res.json({ ok: true, status: "unknown" });
    res.status(503).json({ ok: false, status: "unavailable" });
  }
});

module.exports = { router, buildInfo, PROBE_TIMEOUT_MS, MONITOR_STALE_S };
