"use strict";
/**
 * Eight faults for one database restart of a few seconds (24/12/2026, 01:47).
 *
 *   c96af756  the api crashed and was restarted (came back)
 *   f90abf42  nginx answered 502/503/504 because the app did not (came back)
 *   6189a3c4  the browser's GET /tenant/maintenance answered 500
 *   de28074a  ECONNREFUSED in resolveByHost
 *   56cea97c, 79810c62  "terminating connection" from the pools
 *   415df3a5, af4a0693  uncaughtException in the worker
 *
 * WHY THE FIRST TWO CAME BACK. Each had been fixed for another cause under the
 * same title (memory, #929; long reply headers, #963). Nothing in the suite had
 * ever restarted a database under the real driver, so nothing could say that
 * doing so ended the process. This file does.
 *
 * Only modules the app already had are used here, so the file can be run
 * against the code from before the fix, where it fails.
 */

const express = require("express");
const request = require("supertest");
const { FakePostgres } = require("../helpers/fake-postgres");

const TENANT = {
  slug: "acme", tenant_id: "11111111-1111-1111-1111-111111111111", status: "LIVE", is_live: "t", surface: "erp",
  db_host: "127.0.0.1", db_name: "tenant_acme", app_role: "app", live_schema: "live", sandbox_schema: "sandbox", pool_max: "3",
};
const HOST = "acme.example.test";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Ask again until it is answered: the app takes up to 2 s to notice that the database is back. */
async function until(ask, giveUpAt = Date.now() + 10_000) {
  for (;;) {
    try {
      return await ask();
    } catch (err) {
      if (Date.now() > giveUpAt) throw err;
      await wait(100);
    }
  }
}

let pg;
let filed;
let registry;
let platformDb;

/** Fresh modules, pointed at this test's database. */
function load() {
  jest.resetModules();
  Object.assign(process.env, { DB_HOST: "127.0.0.1", DB_PORT: String(pg.port), TENANT_DB_POOLER_HOST: "" });
  filed = [];
  jest.doMock("../../src/shared/observability/error-store", () => ({ persist: (p) => filed.push(p) }));
  jest.doMock("../../src/services/tenant/db-credential.service", () => ({
    resolveCredential: async () => ({ source: "tenant", user: "app", password: "x" }),
  }));
  registry = require("../../src/services/tenant/registry.service");
  platformDb = require("../../src/services/platform/db");
}

const meta = () => ({ ...TENANT, db_port: pg.port, pool_max: 3 });

beforeEach(async () => {
  pg = new FakePostgres((sql) => (/platform\.subdomain/.test(sql) ? [{ ...TENANT, db_port: pg.port }] : []));
  await pg.start();
  load();
});

afterEach(async () => {
  await registry.closeAll().catch(() => {});
  await platformDb.close().catch(() => {});
  await pg.close();
});

/** The api as a tenant's browser meets it: resolver, context, a read and a save, the error handler. */
function app() {
  const { hostTenantResolver } = require("../../src/middleware/host-tenent-resolver");
  const { tenantContext } = require("../../src/middleware/tenant-context");
  const { errorHandler } = require("../../src/middleware/error-handler");
  const a = express();
  a.use(hostTenantResolver, tenantContext);
  a.get("/api/tenant/maintenance", (req, res, next) => req.tenantDb((c) => c.query("SELECT 1")).then(() => res.json({ data: null }), next));
  a.post("/api/tenant/things", (req, res, next) =>
    req.tenantDb((c) => c.query("INSERT INTO thing DEFAULT VALUES")).then(() => res.json({ data: "saved" }), next));
  a.post("/api/tenant/slow-things", (req, res, next) =>
    req.tenantDb(async (c) => {
      await c.query("INSERT INTO thing DEFAULT VALUES");
      await c.query("SELECT pg_sleep(30)");
    }).then(() => res.json({ data: "saved" }), next));
  a.use(errorHandler);
  return a;
}
const get = (a, path) => request(a).get(path).set("Host", HOST);
const post = (a, path) => request(a).post(path).set("Host", HOST).send({});

describe("the process stays up when its database is restarted", () => {
  test("with the registry's own connection idle (c96af756, 415df3a5)", async () => {
    await registry.resolveByHost(HOST);
    await pg.stop();
    await wait(50);
    await pg.start();
    expect(await until(() => registry.resolveBySlug("acme"))).toBeNull(); // answered, by a new connection
  });

  test("with a connection held by a request that is doing something else (56cea97c)", async () => {
    const client = await registry.acquire(meta(), "live");
    await pg.stop();
    await wait(50);
    client.release();
    await pg.start();
    // The dead connection is not handed to the next request.
    const next = await until(() => registry.acquire(meta(), "live"));
    expect(next).not.toBe(client);
    await expect(next.query("SELECT 1")).resolves.toBeTruthy();
    next.release();
  });

  test("with a query running, which is told, and then the line going dead (af4a0693)", async () => {
    const client = await registry.acquire(meta(), "live");
    const running = client.query("SELECT pg_sleep(30)").catch((e) => e);
    await wait(20);
    await pg.stop();
    expect((await running).code).toBe("57P01");
    await wait(50);
    client.release();
  });

  test("and with a platform connection held in either pool", async () => {
    const clients = await Promise.all([platformDb.getPool().connect(), platformDb.getOpsPool().connect()]);
    await pg.stop();
    await wait(50);
    clients.forEach((c) => c.release());
  });
});

describe("one restart files no fault", () => {
  test("not from idle connections (56cea97c, 79810c62)", async () => {
    await registry.resolveByHost(HOST);
    (await registry.acquire(meta(), "live")).release();
    await platformDb.query("SELECT 1");
    await pg.stop();
    await wait(100);
    expect(filed.map((f) => f.message)).toEqual([]);
  });

  test("not from a lookup that finds nobody listening (de28074a)", async () => {
    await pg.stop();
    const err = await registry.resolveByHost(HOST).catch((e) => e);
    expect(err.code).toBe("ECONNREFUSED");
    await require("../../src/shared/observability/capture").capture(err, { route: "GET /api/tenant/maintenance" });
    expect(filed).toEqual([]);
  });

  test("not from a job that failed because of it, or the worker's own guards (415df3a5, af4a0693)", async () => {
    const client = await registry.acquire(meta(), "live");
    const running = client.query("SELECT pg_sleep(30)").catch((e) => e);
    await wait(20);
    await pg.stop();
    const { report } = require("../../src/shared/observability/error-reporter");
    await report(await running, { origin: "worker", severity: "error", route: "job/orchestration" });
    await report(new Error("Connection terminated unexpectedly"), { origin: "worker", severity: "fatal", route: "uncaughtException" });
    client.release();
    expect(filed.map((f) => f.message)).toEqual([]);
  });

  test("while a mail server that refuses us is still recorded", async () => {
    await pg.stop();
    await registry.resolveByHost(HOST).catch(() => {});
    const smtp = Object.assign(new Error("connect ECONNREFUSED 10.0.0.9:587"), { code: "ECONNREFUSED" });
    await require("../../src/shared/observability/capture").capture(smtp, { route: "job/mail" });
    expect(filed).toHaveLength(1);
  });

  test("and one connection lost while the database goes on answering is recorded, as before", async () => {
    (await registry.acquire(meta(), "live")).release();
    pg.dropLines();
    await until(() => expect(filed.map((f) => [f.severity, f.route, f.tenant])).toEqual([["notice", "db/tenant-pool", "acme"]]));
  });
});

describe("what the person's browser is told", () => {
  test("a read answers 504, which every app shows as the connection screen (6189a3c4)", async () => {
    const a = app();
    expect((await get(a, "/api/tenant/maintenance")).status).toBe(200);
    await pg.stop();
    const res = await get(a, "/api/tenant/maintenance");
    expect(res.status).toBe(504);
    expect(res.body.error.code).toBe("DATABASE_UNAVAILABLE");
    expect(filed).toEqual([]);
  });

  /**
   * f90abf42. A 503 from the app makes nginx take that server out, try the
   * standby, which has the same database, and then answer 502 to everybody.
   */
  test("never 503, for a page asked before the organisation is known either (f90abf42, de28074a)", async () => {
    await pg.stop();
    const res = await get(app(), "/api/tenant/maintenance");
    expect(res.status).toBe(504);
    expect(res.headers["retry-after"]).toBe("2");
  });

  test("a save that never reached the database answers 504, so it is sent again", async () => {
    const a = app();
    await get(a, "/api/tenant/maintenance");
    await pg.stop();
    expect((await post(a, "/api/tenant/things")).status).toBe(504);
  });

  test("a save cut off half way answers 500 and says to look first, so it is never repeated by itself", async () => {
    const a = app();
    const answer = post(a, "/api/tenant/slow-things").then((r) => r);
    while (!pg.seen.some((s) => /pg_sleep/.test(s))) await wait(5);
    await pg.stop();
    const res = await answer;
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("DATABASE_UNAVAILABLE");
    expect(res.body.error.message).toMatch(/Check whether your change was saved/);
  });

  test("and it all works again once the database is back, with nobody doing anything", async () => {
    const a = app();
    await get(a, "/api/tenant/maintenance");
    await pg.stop();
    expect((await get(a, "/api/tenant/maintenance")).status).toBe(504);
    await pg.start();
    await until(async () => expect((await get(a, "/api/tenant/maintenance")).status).toBe(200));
  });
});
