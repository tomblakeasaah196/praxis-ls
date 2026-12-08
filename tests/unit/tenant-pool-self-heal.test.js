"use strict";

/**
 * PROOF THAT A LEAKED POOL RECOVERS BY ITSELF (incident 2026-12-07).
 *
 * The owner's requirement: a repeat of 7 Dec is "avoided automatically, without
 * me having to do anything". The leak itself is fixed in tenant-context; this
 * suite proves the layer underneath, which holds whatever leaks next. It runs
 * the REAL registry on a REAL pg-pool (with a socket-less client), leaks every
 * connection on purpose, and checks the organisation is served again with
 * nobody restarting anything.
 */

// Small numbers, so the proof runs in milliseconds. Read once by env.js.
process.env.TENANT_POOL_ACQUIRE_TIMEOUT_MS = "30";
process.env.TENANT_POOL_HEAL_TIMEOUTS = "5";
process.env.TENANT_POOL_HEAL_WINDOW_MS = "60000";
process.env.TENANT_POOL_HEAL_STUCK_MS = "50";

const { EventEmitter } = require("events");

class mockFakeClient extends EventEmitter {
  constructor() {
    super();
    this._queryable = true;
    this._ending = false;
  }
  connect(cb) {
    setImmediate(() => cb(null));
  }
  isConnected() {
    return !this._ending;
  }
  async query() {
    if (this._ending) throw new Error("Client was closed and is not queryable");
    return { rows: [] };
  }
  end(cb) {
    this._ending = true;
    this._queryable = false;
    this.emit("end");
    if (cb) cb();
    return Promise.resolve();
  }
}

jest.mock("pg", () => {
  const PgPool = jest.requireActual("pg-pool");
  class Pool extends PgPool {
    constructor(opts) {
      super({ ...opts, Client: mockFakeClient });
    }
  }
  return { Pool, types: { setTypeParser: () => {} } };
});
jest.mock("pgvector/pg", () => ({ registerType: async () => {} }));
jest.mock("../../src/services/tenant/db-credential.service", () => ({
  resolveCredential: async () => ({ source: "shared", user: "app", password: "x" }),
}));
const mockReports = [];
jest.mock("../../src/shared/observability/error-reporter", () => ({
  report: (err, meta) => {
    mockReports.push({ err, meta });
    return Promise.resolve({ reported: true });
  },
}));

const registry = require("../../src/services/tenant/registry.service");

const SMARTLS = { slug: "smartls", tenant_id: "t1", db_name: "tenant_smartls", db_host: "db", db_port: 5432, live_schema: "live", sandbox_schema: "sandbox", pool_max: 3 };
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const checkedOut = (p) => p.totalCount - p.idleCount;

beforeEach(() => {
  mockReports.length = 0;
});

afterAll(async () => {
  await registry.closeAll().catch(() => {});
});

describe("a leaked tenant pool heals itself", () => {
  it("is torn down after repeated refusals with nothing returned, and the organisation is served again", async () => {
    // Leak every connection, the way 7 Dec did.
    const leaked = [];
    for (let i = 0; i < SMARTLS.pool_max; i += 1) leaked.push(await registry.acquire(SMARTLS, "live"));
    const stuck = await registry.poolFor(SMARTLS);
    expect(checkedOut(stuck)).toBe(3);
    await settle(80); // nothing has come back for longer than STUCK_MS

    // Requests now time out, exactly as sign-in and Quick PIN did.
    const refused = [];
    for (let i = 0; i < 5; i += 1) {
      refused.push(await registry.acquire(SMARTLS, "live").then(() => "served", (e) => e.message));
    }
    expect(refused.every((m) => /timeout exceeded when trying to connect/.test(m))).toBe(true);

    // The fifth refusal reset the pool: the leaked clients are closed (their
    // connections go back to Postgres) and the reset is reported, by name.
    expect(leaked.every((c) => c._ending)).toBe(true);
    expect(registry.healStats().smartls).toMatchObject({ resets: 1 });
    const reset = mockReports.find((r) => r.err.name === registry.POOL_RESET_NAME);
    expect(reset.err.message).toMatch(/^smartls's database connections were reset automatically: 3 closed/);
    expect(reset.meta.tenant).toBe("smartls");

    // Served again, on a fresh pool, with nobody involved.
    const fresh = await registry.poolFor(SMARTLS);
    expect(fresh).not.toBe(stuck);
    const client = await registry.acquire(SMARTLS, "live");
    await expect(client.query("SELECT 1")).resolves.toEqual({ rows: [] });
    client.release();
    expect(checkedOut(fresh)).toBe(0);

    // A leaked client that is released late does not hurt the new pool.
    expect(() => leaked[0].release()).not.toThrow();
    expect(checkedOut(fresh)).toBe(0);
  });

  it("does not reset a busy pool whose clients keep coming back", async () => {
    const BUSY = { ...SMARTLS, slug: "busy", db_name: "tenant_busy" };
    const held = [];
    for (let i = 0; i < BUSY.pool_max; i += 1) held.push(await registry.acquire(BUSY, "live"));
    const pool = await registry.poolFor(BUSY);
    await settle(80);
    for (let i = 0; i < 6; i += 1) {
      // A client came back a moment ago (and was taken again at once): busy, not stuck.
      pool.emit("release");
      await registry.acquire(BUSY, "live").catch(() => {});
    }
    expect(registry.healStats().busy).toBeUndefined();
    expect(await registry.poolFor(BUSY)).toBe(pool);
    held.forEach((c) => c.release());
  });

  it("does not reset on a refusal or two", async () => {
    const QUIET = { ...SMARTLS, slug: "quiet", db_name: "tenant_quiet" };
    const held = [];
    for (let i = 0; i < QUIET.pool_max; i += 1) held.push(await registry.acquire(QUIET, "live"));
    await settle(80);
    await registry.acquire(QUIET, "live").catch(() => {});
    await registry.acquire(QUIET, "live").catch(() => {});
    expect(registry.healStats().quiet).toBeUndefined();
    held.forEach((c) => c.release());
  });
});
