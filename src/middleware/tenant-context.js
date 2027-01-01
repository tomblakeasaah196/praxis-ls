/**
 * Tenant request context (implements the empty stub). Runs after
 * hostTenantResolver (req.tenant) and after auth (optional req.user). Picks the
 * environment (sandbox when X-Praxis-Env: sandbox, live otherwise), binds an
 * ambient request-context, and exposes req.tenantDb(fn).
 */
"use strict";

const requestContext = require("../config/request-context");
const registry = require("../services/tenant/registry.service");
const { AppError } = require("../utils/errors");
const { config } = require("../config/env");
const { logger } = require("../config/logger");
const { runAfterCommit, runUndone, dropAfterCommit } = require("../shared/db/tx");
const viewers = require("../shared/db/viewer");

/**
 * How long one request may hold its tenant connection before it is reported as
 * a fault. Generous on purpose: an ordinary request holds it for milliseconds,
 * and a handler with long work after its last query (a streaming export) hands
 * it back early with `req.releaseDb()`. Past this, something is holding a
 * connection it will never give back, and a pool of 10 can afford few of those.
 */
const LEASE_WATCH_MS = () => Number(config.TENANT_LEASE_WATCH_MS) || 120_000;

/** Report a connection one request has held too long. Never throws. */
function reportLongLease(req, heldMs) {
  try {
    const route = `${req.method} ${req.originalUrl || req.path || ""}`.trim();
    const minutes = Math.round(heldMs / 60_000);
    const err = new Error(
      `A request held a database connection of ${req.tenant.slug} for over ${minutes} minute(s): ${route}`,
    );
    err.name = "TenantConnectionHeld";
    // The route IS the location for this class; the timer's own stack is noise.
    err.stack = `TenantConnectionHeld: ${err.message}\n    at ${route}`;
    logger.error({ tenant: req.tenant.slug, route, held_ms: heldMs, request_id: req.request_id }, err.message);
    // Required here, not at the top: this middleware is loaded by half the
    // codebase, and the reporter pulls in the scrubber, which suites that mock
    // the logger cannot load. Same pattern as registry.service.js.
    require("../shared/observability/error-reporter").report(err, { origin: "server", route, request_id: req.request_id, tenant: req.tenant.slug });
  } catch {
    /* @silent:teardown the watchdog must never be the thing that breaks a request */
  }
}

/**
 * Which schema a request works in: the sandbox when it asks for it, live
 * otherwise. Shared with the realtime socket, which must agree with HTTP.
 *
 * WHY `is_live` IS NOT PART OF THIS ANY MORE (2026-09-29). It used to read
 * `!tenant.is_live && requested === "sandbox"`: once a tenant had been switched
 * live in the platform console, TEST was switched off — SILENTLY. The client
 * never learns `is_live`, so the TEST chip stayed on screen while every request
 * behind it was answered from, and wrote to, LIVE. A person creating "test"
 * employees on a live tenant was hiring real ones.
 *
 * The owner's decision is that TEST keeps working after go-live — it is where
 * a live tenant tries things on its real people (migration 14250 copies them in)
 * — so the header decides, whatever `is_live` says. What still protects LIVE is
 * that it is the DEFAULT: anything but an explicit "sandbox" is live.
 */
function envFor(tenant, requestedHeader) {
  const requested = String(requestedHeader || "").toLowerCase();
  return tenant && requested === "sandbox" ? "sandbox" : "live";
}

function tenantContext(req, res, next) {
  if (!req.tenant) {
    // API-F4. Two different causes reached this line and both answered 500.
    //
    // `req.isPlatform` means hostTenantResolver DID run and deliberately did
    // not set a tenant, because the request arrived on a platform host
    // (localhost, api.*, admin.*, the apex). Asking the tenant API for tenant
    // data over the platform host is a CLIENT error — the wrong Host header —
    // and it is a documented footgun: postman/README.md warns that "localhost
    // is the platform host". Answering 500 told the caller the server was
    // broken when the request was.
    //
    // The message names the fix, because the whole reason this is worth a
    // finding is that the 500 gave the caller nowhere to go.
    if (req.isPlatform) {
      return next(new AppError(
        "WRONG_HOST",
        "This is the tenant API, and the request arrived on a platform host. "
        + "Send it to the tenant's own host (e.g. <slug>.<app-domain>); "
        + "in development, set X-Praxis-Tenant: <slug>.",
        400,
      ));
    }
    // No tenant AND not a platform host means the resolver never ran at all —
    // a misordered middleware chain, which is a programming error and stays a
    // loud, logged, reported 500 (API-F3).
    return next(new AppError("NO_TENANT_CONTEXT", "hostTenantResolver must run first", 500));
  }
  const env = envFor(req.tenant, req.headers["x-praxis-env"]);

  req.env = env;

  /**
   * PERF S2 — one connection per request, not three.
   *
   * Measured: `auth.js` takes a connection, `rbac.js` takes another, the
   * controller takes a third. Each pays `pool.connect()` plus a
   * `SET search_path` round-trip, so effective concurrency was
   * `pool_max / 3` ≈ 2.7 in-flight requests per tenant, and throughput
   * plateaued at ~1,200 req/s while p50 grew 14× under load — textbook
   * queueing on a saturated pool.
   *
   * The connection is acquired LAZILY, on first use, so a request that never
   * touches the database (a 404, a static asset, a health probe) holds
   * nothing. It is released when the response finishes.
   *
   * TWO CONSEQUENCES WORTH BEING EXPLICIT ABOUT:
   *
   * 1. `tenantDb` and `identityDb` now share one connection. Under LIVE they
   *    already wanted the same schema, so this costs nothing. Under sandbox
   *    they differ, and `registry.acquire` re-binds the search_path on each
   *    switch — one SET where there used to be a checkout AND a SET.
   *
   * 2. Two db calls in the same request are no longer isolated from each
   *    other. That is a fix, not a regression: code that assumed otherwise was
   *    already relying on two separate connections silently being two separate
   *    transactions. Verified before making this change that nothing runs
   *    `req.tenantDb` calls concurrently (no Promise.all over them anywhere in
   *    src/), so the serialisation `pg` imposes on a shared client changes no
   *    existing behaviour.
   *
   * A long-running handler now holds its connection for the whole response.
   * `req.releaseDb()` is the escape hatch for a handler that is done with the
   * database and still has work to do — streaming a large export, say.
   */
  let lease = null; // the request's one pooled client, once it is held
  let leaseEnv = null;
  let released = false;
  // The response ended without finishing ('close' with no 'finish'): the
  // browser gave up, so nobody will read what a late query returns.
  let aborted = false;
  // The ONE acquire this request may have in flight. Every caller that finds
  // no lease awaits this same promise, so two concurrent calls share a client
  // rather than each checking one out and the second overwriting the first.
  let acquiring = null;
  // How many `withPinned` calls are running on the lease right now. The lease
  // goes back to the pool only when this is 0 (see `giveBack`).
  let inUse = 0;

  // The watchdog on the held lease. Started when a client is adopted, stopped
  // when it is given back. The timer is unref'd so it never keeps a process up.
  let watchTimer = null;
  const leaseWatch = {
    start() {
      const startedAt = Date.now();
      watchTimer = setTimeout(() => {
        watchTimer = null;
        if (lease) reportLongLease(req, Date.now() - startedAt);
      }, LEASE_WATCH_MS());
      if (watchTimer.unref) watchTimer.unref();
    },
    stop() {
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = null;
    },
  };

  /**
   * INCIDENT 2026-12-07 — HOW A WHOLE TENANT WENT DARK.
   *
   * This used to read `lease = await registry.acquire(...)`. A deploy restarts
   * the API, every open tab reloads through its service worker, and the browser
   * ABORTS the requests it had in flight. The abort fires 'close' while that
   * `await` is still pending: `releaseDb` found no lease, set `released`, and
   * released nothing. The acquire then resolved, assigned `lease`, the handler
   * ran its query, and no listener was left to give the client back.
   *
   * Ten of those in seven seconds filled SmartLS's pool (TENANT_POOL_MAX = 10).
   * From then on every SmartLS request waited 5 s and failed with "timeout
   * exceeded when trying to connect", sign-in and Quick PIN included, for 20
   * minutes, until the API was restarted. Postgres was fine throughout.
   *
   * So the client is adopted ONLY if the request is still alive when the
   * acquire resolves. If it is not, the client goes straight back to the pool
   * and the caller is told why (see `lateClient`). It is never overwritten
   * and never left behind.
   */
  function acquireLease(wantEnv) {
    if (lease) return Promise.resolve(lease);
    if (!acquiring) {
      acquiring = registry
        .acquire(req.tenant, wantEnv, { viewer: ctx.viewer })
        .then((client) => {
          if (released) {
            client.release();
            return null;
          }
          lease = client;
          leaseEnv = wantEnv;
          leaseWatch.start();
          return client;
        })
        .finally(() => {
          acquiring = null;
        });
    }
    return acquiring;
  }

  /** Point the shared lease at an environment's schema, acquiring it first
   *  time. `registry.acquire` owns the SET on checkout, so a later switch is
   *  the one place that repeats it. Resolves false when the request ended
   *  before a client could be held. */
  async function pin(wantEnv) {
    if (!lease) {
      const client = await acquireLease(wantEnv);
      if (!client) return false;
    }
    // Signed in since the connection was taken (a middleware before `auth` used
    // it): the database is told who is reading before the next query.
    if (!registry.POOLED && lease[viewers.VIEWER] !== ctx.viewer) await viewers.setViewer(lease, ctx.viewer);
    if (leaseEnv === wantEnv) return true;
    const client = lease;
    const schema =
      wantEnv === "sandbox"
        ? req.tenant.sandbox_schema || "sandbox"
        : req.tenant.live_schema || "live";
    await client.query(`SET search_path = ${schema}, public`);
    client[registry.SCHEMA] = schema;
    client[registry.ENV] = wantEnv;
    if (lease === client) leaseEnv = wantEnv;
    return true;
  }

  /**
   * A call made once this request's lease is gone, on a checkout of its own
   * that releases itself.
   *
   * `raced` is the case of the incident: the request ended WHILE this call
   * waited for its connection, and that client has already gone back to the
   * pool. Only the request's first database work can be in that position (a
   * held lease is never re-acquired), so if the browser ABORTED, failing it
   * cleanly cannot leave anything half written, and running it (a session
   * refresh, a device touch) would only spend a connection on an answer nobody
   * reads. A request that FINISHED normally keeps the old contract for late
   * work (an audit write fired just before the response).
   *
   * A call that STARTS after the lease is gone keeps the old contract too,
   * aborted or not: it may be the second half of something the handler began.
   */
  function lateClient(wantEnv, fn, raced = false) {
    if (raced && aborted) {
      return Promise.reject(
        new AppError("CLIENT_CLOSED_REQUEST", "The request was closed before its database connection was ready", 499),
      );
    }
    return registry.withTenantConnection(req.tenant, wantEnv, fn, { viewer: ctx.viewer });
  }

  /**
   * Run `fn` with the connection pinned to `wantEnv`, then PUT THE PIN BACK.
   *
   * The restore is the whole point, and it is a bug fix. `tenantDb` and
   * `identityDb` share one connection, and switching between them re-binds
   * `search_path` — so a NESTED call left the connection pointing somewhere the
   * outer callback did not expect:
   *
   *     req.tenantDb(async (c) =>                       // sandbox
   *       service.update(c, { patch: await withDepartment(req, body) }))
   *                              ^ req.identityDb → SET search_path = live
   *                                …and `service.update` then ran on LIVE.
   *
   * Under sandbox that made `PATCH /vacancies/:id` answer "Vacancy not found"
   * (it looked in live for a sandbox row) and, far worse, made `POST` on the
   * same controllers INSERT a sandbox session's row into the LIVE schema.
   * Employees and vacancies both took that path.
   *
   * Restoring costs one extra `SET` per nested call and makes the nesting safe
   * everywhere rather than in the four handlers that happened to be found. The
   * call sites were also unnested, so this is the belt and that is the braces.
   */
  async function withPinned(wantEnv, fn) {
    if (released) {
      // Called after releaseDb() or after the response finished. Fall back to
      // a plain checkout rather than throwing: a late audit or metrics write
      // failing is worse than one extra connection.
      return lateClient(wantEnv, fn);
    }
    const outerEnv = lease ? leaseEnv : null;
    inUse += 1;
    let pinned = false;
    try {
      pinned = await pin(wantEnv);
    } finally {
      if (!pinned) {
        inUse -= 1;
        if (released && inUse === 0) giveBack();
      }
    }
    if (!pinned) return lateClient(wantEnv, fn, true);
    try {
      const client = lease;
      try {
        const out = await fn(client);
        // What waited for a transaction this call opened by hand (shared/db/tx.js).
        await runAfterCommit(client);
        return out;
      } catch (err) {
        // And what counts although that transaction was taken back: a wrong code.
        await runUndone(client);
        throw err;
      } finally {
        // Only when this call actually moved the pin, and only while the lease is
        // still ours — a handler that released mid-flight has nothing to restore.
        if (outerEnv && outerEnv !== wantEnv && !released && lease === client) {
          await pin(outerEnv);
        }
      }
    } finally {
      inUse -= 1;
      // The request ended while this call was still working: it was the last
      // one on the connection, so the connection goes back now.
      if (released && inUse === 0) giveBack();
    }
  }

  function giveBack() {
    if (!lease) return;
    const client = lease;
    lease = null;
    leaseWatch.stop();
    dropAfterCommit(client);
    viewers.release(client);
  }

  /**
   * FAULT 2026-12-07 22:46 UTC — "SAVEPOINT can only be used in transaction
   * blocks" on GET /api/tenant/search, 33 times in seven minutes.
   *
   * This used to give the client back the moment the request ended, even with
   * a handler still running queries on it. ⌘K cancels its previous request on
   * every keystroke, so the browser aborted searches mid-transaction all the
   * time: 'close' handed the connection to the pool while search A was inside
   * its BEGIN, the next search B checked out THE SAME connection, saw A's open
   * transaction (or A's depth counter) and skipped its own BEGIN, and when A
   * committed, B's next SAVEPOINT ran outside any transaction and failed. Two
   * requests sharing one connection is worse than that error, too: they can
   * move each other's search_path between LIVE and TEST.
   *
   * So the end of a request only MARKS the lease released; the connection
   * goes back when the last call running on it finishes (in `withPinned`).
   * No new call ever starts on it: one that begins after the end takes a
   * checkout of its own (`lateClient`).
   */
  req.releaseDb = () => {
    released = true;
    if (inUse === 0) giveBack();
  };
  // 'close' as well as 'finish': an aborted connection never fires 'finish',
  // and a leaked pooled client is how a pool dies.
  res.on("finish", req.releaseDb);
  res.on("close", () => {
    if (!res.writableFinished) aborted = true;
    req.releaseDb();
  });
  /**
   * FAULT 2026-12-22 12:16 UTC: GET /public/services held a connection for good.
   *
   * A visitor who leaves BEFORE this line (a phone losing its signal, a page
   * reloaded at once) has already fired 'close', to nobody. Node then fires
   * neither event for the answer that follows, so nothing gave the connection
   * back, and each one cost the organisation one of its ten until a restart.
   * So ask, once, now that both are listened for. The handler still runs, as
   * it does for any aborted request, on checkouts that release themselves.
   */
  if (res.destroyed) {
    aborted = true;
    req.releaseDb();
  }

  req.tenantDb = (fn) => withPinned(env, fn);
  // Identity is env-independent ("same you, sandbox data"): auth, sessions,
  // devices, 2FA, users and the RBAC grant matrix always resolve against the
  // LIVE/identity schema regardless of X-Praxis-Env, so flipping to Test only
  // sandboxes *business* data — it never logs the user out. Only business
  // reads/writes go through req.tenantDb(env). See doc/SESSION_HANDOFF.md
  // (LIVE/TEST toggle) + doc/DB_ARCHITECTURE.md.
  req.identityDb = (fn) => withPinned("live", fn);
  /**
   * Business data in a NAMED environment, rather than the one the request asked
   * for. The public pages, which have no session and no `X-Praxis-Env` to
   * read (the careers page finds the environment a careers token belongs to
   * and then stays in it). And the employee's own time clock, which is always
   * LIVE: a shift is one record payroll pays on, whatever chip is on screen
   * (attendance.controller `clockDb`), and with it every attendance route
   * (attendance.env `oneClock`: one set of punches, read-only in TEST).
   * Everything else must use
   * `req.tenantDb` — the environment a request runs in is the header's
   * decision, not a handler's.
   */
  req.tenantDbIn = (wantEnv, fn) => withPinned(wantEnv === "sandbox" ? "sandbox" : "live", fn);

  // The company wall (ACC-09): who reads. Nobody until `auth` names the person
  // or the route says it has no reader (middleware/public-reader.js).
  req.viewAs = (viewer) => {
    ctx.viewer = viewers.normalise(viewer);
  };

  const ctx = {
    viewer: viewers.NOBODY,
    tenant: req.tenant.slug,
    userId: req.user ? req.user.user_id : null,
    // OBS-E3: the correlation id was minted by requestIdMiddleware and then
    // thrown away — it reached the response header and nothing else. Carrying
    // it in the ambient context is what lets a log line, an error report and a
    // background job all name the same request.
    requestId: req.request_id || null,
    env,
    // Set by the pools (db-outage.js) once this request is given a connection.
    // Until then it cannot have saved anything, which is what the error handler
    // needs to know when the database goes away. An object, so that a copy of
    // the context (smartcomm.env) shares it.
    dbUse: { held: false },
  };
  req.dbUse = ctx.dbUse;
  return requestContext.run(ctx, () => next());
}

module.exports = { tenantContext, envFor };
