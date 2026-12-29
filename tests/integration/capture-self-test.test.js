"use strict";
/**
 * The test of fault capture against the REAL platform database: it takes the
 * real write, and leaves nothing behind that a list, a count, an alert, an
 * escalation or a brief could read. Needs the platform database (DB_*), as the
 * CI migrations job has it; self-skips otherwise.
 */
const hasDb = !!process.env.DATABASE_URL && !!process.env.DB_NAME;
const d = hasDb ? describe : describe.skip;

d("fault capture tests itself (real Postgres)", () => {
  const instance = `api:test-${Math.random().toString(36).slice(2, 8)}:1`;
  const NAME = `capture-test:${instance}`;
  const TABLES = ["error_event", "error_hour", "error_route", "error_resolution"];
  let db;
  let store;
  let selfTest;

  const count = async () => {
    const { rows } = await db.query(`SELECT ${TABLES.map((t) => `(SELECT count(*)::int FROM platform.${t}) AS ${t}`).join(", ")}`);
    return rows[0];
  };
  const result = async () => (await db.query("SELECT ok, note, runs::int FROM platform.schedule_run WHERE name = $1", [NAME])).rows[0];

  beforeAll(() => {
    db = require("../../src/services/platform/db");
    store = require("../../src/shared/observability/error-store");
    selfTest = require("../../src/shared/observability/capture-self-test");
  });
  afterAll(async () => {
    store.__setConnect(null);
    store.__reset();
    await db.query("DELETE FROM platform.schedule_run WHERE name = $1", [NAME]);
    await db.query("DELETE FROM platform.process_beat WHERE instance = $1", [instance]);
    await db.close();
  });

  test("it passes on a working platform, and leaves nothing behind", async () => {
    const before = await count();
    await selfTest.run("api", instance);
    expect(await result()).toEqual({ ok: true, note: null, runs: 1 });
    expect(await count()).toEqual(before);
    const { rows } = await db.query("SELECT 1 FROM platform.error_event WHERE name = 'CaptureSelfTest'");
    expect(rows).toEqual([]);
  });

  test("it fails when the database will not take a fault, and Home reads it", async () => {
    store.__setConnect(async () => {
      const c = await db.getOpsPool().connect();
      return {
        query: (sql, params) => c.query(sql === "BEGIN" ? "BEGIN READ ONLY" : sql, params),
        release: (err) => c.release(err),
      };
    });
    await selfTest.run("api", instance, { againMs: 1 });
    expect(await result()).toEqual({ ok: false, note: expect.stringContaining("read-only transaction"), runs: 2 });

    await db.query("INSERT INTO platform.process_beat (instance, role, host, pid, started_at) VALUES ($1, 'api', 'test', 1, now())", [instance]);
    const { captureHealth } = require("../../src/services/platform/health.service");
    const said = await captureHealth();
    expect(said.stale).toBe(true);
    expect(said.problems).toContainEqual(expect.objectContaining({ role: "api", reason: "test_failed" }));
  });
});
