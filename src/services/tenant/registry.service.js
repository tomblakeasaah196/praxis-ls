/**
 * Tenant connection registry — resolves a request's Host header to a tenant and
 * hands out a pooled connection to THAT tenant's own Postgres database, bound to
 * the right schema (live | sandbox). One pool per tenant DB, created lazily and
 * cached. This is what replaces the old single-pool/RLS approach.
 * See doc/DB_ARCHITECTURE.md §1.
 */
"use strict";

const { Pool } = require("pg");
const { registerType } = require("pgvector/pg");
// Must load before the first query on any pool: it makes `date` columns arrive
// as `YYYY-MM-DD` strings rather than timezone-shifted Dates. See the module.
require("../../shared/db/pg-date-types");
const { config } = require("../../config/env");
const { logger } = require("../../config/logger");
const { guardPool, kindOf } = require("../../shared/db/db-outage");
const { runAfterCommit, runUndone, dropAfterCommit } = require("../../shared/db/tx");
const dbCredentials = require("./db-credential.service");
const viewers = require("../../shared/db/viewer");
const { AppError } = require("../../utils/errors");

const HOST_TTL_MS = 60_000;
const hostCache = new Map(); // host -> { meta, expires }  (insertion-ordered => LRU)

/**
 * PERF S10. The host cache is keyed by ATTACKER-CONTROLLED INPUT and was never
 * evicted.
 *
 * Any client can send an arbitrary `Host` header. Each unknown host allocated a
 * permanent Map entry AND cost one platform-DB query — unbounded memory growth
 * plus a query-amplification vector, from an unauthenticated request. Negative
 * results were cached too, which helps the amplification but makes the growth
 * worse: every junk host is remembered forever.
 *
 * Two bounds. A hard cap with LRU eviction stops the growth; a periodic sweep
 * of expired entries stops a burst of one-off hosts sitting in memory until
 * something else pushes them out. Negative caching is KEPT — it is what stops the
 * DB query on a repeat of the same junk host — but a miss now expires sooner
 * than a hit, because a host that does not resolve is far more likely to be
 * noise than a host that does.
 */
const HOST_CACHE_MAX = Number(config.HOST_CACHE_MAX || 5_000);
const HOST_MISS_TTL_MS = 10_000;

/** Drop expired entries, then LRU-evict down to the cap. */
function trimHostCache() {
  const now = Date.now();
  for (const [h, v] of hostCache) {
    if (v.expires <= now) hostCache.delete(h);
  }
  while (hostCache.size > HOST_CACHE_MAX) {
    // Map iteration is insertion-ordered, so the first key is the oldest write.
    hostCache.delete(hostCache.keys().next().value);
  }
}
const pools = new Map(); // db_name -> Pool  (insertion-ordered => LRU by re-insert)
// db_name -> Promise<Pool>. WS-S2 made pool creation async (a vault read), so
// concurrent first-requests for the same tenant must share one creation rather
// than each building a pool and orphaning all but the last.
const inflight = new Map();

/**
 * PERF S1. Which schema a pooled connection is currently bound to.
 *
 * Symbol rather than a string key: these clients are long-lived, shared, and
 * handed back to `pg`, which owns the object.
 */
const SCHEMA = Symbol.for("praxis.conn.schema");

/**
 * WS-S3. Which tenant a checked-out connection belongs to.
 *
 * WHY THIS EXISTS AT ALL
 *
 *   Entitlement lives in the PLATFORM database and is keyed by `tenant_id`.
 *   Enforcement has to happen at the point of the action — inside the AI gate,
 *   inside the mail sender — and those functions are handed a tenant CLIENT, not
 *   a tenant id. `app_user.createUser` gets one only because its controller
 *   threads `req.tenant.tenant_id` down by hand, and there are six more call
 *   sites that would each need the same treatment.
 *
 *   Threading it through every one of them means changing signatures across
 *   modules that have no business knowing about billing, and — worse — any
 *   caller that forgets becomes a silent enforcement hole. The check would pass
 *   because it never ran. That is the exact failure mode this work exists to
 *   remove, so it must not be reintroduced by the plumbing.
 *
 *   `acquire()` is the single choke point every tenant connection passes
 *   through, from HTTP requests and from background jobs alike. Stamping the id
 *   here means anything holding a tenant client can resolve its tenant, and
 *   "the caller forgot to pass it" stops being reachable.
 *
 * Symbol, for the same reason as SCHEMA: `pg` owns these objects and they are
 * long-lived and shared.
 */
const TENANT_ID = Symbol.for("praxis.conn.tenant");

/**
 * The tenant a client belongs to, or null.
 *
 * Returns null rather than throwing: the callers are enforcement gates, and each
 * has its own considered answer for "I could not determine the tenant" (see
 * `entitlement.guard`). Throwing a different error from here would take that
 * decision away from them.
 */
function tenantIdOf(client) {
  return (client && client[TENANT_ID]) || null;
}

/**
 * WS-S1. Set by `acquire()` when the connection's schema is NOT the server-side
 * default and therefore has to be pinned inside a transaction — the pooled
 * sandbox case, and any tenant whose role predates the `ALTER ROLE ... SET
 * search_path` that `ensureTenantRole()` now applies.
 */
const NEEDS_PIN = Symbol.for("praxis.conn.needsPin");
// G2 — which environment a pooled client is bound to, so downstream services
// (email, PDF watermarking) can refuse or mark side-effects without the caller
// threading `env` through every signature. Set in acquire(), re-set by the
// tenant-context lease when it switches schemas.
const ENV = Symbol.for("praxis.conn.env");

/**
 * Whether a transaction pooler sits between this process and Postgres.
 *
 * Read once: it is deployment topology, not a runtime condition, and a value
 * that could change mid-process would make the search_path handling below
 * ambiguous in exactly the way that produces a silent wrong-schema read.
 */
const POOLED = Boolean(config.TENANT_DB_POOLER_HOST);

/**
 * PERF S1 — the global connection budget.
 *
 * The measured failure: one `pg.Pool` per tenant DB, `max: 8`, cached in an
 * UNBOUNDED Map. Postgres ships `max_connections=100`, so 12 warm tenants hold
 * 96 backend connections and tenant 13 is refused with "sorry, too many clients
 * already". Horizontal scaling made it worse, not better — each replica opens
 * its own pools, so three replicas cut the ceiling to ~4 tenants.
 *
 * Three things were missing and are added here:
 *
 *   1. A CAP ON THE NUMBER OF POOLS, with LRU eviction. A tenant that has not
 *      been touched in a while should not hold a pool open forever. The Map is
 *      insertion-ordered, so re-inserting on access makes it an LRU for free.
 *
 *   2. IDLE CONNECTIONS THAT ACTUALLY GO AWAY. `min: 0` plus an explicit idle
 *      timeout means a warm-but-quiet tenant settles back to zero backend
 *      connections instead of holding its full `max`.
 *
 *   3. A SEAM FOR PgBouncer. doc/DB_ARCHITECTURE.md:46 anticipates "PgBouncer
 *      at 10+ tenants" and the code had nowhere to put it. Setting
 *      TENANT_DB_POOLER_HOST routes every tenant pool through the pooler
 *      without touching a line of application code. That is the real answer
 *      above a few dozen tenants; everything else here buys the runway to get
 *      there.
 *
 * What this does NOT do is pretend a single process can serve unlimited
 * tenants. It converts a hard cliff — an unrecoverable connection error on an
 * unrelated tenant's request — into eviction and queueing, which degrade.
 */
const POOL_CACHE_MAX = Number(config.TENANT_POOL_CACHE_MAX || 24);
const POOL_IDLE_MS = Number(config.TENANT_POOL_IDLE_MS || 10_000);

// Lazy platform pool for registry lookups.
let platformPool = null;
function platform() {
  if (!platformPool) {
    platformPool = new Pool({
      host: config.DB_HOST,
      port: config.DB_PORT,
      database: config.DB_NAME,
      user: config.DB_USER,
      password: config.DB_PASSWORD,
      ssl: config.DB_SSL ? { rejectUnauthorized: false } : false,
      max: config.DB_POOL_MAX,
    });
    // It had no `error` listener at all, so a database restart ended the
    // process (faults 5, 9, 10 and 12 of 24/12/2026).
    guardPool(platformPool, {
      onDrop: (err) => {
        logger.error({ err }, "registry pool error");
        require("../../shared/observability/capture").capture(err, { severity: "notice", route: "db/platform-pool/registry" });
      },
    });
  }
  return platformPool;
}

const normHost = (h) =>
  String(h || "")
    .toLowerCase()
    .split(":")[0]
    .trim();

/**
 * Resolve a Host header to tenant metadata (cached). Returns null if unknown.
 *
 * While the database is away, the last answer stands, however old: reloading
 * the page must still bring the app, which then shows its connection screen,
 * and a tenant's own domain must not turn into the staff sign-in.
 */
async function resolveByHost(hostHeader) {
  const host = normHost(hostHeader);
  const hit = hostCache.get(host);
  if (hit && hit.expires > Date.now()) return hit.meta;
  try {
    return await lookUpHost(host);
  } catch (err) {
    if (hit && hit.meta && kindOf(err)) return hit.meta;
    throw err;
  }
}

async function lookUpHost(host) {
  const { rows } = await platform().query(
    // `s.surface` is the only column this query takes from the subdomain row,
    // and it rides along here rather than in a second lookup because the answer
    // is already cached per host — the static mounts in server.js ask on every
    // page request, and a second round trip per asset is not worth one string.
    `SELECT t.slug, t.tenant_id, t.status, t.is_live, t.sandbox_wipe_days,
            s.surface, s.public_base,
            td.db_host, td.db_port, td.db_name, td.app_role, td.secret_ref,
            td.live_schema, td.sandbox_schema, td.pool_max
       FROM platform.subdomain s
       JOIN platform.tenant t ON t.tenant_id = s.tenant_id
       JOIN platform.tenant_database td ON td.tenant_id = t.tenant_id AND td.is_active
      WHERE s.host = $1
      LIMIT 1`,
    [host],
  );
  const meta = rows[0] || null;
  // A resolved host is worth remembering for the full minute; an unresolved one
  // is probably a scanner, so it earns ten seconds — long enough to absorb a
  // burst without holding the entry.
  hostCache.set(host, {
    meta,
    expires: Date.now() + (meta ? HOST_TTL_MS : HOST_MISS_TTL_MS),
  });
  trimHostCache();
  return meta;
}

function invalidateHost(host) {
  hostCache.delete(normHost(host));
}

/**
 * Resolve a tenant SLUG to connection metadata (same shape resolveByHost
 * returns). Platform-pool read, uncached.
 *
 * Used where the tenant is carried in a trusted signed token rather than the
 * Host header — specifically the mail OAuth callback, whose single canonical
 * redirect URI serves every tenant (Google forbids wildcard redirect URIs), so
 * the tenant rides in the signed `state` and is resolved here by slug.
 */
async function resolveBySlug(slug) {
  const s = String(slug || "").toLowerCase().trim();
  if (!s) return null;
  const { rows } = await platform().query(
    // No `surface` here: this path is keyed on the tenant, not on a host, so
    // there is no subdomain row to read one from. Its only caller is the mail
    // OAuth callback, which never serves an app — but leaving the field absent
    // rather than guessing 'erp' keeps "we do not know" distinguishable from
    // "we know it is the workspace".
    `SELECT t.slug, t.tenant_id, t.status, t.is_live, t.sandbox_wipe_days,
            td.db_host, td.db_port, td.db_name, td.app_role, td.secret_ref,
            td.live_schema, td.sandbox_schema, td.pool_max
       FROM platform.tenant t
       JOIN platform.tenant_database td ON td.tenant_id = t.tenant_id AND td.is_active
      WHERE t.slug = $1
      LIMIT 1`,
    [s],
  );
  return rows[0] || null;
}

/**
 * Tenant meta by id, for code that holds a tenant client and must reach the
 * OTHER environment of the same tenant.
 *
 * The one caller today is AI metering: spend is a property of the organisation,
 * not of the environment (owner decision 3 Dec 2026, "Test and Live count
 * together"), so a question asked in TEST is recorded in the LIVE ledger. The
 * sandbox client knows its tenant id (`tenantIdOf`) but not its connection
 * details, which is what this returns.
 *
 * Cached for a minute, keyed by id, bounded: a question makes several metered
 * calls and each would otherwise re-read the platform tables.
 */
const byIdCache = new Map();
const BY_ID_TTL_MS = 60_000;
const BY_ID_MAX = 256;

async function resolveById(tenantId) {
  const id = String(tenantId || "").trim();
  if (!id) return null;
  const hit = byIdCache.get(id);
  if (hit && hit.at > Date.now() - BY_ID_TTL_MS) return hit.meta;
  const { rows } = await platform().query(
    `SELECT t.slug, t.tenant_id, t.status, t.is_live, t.sandbox_wipe_days,
            td.db_host, td.db_port, td.db_name, td.app_role, td.secret_ref,
            td.live_schema, td.sandbox_schema, td.pool_max
       FROM platform.tenant t
       JOIN platform.tenant_database td ON td.tenant_id = t.tenant_id AND td.is_active
      WHERE t.tenant_id = $1
      LIMIT 1`,
    [id],
  );
  const meta = rows[0] || null;
  if (byIdCache.size >= BY_ID_MAX) byIdCache.delete(byIdCache.keys().next().value);
  byIdCache.set(id, { meta, at: Date.now() });
  return meta;
}

/** The schema this tenant's connections default to when nothing says otherwise. */
const liveSchemaOf = (meta) => meta.live_schema || "live";
const schemaFor = (meta, env) =>
  env === "sandbox" ? meta.sandbox_schema || "sandbox" : liveSchemaOf(meta);

/**
 * Drop the least recently used pool once the cache is over its cap.
 *
 * `pool.end()` waits for in-flight queries and closes idle sockets, so an
 * eviction never interrupts a request that is mid-flight. It is fire-and-forget
 * on purpose: the caller wants a connection now, not to wait on someone else's
 * teardown.
 */
function evictIfNeeded() {
  while (pools.size > POOL_CACHE_MAX) {
    const [oldest, pool] = pools.entries().next().value;
    pools.delete(oldest);
    logger.info({ db: oldest, pools: pools.size }, "evicting least recently used tenant pool");
    Promise.resolve(pool.end()).catch((err) =>
      logger.warn({ err, db: oldest }, "tenant pool eviction failed"),
    );
  }
}

/**
 * Get (or create) the pool for a tenant DB.
 *
 * WS-S2 made this async: the tenant's password is resolved from the platform
 * vault, which is a query. That introduces a race the synchronous version could
 * not have — two concurrent requests for a tenant with no cached pool would both
 * miss, both await, and both construct a Pool, leaking one of them (its sockets
 * are never closed because only the second is stored). `inflight` collapses
 * concurrent creations onto one promise so exactly one pool is ever built.
 */
async function poolFor(meta) {
  const existing = pools.get(meta.db_name);
  if (existing) {
    // Re-insert to move to the end: the Map is insertion-ordered, so the first
    // entry is always the least recently used.
    pools.delete(meta.db_name);
    pools.set(meta.db_name, existing);
    return existing;
  }
  const pending = inflight.get(meta.db_name);
  if (pending) return pending;

  const creation = createPool(meta).finally(() => inflight.delete(meta.db_name));
  inflight.set(meta.db_name, creation);
  return creation;
}

/**
 * A login no row rule binds (a superuser, or the tables' owner) shows everything,
 * company wall or not. The console refuses to turn the wall on over one, but a
 * process whose lookup of the tenant's own password failed falls back to the
 * shared login on its own. So a connection on the shared login finds out once
 * whether the rules bind it, and `refuseUnbound` asks at each checkout.
 */
const UNBOUND = Symbol("praxis.conn.unbound");
async function noteUnbound(c, cred) {
  if (cred.source !== "shared") return;
  const { rows } = await c.query(
    `SELECT r.rolsuper OR r.rolbypassrls OR COALESCE(pg_has_role(current_user,
              (SELECT relowner FROM pg_class WHERE oid = to_regclass('live.employee')), 'USAGE'), false) AS unbound
       FROM pg_roles r WHERE r.rolname = current_user`);
  c[UNBOUND] = !rows[0] || rows[0].unbound === true;
}
async function refuseUnbound(client, meta, viewer) {
  if (!client[UNBOUND] || viewer === viewers.SYSTEM) return;
  const { rows } = await client.query("SELECT 1 FROM live.feature_state WHERE feature_key = 'company_wall' AND state = 'on'");
  if (!rows.length) return;
  // The next request builds a new pool, and looks the tenant's password up again.
  if (pools.has(meta.db_name)) void invalidatePool(meta.db_name);
  logger.error({ db: meta.db_name, slug: meta.slug }, "the company wall is on and this login is not bound by it: refused");
  throw new AppError("WALL_LOGIN", "We cannot open your organisation safely right now. Please try again in a moment.", 503);
}

/** Build a tenant pool. Only ever called through `poolFor`'s in-flight guard. */
async function createPool(meta) {
  const schema = liveSchemaOf(meta);

  // WS-S2: authenticate with THIS tenant's own credential when one has been
  // provisioned, falling back to the shared deploy-wide password otherwise, so
  // the rollout is incremental and a tenant that has not been rotated keeps
  // working. See db-credential.service.js.
  const cred = await dbCredentials.resolveCredential(meta);
  if (cred.source === "shared") {
    logger.debug(
      { db: meta.db_name, slug: meta.slug },
      "tenant pool using shared credential — WS-S2 backfill pending for this tenant",
    );
  }

  const pool = new Pool({
    // PERF S1 seam: point every tenant pool at PgBouncer by setting
    // TENANT_DB_POOLER_HOST. The tenant's own host/port stay in the registry so
    // migrations and provisioning (which must NOT go through a transaction
    // pooler) keep talking to Postgres directly.
    // HOST AND PORT MOVE TOGETHER, and that is the whole point of `POOLED`.
    //
    // INCIDENT 2026-08-12 (second half). These two resolved INDEPENDENTLY:
    //
    //     host: config.TENANT_DB_POOLER_HOST || meta.db_host,
    //     port: config.TENANT_DB_POOLER_PORT || meta.db_port,
    //
    // `.env.example` ships `TENANT_DB_POOLER_PORT=6432` next to an empty
    // `TENANT_DB_POOLER_HOST`, because a port with no host reads as harmless. It
    // is not: 6432 is truthy, so a deployment that copied the template sent every
    // tenant connection to the REAL Postgres host on the POOLER's port. Nothing
    // listens there — `ECONNREFUSED <postgres-ip>:6432` — and every tenant
    // request failed, with `TENANT_DB_POOLER_HOST` demonstrably empty and the
    // comment above it promising that meant "direct to Postgres".
    //
    // Half a pooler configuration is not a configuration. Either both values come
    // from the pooler or neither does.
    host: POOLED ? config.TENANT_DB_POOLER_HOST : meta.db_host,
    port: POOLED ? Number(config.TENANT_DB_POOLER_PORT) || 6432 : meta.db_port,
    database: meta.db_name,
    user: cred.user,
    password: cred.password,
    ssl: config.DB_SSL ? { rejectUnauthorized: false } : false,
    max: meta.pool_max || config.TENANT_POOL_MAX,

    // PERF S1: a quiet tenant must not keep holding backend connections.
    min: 0,
    idleTimeoutMillis: POOL_IDLE_MS,
    // Fail a checkout rather than hang forever behind a saturated pool. A 503
    // an operator can see beats a request that never returns.
    connectionTimeoutMillis: Number(config.TENANT_POOL_ACQUIRE_TIMEOUT_MS || 5_000),

    // PERF S2: bind the default search_path as a STARTUP PARAMETER. This is the
    // difference between paying a `SET search_path` round-trip on every single
    // checkout and paying none: the value arrives with the connection handshake.
    // A sandbox request still issues one SET (see acquire()), which is the
    // uncommon case.
    //
    // WS-S1 — NOT SENT WHEN A POOLER IS IN FRONT. PgBouncer rejects the `options`
    // startup parameter, so this line is why enabling the pooler would have
    // failed every tenant connection. Adding `options` to
    // `ignore_startup_parameters` looks like the fix and is worse: PgBouncer then
    // accepts the connection and DISCARDS the setting, so queries run on the
    // wrong search_path. When pooled, the schema comes from the role instead
    // (`ALTER ROLE ... IN DATABASE ... SET search_path`, set by
    // `ensureTenantRole()`), which the pooler cannot strip.
    ...(POOLED ? {} : { options: `-c search_path=${schema},public` }),

    // INCIDENT 2026-12-07 — PREPARE THE CONNECTION BEFORE IT IS HANDED OUT.
    //
    // This was `pool.on("connect", async (c) => registerType(c))`. pg-pool
    // emits 'connect' and does NOT await the listener, so the pgvector type
    // lookup (a `pg_type` query) was still running when the caller issued its
    // first query on the same client. The log said so: "Calling client.query()
    // when the client is already executing a query". It also meant the vector
    // parser could be missing for that first query, so an embedding could come
    // back as a string.
    //
    // `onConnect` is awaited: pg-pool hands the client out only once it has
    // resolved. A failure is swallowed below, as before, so a tenant without
    // the extension still connects.
    onConnect: async (c) => {
      // Mirror the startup parameter so acquire() knows it need not re-SET.
      //
      // Only valid when we actually sent one. Under a pooler the schema is a role
      // default: still correct, still not something this connection set — but the
      // FIRST checkout must not assume it, because a tenant whose role predates the
      // ALTER ROLE would then silently run on `public`. `acquire()` verifies once
      // per connection instead.
      c[SCHEMA] = POOLED ? null : schema;
      await noteUnbound(c, cred);
      try {
        await registerType(c);
      } catch {
        /* @silent:storage|parse|teardown — pgvector optional in some envs */
      }
    },
  });
  guardPool(pool, {
    onDrop: (err) => {
      logger.error({ err, db: meta.db_name }, "tenant pool error");
      // Counted on Faults at notice (audit 08/12: log only), on the tenant's own
      // row, so a database that keeps dropping connections shows a rising count.
      // A restart is not that, and the reporter leaves it out (db-outage.js).
      require("../../shared/observability/capture").capture(err, {
        severity: "notice", route: "db/tenant-pool", tenant: meta.slug || null,
      });
    },
  });
  // Self-healing (noteTimeout, resetPool): every client this pool opened,
  // checked out or not, and when one last came back.
  const h = { createdAt: Date.now(), lastReleaseAt: 0, timeouts: [], clients: new Set(), resetAt: null };
  pool[HEAL] = h;
  pool.on("connect", (c) => h.clients.add(c));
  pool.on("remove", (c) => h.clients.delete(c));
  pool.on("release", () => {
    h.lastReleaseAt = Date.now();
  });
  pools.set(meta.db_name, pool);
  evictIfNeeded();
  return pool;
}

/**
 * INCIDENT 2026-12-07 — POOL EXHAUSTION MUST BE SEEN.
 *
 * SmartLS's pool was full for 20 minutes and nobody was told: each refused
 * request reported a fault under its OWN route, so the Faults screen showed a
 * scatter of unrelated-looking errors and no alert named the organisation.
 *
 * A checkout that times out now ALSO reports one fault per organisation, under
 * a fixed name and message, so every refusal for that organisation counts
 * against one row whatever route it came from, and whether or not the handler
 * caught it (the PWA branding route did). The monitoring worker reads that row
 * (monitoring-alerts `tenantPoolExhausted`) and raises an urgent alert naming
 * the organisation, with an All Clear when the refusals stop.
 */
const POOL_EXHAUSTED_NAME = "TenantPoolExhausted";
const isAcquireTimeout = (err) => /timeout exceeded when trying to connect/i.test(String((err && err.message) || ""));

function reportPoolExhausted(meta, pool) {
  try {
    const slug = meta.slug || meta.db_name;
    const max = (pool && pool.options && pool.options.max) || meta.pool_max || config.TENANT_POOL_MAX;
    const err = new Error(`${slug} could not get a database connection: all ${max} were in use`);
    err.name = POOL_EXHAUSTED_NAME;
    err.stack = `${POOL_EXHAUSTED_NAME}: ${err.message}\n    at registry.acquire (${slug})`;
    const stats = pool ? { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount } : {};
    logger.error({ tenant: slug, db: meta.db_name, max, ...stats }, err.message);
    require("../../shared/observability/error-reporter").report(err, {
      origin: "server",
      tenant: slug,
      route: `tenant pool ${slug}`,
      extra: { max, ...stats },
    });
  } catch {
    /* @silent:teardown — reporting a full pool must never mask the timeout itself */
  }
}

/**
 * INCIDENT 2026-12-07 — THE POOL HEALS ITSELF.
 *
 * The owner's requirement after SmartLS was down for 20 minutes: it is
 * "avoided automatically, without me having to do anything". The leak that
 * caused it is fixed in tenant-context, and this is the layer that holds
 * whatever leaks next.
 *
 * A pool is STUCK when checkouts keep timing out AND nothing has come back to
 * it for a while: every client is held and none is being returned. That is the
 * signature of a leak, and it is different from a busy pool, whose clients
 * come back all the time (a busy pool times out too, but it releases). A stuck
 * pool is torn down: every client it opened is closed, the leaked ones
 * included, which gives their connections back to Postgres, and the next
 * request builds a fresh pool. The organisation recovers in seconds, with no
 * restart and nobody involved.
 *
 * A request still holding one of the closed clients gets an error on its next
 * query; a leaked client has no such request, which is the point. Each reset is
 * reported as a `TenantPoolReset` fault naming the organisation, and the
 * monitoring worker turns it into one alert with an All Clear
 * (monitoring-alerts `tenantPoolAlerts`).
 *
 * If resets do not hold (a second one for the same organisation within
 * TENANT_POOL_RESTART_WINDOW_MS), this process asks to be restarted: it sends
 * itself SIGTERM, shuts down gracefully, Docker's `restart: unless-stopped`
 * starts it again, and nginx serves from the standby meanwhile. Never in a
 * process younger than the window, so it cannot loop.
 */
const POOL_RESET_NAME = "TenantPoolReset";
const HEAL = Symbol.for("praxis.pool.heal");
const healCfg = () => ({
  timeouts: Number(config.TENANT_POOL_HEAL_TIMEOUTS) || 5,
  windowMs: Number(config.TENANT_POOL_HEAL_WINDOW_MS) || 60_000,
  stuckMs: Number(config.TENANT_POOL_HEAL_STUCK_MS) || 30_000,
  restartWindowMs: Number(config.TENANT_POOL_RESTART_WINDOW_MS) || 10 * 60_000,
});
/** slug -> times this process reset that organisation's pool. */
const resets = new Map();

/** Count one refused checkout; reset the pool when it is stuck. */
function noteTimeout(meta, pool, now = Date.now()) {
  const h = pool && pool[HEAL];
  if (!h || h.resetAt) return false;
  const c = healCfg();
  h.timeouts = h.timeouts.filter((t) => now - t < c.windowMs);
  h.timeouts.push(now);
  const quietFor = now - Math.max(h.lastReleaseAt, h.createdAt);
  if (h.timeouts.length < c.timeouts || quietFor < c.stuckMs) return false;
  const reason = `${h.timeouts.length} refused checkouts in ${Math.round(c.windowMs / 1000)} s and none returned for ${Math.round(quietFor / 1000)} s`;
  resetPool(meta, pool, { now, reason });
  return true;
}

/**
 * Tear one organisation's pool down and close every client it opened. Never
 * throws. Also callable by hand with just the tenant's meta.
 */
function resetPool(meta, pool = pools.get(meta.db_name), { now = Date.now(), reason = "reset on request" } = {}) {
  if (!pool) return false;
  const h = pool[HEAL] || { clients: new Set() };
  if (h.resetAt) return false;
  h.resetAt = now;
  const slug = meta.slug || meta.db_name;
  if (pools.get(meta.db_name) === pool) pools.delete(meta.db_name);
  const held = [...h.clients];
  // Not awaited: pool.end() waits for checked-out clients, and a leaked one
  // never comes back. Closing the clients below is what frees them.
  try {
    Promise.resolve(pool.end()).catch(() => {});
  } catch {
    /* @silent:teardown — the pool is being discarded either way */
  }
  for (const client of held) {
    try {
      Promise.resolve(client.end()).catch(() => {});
    } catch {
      /* @silent:teardown — a client already closed is the outcome we want */
    }
  }
  const list = (resets.get(slug) || []).filter((t) => now - t < healCfg().restartWindowMs);
  list.push(now);
  resets.set(slug, list);
  reportPoolReset(meta, held.length, reason);
  if (list.length >= 2) restartProcess(slug);
  return true;
}

function reportPoolReset(meta, closed, reason) {
  try {
    const slug = meta.slug || meta.db_name;
    const err = new Error(`${slug}'s database connections were reset automatically: ${closed} closed (${reason})`);
    err.name = POOL_RESET_NAME;
    err.stack = `${POOL_RESET_NAME}: ${err.message}\n    at registry.resetPool (${slug})`;
    logger.error({ tenant: slug, db: meta.db_name, closed, reason }, err.message);
    require("../../shared/observability/error-reporter").report(err, {
      origin: "server",
      tenant: slug,
      route: `tenant pool ${slug}`,
      extra: { closed, reason },
    });
  } catch {
    /* @silent:teardown — the reset itself has happened; reporting it must not undo that */
  }
}

/**
 * Resets have not held: ask for a fresh process. Graceful (SIGTERM runs the
 * server's own shutdown), and never in a process younger than the restart
 * window, so a fault that survives restarts cannot turn into a restart loop.
 */
let restarting = false;
function restartProcess(slug) {
  if (restarting) return;
  if (config.NODE_ENV === "test" || String(config.TENANT_POOL_SELF_RESTART) === "false") return;
  if (process.uptime() * 1000 < healCfg().restartWindowMs) {
    logger.error({ tenant: slug }, "tenant pool reset twice, but this process is too young to restart itself");
    return;
  }
  restarting = true;
  logger.error({ tenant: slug }, "tenant pool resets did not hold; restarting this process");
  // A moment for the fault report to be written first.
  setTimeout(() => process.kill(process.pid, "SIGTERM"), 3_000).unref();
}

/** What the healer has done in this process, for /api/health/ready and tests. */
function healStats() {
  const out = {};
  for (const [slug, list] of resets) {
    out[slug] = { resets: list.length, last_reset_at: new Date(list[list.length - 1]).toISOString() };
  }
  return out;
}

/**
 * Check out a connection bound to the right schema, and hand back an explicit
 * release.
 *
 * PERF S2. The old code issued `SET search_path` on EVERY checkout. Two changes
 * remove almost all of them:
 *
 *   - the pool sets the live schema as a startup parameter, so a fresh
 *     connection is already correct and costs nothing;
 *   - the connection remembers which schema it is on, so the SET is issued only
 *     when it actually has to change.
 *
 * A pooled connection that a sandbox request flipped is flipped back by the
 * next live request that lands on it. There is no reset-on-release, because a
 * reset is a round-trip too and the comparison already makes it unnecessary.
 *
 * WS-S1 — WHY THE POOLED PATH IS DIFFERENT
 *
 *   Under a TRANSACTION pooler, `SET search_path` issued outside a transaction is
 *   not reliable: node-postgres runs it as its own implicit transaction, after
 *   which PgBouncer may hand the underlying server connection to someone else.
 *   The next statement can land on a different backend that never saw the SET.
 *   Between `live` and `sandbox` for the SAME tenant that is a correctness bug;
 *   it is not a cross-tenant leak, because PgBouncer pools per (database, user)
 *   and each tenant has its own database and role.
 *
 *   So when pooled: `live` needs no statement at all — the role carries the
 *   search_path as a server-side default — and `sandbox` is pinned inside an
 *   explicit transaction by `withTenantConnection`, which is the only scope in
 *   which `SET LOCAL` is guaranteed to apply to the statements that follow it.
 *
 * WHO IS READING (ACC-09, the company wall). `viewer` is written on the
 * connection before it is handed out, whoever held it before. Left out, it is
 * the one of the request or job this runs in; with neither, it is nobody, and
 * nobody sees nothing once the wall is on. See shared/db/viewer.js.
 */
async function acquire(meta, env, { viewer = viewers.ambientViewer() } = {}) {
  const schema = schemaFor(meta, env);
  const pool = await poolFor(meta);
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    if (isAcquireTimeout(err)) {
      reportPoolExhausted(meta, pool);
      noteTimeout(meta, pool);
    }
    throw err;
  }

  // WS-S3 — stamp the tenant before anything can use the connection, and on
  // BOTH paths below. See the TENANT_ID comment: enforcement gates downstream
  // resolve the tenant from the client rather than from an argument each caller
  // has to remember to pass.
  client[TENANT_ID] = meta.tenant_id || null;
  client[ENV] = env;

  try {
    await refuseUnbound(client, meta, viewer);
  } catch (err) {
    client.release(true);
    throw err;
  }

  if (POOLED) {
    // THE WALL IS NOT HELD OVER A TRANSACTION POOLER. A setting made outside a
    // transaction would stay on a server connection the next statement of
    // SOMEBODY ELSE may be given, which is the one mistake this must never
    // make. So the viewer is not written at all here: with the wall on, a
    // pooled deployment shows nothing behind it to anybody, and the console
    // refuses to turn it on (company-wall.service `problems`).
    // Verify rather than assume, once per connection. A tenant provisioned before
    // the ALTER ROLE has no server-side default, and silently serving that tenant
    // from `public` is the failure mode worth one round-trip to rule out.
    try {
      if (client[SCHEMA] === null) {
        const { rows } = await client.query("SHOW search_path");
        client[SCHEMA] = String(rows[0].search_path || "").split(",")[0].trim();
      }
      if (client[SCHEMA] !== schema) {
        // Not the role default (sandbox, or a tenant missing the ALTER ROLE).
        // Caller must pin it transactionally — see withTenantConnection.
        client[NEEDS_PIN] = schema;
      } else {
        client[NEEDS_PIN] = null;
      }
    } catch (err) {
      client.release();
      throw err;
    }
    return client;
  }

  try {
    if (client[SCHEMA] !== schema) {
      await client.query(`SET search_path = ${schema}, public`);
      client[SCHEMA] = schema;
    }
    await viewers.setViewer(client, viewer);
  } catch (err) {
    // Closed, not returned: whose eyes it holds is not known.
    client.release(true);
    throw err;
  }
  return client;
}

/**
 * Run `fn(client)` on the tenant DB with search_path bound to the environment.
 * `viewer`: who reads (see `acquire`); `"system"` for work done for nobody.
 */
async function withTenantConnection(meta, env, fn, { viewer } = {}) {
  const client = await acquire(meta, env, viewer === undefined ? {} : { viewer });
  const pin = POOLED ? client[NEEDS_PIN] : null;
  try {
    if (!pin) {
      try {
        const out = await fn(client);
        await runAfterCommit(client);
        return out;
      } catch (err) {
        await runUndone(client);
        throw err;
      }
    }

    // WS-S1 — the pooled sandbox path (and any tenant whose role predates the
    // server-side default). `SET LOCAL` is transaction-scoped, and a transaction
    // is the only thing a transaction pooler guarantees stays on one backend, so
    // this is the sole construct that makes the schema hold for `fn`'s
    // statements. Outside a transaction the setting can be silently dropped.
    await client.query("BEGIN");
    try {
      await client.query(`SET LOCAL search_path = ${pin}, public`);
      const out = await fn(client);
      await client.query("COMMIT");
      return out;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        /* @silent:storage|parse|teardown — the connection is going back to the pool either way */
      }
      throw err;
    }
  } finally {
    dropAfterCommit(client);
    viewers.release(client);
  }
}

/** Host-cache occupancy, so PERF S10's bound is observable and not just asserted. */
function hostCacheStats() {
  return { size: hostCache.size, cap: HOST_CACHE_MAX };
}

/** Pools currently held, for /api/health/ready and the metrics endpoint. */
function poolStats() {
  const out = [];
  let total = 0;
  let idle = 0;
  let waiting = 0;
  for (const [db, p] of pools) {
    out.push({ db, total: p.totalCount, idle: p.idleCount, waiting: p.waitingCount });
    total += p.totalCount;
    idle += p.idleCount;
    waiting += p.waitingCount;
  }
  return { pools: pools.size, cap: POOL_CACHE_MAX, connections: total, idle, waiting, detail: out };
}

/**
 * All LIVE tenants with an active database, as connection metas (same shape
 * resolveByHost returns). Used by background fan-out schedulers (orchestration
 * dispatch, aging, scheduled reports) to iterate tenants. Platform-pool read.
 */
async function listActiveTenants() {
  const { rows } = await platform().query(
    // `display_name` rides along for the fan-outs that put the tenant's own
    // name in front of an outsider — the careers job-alert digest names the
    // company in its subject and greeting. It is one NOT NULL column already on
    // the row, so every scheduler gets it for free and the ones that do not
    // care simply ignore it, the same way they ignore the schema columns.
    `SELECT t.slug, t.display_name, t.tenant_id, t.status, t.is_live, t.sandbox_wipe_days,
            t.last_sandbox_wipe_at,
            td.db_host, td.db_port, td.db_name, td.app_role, td.secret_ref,
            td.live_schema, td.sandbox_schema, td.pool_max
       FROM platform.tenant t
       JOIN platform.tenant_database td ON td.tenant_id = t.tenant_id AND td.is_active
      WHERE t.status = 'LIVE'
      ORDER BY t.slug`,
  );
  return rows;
}

/**
 * Drop a tenant's cached pool so the next request rebuilds it.
 *
 * WS-S2: a pool holds the password it was constructed with, so rotating a
 * tenant's credential is only half done until the pool built on the old one is
 * discarded. `pool.end()` waits for in-flight queries, so this does not
 * interrupt a request mid-flight — the same contract as LRU eviction.
 */
async function invalidatePool(dbName) {
  const pool = pools.get(dbName);
  if (!pool) return false;
  pools.delete(dbName);
  try {
    await pool.end();
  } catch (err) {
    logger.warn({ err, db: dbName }, "tenant pool close failed during invalidation");
  }
  return true;
}

async function closeAll() {
  for (const p of pools.values()) await p.end();
  pools.clear();
  inflight.clear();
  if (platformPool) {
    await platformPool.end();
    platformPool = null;
  }
}

/**
 * Where a tenant's PUBLIC site lives, as an absolute origin + base (13792).
 *
 * ── WHY THIS EXISTS AT ALL ────────────────────────────────────────────────
 *
 * Every other absolute public URL in this product is built from the REQUEST —
 * `req.protocol + "://" + req.headers.host`, as the sitemap does. A background
 * job has no request, and a job-alert email full of relative links is a digest
 * of dead links: it spends the one piece of attention the recipient was going
 * to give it, and they do not open the next one.
 *
 * ── WHICH HOST, WHEN A TENANT HAS SEVERAL ─────────────────────────────────
 *
 * The public-surface host first, and among those the primary — a tenant who
 * brought their own domain wants mail pointing at it, not at the workspace
 * subdomain. `surface = 'public'` hosts serve the site at the ROOT and
 * `public_base` applies to workspace hosts only, which is the rule
 * `public-web-paths.js` states and `joinBase` implements; this reads it from
 * the same two columns rather than restating it.
 *
 * `https` unconditionally, and not because the column says so — it does not.
 * A link in an email is followed on a network nobody here chose, and there is
 * no version of this where an unencrypted one is the right answer.
 *
 * Returns `null` when the tenant has no host on file. The caller must treat
 * that as "cannot send", never as a relative fallback.
 */
async function publicSiteBaseUrl(tenantId) {
  const { rows } = await platform().query(
    `SELECT host, surface, public_base
       FROM platform.subdomain
      WHERE tenant_id = $1
      ORDER BY (surface = 'public') DESC, is_primary DESC, created_at
      LIMIT 1`,
    [tenantId],
  );
  const row = rows[0];
  if (!row || !row.host) return null;
  const base = row.surface === "public" ? "" : String(row.public_base || "/public");
  return "https://" + row.host + (base === "/" ? "" : base);
}

/**
 * The origin of the tenant's own PUBLIC-surface host (`surface = 'public'`,
 * normally a domain the client brought), or null when it has none.
 *
 * ── WHY LINKS FOR OUTSIDERS WANT A DIFFERENT ORIGIN ─────────────────────────
 *
 * The staff app is an installable PWA whose manifest scope is `/` on the
 * workspace host (src/routes/pwa.js). Once a staff member installs it, Android
 * (WebAPK intent filters) and desktop Chromium (link capturing) open EVERY link
 * on that origin in the app window — including a portal set-password link a
 * staff member was sent to test, or opens on a shared phone. A manifest scope
 * is a path prefix and cannot exclude `/portal`, so the only complete answer is
 * an origin the staff PWA does not own. A public-surface host is exactly that,
 * and it already serves `/portal/*` (public-web's router is mounted at its root
 * and keeps the `/portal` prefix — see public-web/src/app/router.tsx).
 *
 * No `public_base` here, unlike `publicSiteBaseUrl`: the portal never moves
 * (src/shared/http/public-web-paths.js), so the caller appends `/portal/...`.
 * Null — not the workspace host — when there is no public host, so the caller
 * keeps its own origin, which is the host the request actually arrived on.
 */
async function publicSurfaceOrigin(tenantId) {
  if (!tenantId) return null;
  const { rows } = await platform().query(
    `SELECT host
       FROM platform.subdomain
      WHERE tenant_id = $1 AND surface = 'public'
      ORDER BY is_primary DESC, created_at
      LIMIT 1`,
    [tenantId],
  );
  const host = rows[0] && rows[0].host;
  return host ? `https://${host}` : null;
}

/**
 * Every PUBLIC-surface host of a tenant (`surface = 'public'`): the domains
 * that serve its website at their root. For IndexNow (shared/http/indexnow.js),
 * which tells search engines about a page on each host that publishes it.
 * Lower-cased, primary first; [] when the tenant has none.
 */
async function publicHosts(tenantId) {
  if (!tenantId) return [];
  const { rows } = await platform().query(
    `SELECT host
       FROM platform.subdomain
      WHERE tenant_id = $1 AND surface = 'public'
      ORDER BY is_primary DESC, created_at`,
    [tenantId],
  );
  return rows.map((r) => normHost(r.host)).filter(Boolean);
}

/**
 * The tenant's own slug and the origin its assets are fetched from by something
 * OUTSIDE the app — today, an email-signature card sitting in a recipient's
 * mail client.
 *
 * ── WHY NOT THE APEX ──────────────────────────────────────────────────────
 *
 * `https://<APP_BASE_DOMAIN>/…` is what the signature renderer used to build,
 * and the apex is in `PLATFORM_HOSTS` (see middleware/host-tenent-resolver.js):
 * it is the marketing/platform host, not anybody's workspace. A tenant's asset
 * addressed there is a link out of their own product into ours, and on any
 * deployment where the apex is not this Node process it is simply a broken
 * image in every signature that went out.
 *
 * ── WHICH HOST, WHEN A TENANT HAS SEVERAL ─────────────────────────────────
 *
 * The WORKSPACE host first — the opposite preference from `publicSiteBaseUrl`
 * next door, and deliberately so. That one is building links a person is meant
 * to follow to the tenant's marketing site, so a domain the client brought is
 * the better answer. This one is building a `src` a mail client fetches with no
 * session: it wants the host the platform provisions and holds a certificate
 * for, which is the `surface = 'erp'` row. Among equals, the primary, then the
 * oldest — the same tie-break, so the two functions cannot disagree about which
 * of a tenant's hosts is "theirs".
 *
 * The slug rides along because the caller needs both and they come from one
 * row: the host addresses the asset and the slug namespaces it in storage.
 *
 * A LEFT JOIN, so a tenant with no subdomain row still yields its slug — the
 * caller can still build a conventional `<slug>.<base>` from that, which is
 * strictly better than the apex. Returns null only for an unknown tenant.
 */
async function workspaceOrigin(tenantId) {
  if (!tenantId) return null;
  const { rows } = await platform().query(
    // `(s.surface = 'public') ASC` puts the workspace rows first; a tenant with
    // no subdomain at all joins to one all-NULL row, which sorts last under
    // Postgres's NULLS LAST default and is the only row there is anyway.
    `SELECT t.slug, s.host
       FROM platform.tenant t
       LEFT JOIN platform.subdomain s ON s.tenant_id = t.tenant_id
      WHERE t.tenant_id = $1
      ORDER BY (s.surface = 'public') ASC, s.is_primary DESC, s.created_at
      LIMIT 1`,
    [tenantId],
  );
  const row = rows[0];
  if (!row) return null;
  // `https` unconditionally, for the reason publicSiteBaseUrl gives: this is
  // followed on a network nobody here chose.
  return {
    slug: row.slug || null,
    origin: row.host ? `https://${row.host}` : null,
  };
}

module.exports = {
  resolveByHost,
  resolveBySlug,
  resolveById,
  workspaceOrigin,
  invalidateHost,
  invalidatePool,
  poolFor,
  acquire,
  withTenantConnection,
  listActiveTenants,
  publicSiteBaseUrl,
  publicSurfaceOrigin,
  publicHosts,
  poolStats,
  hostCacheStats,
  closeAll,
  SCHEMA,
  TENANT_ID,
  ENV,
  tenantIdOf,
  POOL_EXHAUSTED_NAME,
  POOL_RESET_NAME,
  resetPool,
  healStats,
  POOLED,
};
