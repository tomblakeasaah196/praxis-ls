"use strict";
/**
 * Fault 0e40f52c (25/12/2026 06:07, fatal): "Connection terminated due to
 * connection timeout", from eight jobs in the same twentieth of a second.
 *
 * The database was well. A deploy had just started the worker, its help-index
 * job was reading the Help Center's guide on the one thread every job shares,
 * and the server was slow that morning, so what takes a second and a half took
 * five. The database had answered; nobody was there to hear it, and the first
 * thing to run afterwards was pg-pool's own five-second clock.
 *
 * The real driver and the real pool, against a small server, with this very
 * process frozen under them.
 */
const { FakePostgres } = require("../helpers/fake-postgres");

const LIMIT_MS = 250;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Hold the thread, as one long piece of work does. */
const freeze = (ms) => {
  const until = Date.now() + ms;
  while (Date.now() < until);
};

let pg;
let filed;
let registry;
const meta = () => ({
  slug: "acme", tenant_id: "11111111-1111-1111-1111-111111111111", status: "LIVE",
  db_host: "127.0.0.1", db_port: pg.port, db_name: "tenant_acme", app_role: "app",
  live_schema: "live", sandbox_schema: "sandbox", pool_max: 2,
});
const connecting = async () => {
  while (!registry.poolStats().connections) await new Promise(setImmediate);
};

beforeEach(async () => {
  pg = await new FakePostgres().start();
  jest.resetModules();
  Object.assign(process.env, {
    DB_HOST: "127.0.0.1", DB_PORT: String(pg.port), TENANT_DB_POOLER_HOST: "", TENANT_POOL_ACQUIRE_TIMEOUT_MS: String(LIMIT_MS),
  });
  filed = [];
  jest.doMock("../../src/shared/observability/error-store", () => ({ persist: (p) => filed.push(p) }));
  jest.doMock("../../src/services/tenant/db-credential.service", () => ({
    resolveCredential: async () => ({ source: "tenant", user: "app", password: "x" }),
  }));
  registry = require("../../src/services/tenant/registry.service");
});
afterEach(async () => {
  await registry.closeAll().catch(() => {});
  await pg.close();
  delete process.env.TENANT_POOL_ACQUIRE_TIMEOUT_MS;
});

describe("this process freezes while a job is being connected", () => {
  test("the job gets its connection, and does its work once", async () => {
    let runs = 0;
    const job = registry.withTenantConnection(meta(), "live", async (c) => {
      runs += 1;
      await c.query("SELECT 'reminders'");
      return "done";
    });
    await connecting();
    freeze(LIMIT_MS * 2);
    await expect(job).resolves.toBe("done");
    expect(runs).toBe(1);
    expect(pg.seen.filter((s) => /reminders/.test(s))).toHaveLength(1);
  });

  test("so does one waiting for a connection in use, and the pool is not called full", async () => {
    const held = [await registry.acquire(meta(), "live"), await registry.acquire(meta(), "live")];
    const waiting = registry.acquire(meta(), "live");
    await wait(20);
    freeze(LIMIT_MS * 2);
    setImmediate(() => held.forEach((c) => c.release()));
    (await waiting).release();
    expect(filed.map((f) => f.name)).toEqual([]);
  });

  test("a database that does not answer the second time either is told as before", async () => {
    pg.mute = true;
    const job = registry.acquire(meta(), "live").catch((e) => e);
    await connecting();
    freeze(LIMIT_MS * 2);
    expect((await job).message).toBe("Connection terminated due to connection timeout");
    expect(pg.lines).toBe(2);
  });
});

test("a slow database, met by a process with time to listen, is told at the first try", async () => {
  // A longer wait than the others: 200 ms of a stalled test machine is most of
  // LIMIT_MS, which is a freeze, and is then rightly asked twice (CI, 01/01/2027).
  const limit = LIMIT_MS * 6;
  process.env.TENANT_POOL_ACQUIRE_TIMEOUT_MS = String(limit);
  jest.resetModules();
  registry = require("../../src/services/tenant/registry.service");
  pg.mute = true;
  const from = Date.now();
  const err = await registry.acquire(meta(), "live").catch((e) => e);
  expect(err.message).toBe("Connection terminated due to connection timeout");
  expect(pg.lines).toBe(1);
  expect(Date.now() - from).toBeLessThan(limit * 1.8);
});

/** A few busy milliseconds are ordinary work, not a freeze, however short the wait was. */
test("a busy moment is not a freeze: the caller is told at the first try", async () => {
  const { EventEmitter } = require("node:events");
  const { guardPool } = require("../../src/shared/db/db-outage");
  const connect = jest.fn(async () => {
    freeze(30);
    throw new Error("timeout exceeded when trying to connect");
  });
  const pool = guardPool(Object.assign(new EventEmitter(), { options: { host: "db", port: 1 }, connect }), { onDrop: () => {} });
  await expect(pool.connect()).rejects.toThrow("timeout exceeded when trying to connect");
  expect(connect).toHaveBeenCalledTimes(1);
});

test("the callback style a pool's own query uses gets the second try too", async () => {
  const { Pool } = require("pg");
  const { guardPool } = require("../../src/shared/db/db-outage");
  const pool = guardPool(new Pool({ host: "127.0.0.1", port: pg.port, user: "x", password: "x", database: "x", connectionTimeoutMillis: LIMIT_MS }), { onDrop: () => {} });
  const answer = pool.query("SELECT 1");
  await new Promise(setImmediate);
  freeze(LIMIT_MS * 2);
  await expect(answer).resolves.toBeTruthy();
  await pool.end();
});
