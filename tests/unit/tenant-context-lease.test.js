"use strict";

/**
 * INCIDENT 2026-12-07. A deploy at 11:34 UTC restarted the API, every open tab
 * reloaded through its service worker, and the browser aborted the requests it
 * had in flight. Between 11:35:18 and 11:35:25 all 10 clients of SmartLS's pool
 * were checked out and never returned; for 20 minutes every SmartLS request
 * waited 5 s and failed with "timeout exceeded when trying to connect".
 *
 * The leak was in tenant-context's lazy lease. `pin()` awaited
 * `registry.acquire()`; an abort fired 'close' while that await was pending, so
 * `releaseDb` found no lease, set `released` and released nothing. The acquire
 * then resolved, the handler ran its query on the client (which is why
 * Postgres showed each one idle after an ordinary query), and nothing was left
 * listening to give it back.
 *
 * These tests run the real middleware against a REAL pg-pool (with a fake
 * socket-less client), so `totalCount - idleCount` is the pool's own count of
 * checked-out clients, the number that reached 10 in production.
 */

// A short watchdog, so its tests run in milliseconds. Read once, when env.js
// parses the environment, which is why it is set before anything is required.
process.env.TENANT_LEASE_WATCH_MS = "40";

const { EventEmitter } = require("events");
const Pool = require("pg-pool");

/** A pg client with no socket. `connect` takes `connectDelay` ms. */
let connectDelay = 0;
class FakeClient extends EventEmitter {
  constructor() {
    super();
    this._queryable = true;
    this._ending = false;
    this.queries = [];
  }
  connect(cb) {
    setTimeout(() => cb(null), connectDelay);
  }
  isConnected() {
    return true;
  }
  async query(sql) {
    this.queries.push(sql);
    await new Promise((r) => setImmediate(r));
    // Just enough of Postgres' transaction state for the search fault below.
    if (sql === "BEGIN") this.inTx = true;
    else if (sql === "COMMIT" || sql === "ROLLBACK") this.inTx = false;
    else if (/^SAVEPOINT /.test(sql) && !this.inTx) {
      const err = new Error("SAVEPOINT can only be used in transaction blocks");
      err.code = "25P01";
      throw err;
    }
    return { rows: [] };
  }
  end(cb) {
    this._ending = true;
    this.emit("end");
    if (cb) cb();
    return Promise.resolve();
  }
}

let mockPool;
const mockAcquired = [];

jest.mock("../../src/services/tenant/registry.service", () => ({
  SCHEMA: Symbol.for("praxis.schema"),
  ENV: Symbol.for("praxis.env"),
  acquire: async (_tenant, env) => {
    const client = await mockPool.connect();
    client[Symbol.for("praxis.env")] = env;
    mockAcquired.push(client);
    return client;
  },
  withTenantConnection: async (_tenant, _env, fn) => {
    const client = await mockPool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  },
}));

const mockReports = [];
jest.mock("../../src/shared/observability/error-reporter", () => ({
  report: (err, meta) => {
    mockReports.push({ err, meta });
    return Promise.resolve({ reported: true });
  },
}));

const { tenantContext } = require("../../src/middleware/tenant-context");

const TENANT = { slug: "smartls", live_schema: "live", sandbox_schema: "sandbox" };

/** A request/response pair the middleware can bind to, with no HTTP server. */
function makeReq() {
  const req = { tenant: TENANT, headers: {}, request_id: "r1", method: "GET", originalUrl: "/api/tenant/comms/unread" };
  const res = new EventEmitter();
  res.writableFinished = false;
  return { req, res };
}

function bind(req, res) {
  return new Promise((resolve, reject) => {
    tenantContext(req, res, (err) => (err ? reject(err) : resolve()));
  });
}

/** The browser gave up: 'close' with no 'finish'. */
function abort(res) {
  res.emit("close");
}

/** A response that completed normally: 'finish', then 'close'. */
function finish(res) {
  res.writableFinished = true;
  res.emit("finish");
  res.emit("close");
}

const checkedOut = () => mockPool.totalCount - mockPool.idleCount;
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  connectDelay = 0;
  mockReports.length = 0;
  mockAcquired.length = 0;
  mockPool = new Pool({ Client: FakeClient, max: 10, connectionTimeoutMillis: 200, idleTimeoutMillis: 0 });
});

afterEach(() => {
  // Not awaited: pool.end() waits for checked-out clients, and a test that
  // has just proved a leak must fail on its assertion, not on a hook timeout.
  mockPool.end().catch(() => {});
});

describe("tenant-context lease (incident 2026-12-07)", () => {
  it("returns the client when the request is aborted while the acquire is in flight", async () => {
    connectDelay = 20;
    const { req, res } = makeReq();
    await bind(req, res);

    const call = req.tenantDb(async (c) => c.query("SELECT 1"));
    // The abort lands while pool.connect() is still pending.
    abort(res);
    await call.catch(() => {});
    await settle();

    expect(mockAcquired).toHaveLength(1);
    expect(checkedOut()).toBe(0);
  });

  it("gives the client back when the visitor had left before the request got here (fault 22/12/2026)", async () => {
    // Over a real socket: what matters is what Node does, and after an early
    // abort it fires neither 'finish' nor 'close' for the answer that follows.
    const http = require("http");
    const events = [];
    let handled;
    const done = new Promise((r) => (handled = r));
    const server = http.createServer(async (req, res) => {
      // Finding the organisation, the rate limit, ... took longer than the visitor
      // stayed. Waited for, not timed: on a busy machine 60 ms was sometimes too short.
      if (!req.aborted) await new Promise((r) => req.once("aborted", r));
      req.tenant = TENANT;
      await bind(req, res);
      res.on("finish", () => events.push("finish"));
      res.on("close", () => events.push("close"));
      const rows = await req.tenantDb(async (c) => c.query("SELECT 1"));
      res.end(JSON.stringify(rows));
      await settle();
      handled();
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const visitor = http.get({ host: "127.0.0.1", port: server.address().port, path: "/" });
    visitor.on("error", () => {});
    server.once("request", () => visitor.destroy());
    await done;
    server.close();

    expect(events).toEqual([]);
    expect(checkedOut()).toBe(0);
    await settle(80); // past the watchdog
    expect(mockReports).toHaveLength(0);
  });

  it("does not run an aborted request's query on the late client", async () => {
    connectDelay = 20;
    const { req, res } = makeReq();
    await bind(req, res);

    const ran = jest.fn();
    const call = req.tenantDb(async (c) => {
      ran();
      return c.query("UPDATE user_session SET last_seen_at = now()");
    });
    abort(res);
    await expect(call).rejects.toMatchObject({ code: "CLIENT_CLOSED_REQUEST" });
    expect(ran).not.toHaveBeenCalled();
    await settle();
    expect(checkedOut()).toBe(0);
  });

  it("finishes work that started before a normal response ended, on a client it gives back", async () => {
    connectDelay = 20;
    const { req, res } = makeReq();
    await bind(req, res);

    // A fire-and-forget write started just before the handler responded.
    const call = req.tenantDb(async (c) => {
      await c.query("INSERT INTO audit_log DEFAULT VALUES");
      return "written";
    });
    finish(res);
    await expect(call).resolves.toBe("written");
    await settle();
    expect(checkedOut()).toBe(0);
  });

  it("still runs a call that starts after an abort, on its own client it gives back", async () => {
    const { req, res } = makeReq();
    await bind(req, res);
    await req.tenantDb(async (c) => c.query("INSERT INTO a DEFAULT VALUES"));
    abort(res);
    // The second half of what the handler began: not failed, not leaked.
    await expect(req.tenantDb(async (c) => c.query("INSERT INTO b DEFAULT VALUES"))).resolves.toEqual({ rows: [] });
    await settle();
    expect(checkedOut()).toBe(0);
  });

  it("uses one client for concurrent calls in one request", async () => {
    connectDelay = 10;
    const { req, res } = makeReq();
    await bind(req, res);

    const seen = [];
    await Promise.all([
      req.tenantDb(async (c) => seen.push(c)),
      req.identityDb(async (c) => seen.push(c)),
      req.tenantDb(async (c) => seen.push(c)),
    ]);

    expect(mockAcquired).toHaveLength(1);
    expect(new Set(seen).size).toBe(1);
    expect(checkedOut()).toBe(1);
    finish(res);
    expect(checkedOut()).toBe(0);
  });

  it("never overwrites a held lease", async () => {
    const { req, res } = makeReq();
    await bind(req, res);

    const first = await req.tenantDb(async (c) => c);
    const second = await req.tenantDb(async (c) => c);
    expect(second).toBe(first);
    expect(mockAcquired).toHaveLength(1);
    finish(res);
    expect(checkedOut()).toBe(0);
  });

  it("gives every client back after a burst of aborted requests, and the pool still serves", async () => {
    connectDelay = 15;
    const calls = [];
    for (let i = 0; i < 40; i += 1) {
      const { req, res } = makeReq();
      await bind(req, res);
      calls.push(req.tenantDb(async (c) => c.query("SELECT 1")).catch(() => {}));
      // Abort some at once, some a moment later: both sides of the acquire.
      if (i % 2) abort(res);
      else setTimeout(() => abort(res), 5);
    }
    await Promise.all(calls);
    await settle(80);

    expect(mockPool.totalCount - mockPool.idleCount).toBe(0);

    // The pool is not poisoned: a normal request after the burst succeeds.
    const { req, res } = makeReq();
    await bind(req, res);
    await expect(req.tenantDb(async (c) => c.query("SELECT 1"))).resolves.toEqual({ rows: [] });
    finish(res);
    expect(checkedOut()).toBe(0);
  });

  it("releases at most once when both 'finish' and 'close' fire", async () => {
    const { req, res } = makeReq();
    await bind(req, res);
    await req.tenantDb(async (c) => c.query("SELECT 1"));
    // pg-pool throws on a double release; a throw here would fail the test.
    expect(() => {
      finish(res);
      req.releaseDb();
    }).not.toThrow();
    expect(checkedOut()).toBe(0);
  });

  describe("watchdog", () => {
    it("reports a connection held past the limit as a fault naming the route", async () => {
      const { req, res } = makeReq();
      await bind(req, res);
      await req.tenantDb(async (c) => c.query("SELECT 1"));
      await settle(80);

      expect(mockReports).toHaveLength(1);
      expect(mockReports[0].meta.route).toBe("GET /api/tenant/comms/unread");
      expect(mockReports[0].err.message).toMatch(/smartls/);
      finish(res);
    });

    it("stays quiet for a request that gave its connection back in time", async () => {
      const { req, res } = makeReq();
      await bind(req, res);
      await req.tenantDb(async (c) => c.query("SELECT 1"));
      // A streaming export: done with the database, still writing.
      req.releaseDb();
      await settle(80);

      expect(mockReports).toHaveLength(0);
      finish(res);
    });
  });

  /**
   * FAULT 2026-12-07 22:46 UTC, GET /api/tenant/search, 33 times: "SAVEPOINT
   * can only be used in transaction blocks". ⌘K cancels the previous search on
   * every keystroke. The abort gave search A's connection back to the pool
   * while A was still inside its transaction; search B checked out the same
   * connection, joined A's transaction instead of opening its own, and failed
   * on its next SAVEPOINT once A committed.
   */
  describe("a request aborted in the middle of its work (the ⌘K search fault)", () => {
    const { atomically } = require("../../src/shared/db/tx");
    let gateA;
    let gateB;
    const opened = () => {
      let open;
      const p = new Promise((r) => (open = r));
      return { p, open };
    };

    /** search.service's shape: one transaction, a SAVEPOINT per provider. */
    const search = (c, wait, inside = () => {}) =>
      atomically(c, async () => {
        await c.query("SAVEPOINT praxis_search");
        await c.query("RELEASE SAVEPOINT praxis_search");
        inside(c);
        await wait;
        await c.query("SAVEPOINT praxis_search");
        await c.query("RELEASE SAVEPOINT praxis_search");
        return "answered";
      });

    beforeEach(() => {
      // One connection, so a connection handed back early is the one B gets.
      mockPool = new Pool({ Client: FakeClient, max: 1, connectionTimeoutMillis: 500, idleTimeoutMillis: 0 });
      gateA = opened();
      gateB = opened();
    });

    it("keeps the connection until the aborted search has finished, so the next search gets its own transaction", async () => {
      const a = makeReq();
      await bind(a.req, a.res);
      let aClient = null;
      const searchA = a.req.tenantDb((c) => search(c, gateA.p, (held) => (aClient = held)));
      await settle(30);
      // A is inside its transaction, between two providers.
      expect(aClient && aClient.inTx).toBe(true);

      // The next keystroke: the browser cancels A and asks again.
      abort(a.res);
      const b = makeReq();
      await bind(b.req, b.res);
      const usedByB = [];
      const searchB = b.req.tenantDb((c) => {
        usedByB.push(c);
        return search(c, gateB.p);
      });
      await settle(10);

      // A is still working, so its connection is not B's yet.
      expect(usedByB).toHaveLength(0);
      expect(checkedOut()).toBe(1);

      gateA.open();
      await expect(searchA).resolves.toBe("answered");
      gateB.open();
      await expect(searchB).resolves.toBe("answered");

      finish(b.res);
      await settle();
      expect(checkedOut()).toBe(0);
    });

    it("gives the connection back once the aborted request's last call ends", async () => {
      const a = makeReq();
      await bind(a.req, a.res);
      const searchA = a.req.tenantDb((c) => search(c, gateA.p));
      await settle(10);
      abort(a.res);
      expect(checkedOut()).toBe(1);
      gateA.open();
      await searchA;
      await settle();
      expect(checkedOut()).toBe(0);
    });
  });
});
