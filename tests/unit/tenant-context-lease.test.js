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
});
