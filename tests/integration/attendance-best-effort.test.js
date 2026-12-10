"use strict";

/**
 * `bestEffort` against a REAL Postgres, outside and inside a transaction.
 *
 * The fault it pins (10 Dec 2026, live): the clock's own read,
 * `GET /attendance/me`, runs on a plain connection, and `bestEffort` issued
 * `SAVEPOINT` unconditionally. Postgres refuses that outside a transaction
 * ("SAVEPOINT can only be used in transaction blocks"), so the reminder read
 * failed on every call and the in-app clock window never drew. Every unit test
 * passed, because their fake clients answered any SQL with `{ rows: [] }`.
 * Only a real server says no, so this runs against one.
 *
 * Runs only with DATABASE_URL; self-skips otherwise.
 */

const { bestEffort } = require("../../src/modules/hr/attendance/attendance.best-effort");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("bestEffort on a real connection", () => {
  let pool;
  let c;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });

  describe("outside a transaction (the clock's read)", () => {
    it("runs the step and returns what it returns", async () => {
      const out = await bestEffort(c, "t_read", async () => (await c.query("SELECT 41 + 1 AS n")).rows[0].n);
      expect(out).toBe(42);
    });

    it("hands a failing step's error back, and the connection still works after it", async () => {
      await expect(bestEffort(c, "t_fail", () => c.query("SELECT * FROM no_such_table_here"))).rejects.toMatchObject({ code: "42P01" });
      const { rows } = await c.query("SELECT 1 AS ok");
      expect(rows[0].ok).toBe(1);
    });
  });

  describe("inside a transaction (the clock-in refreshing the day)", () => {
    it("rolls back only the failed step, so the transaction goes on and commits", async () => {
      await c.query("BEGIN");
      try {
        await c.query("CREATE TEMP TABLE best_effort_probe (n int) ON COMMIT DROP");
        await c.query("INSERT INTO best_effort_probe VALUES (1)");
        await expect(
          bestEffort(c, "t_step", async () => {
            await c.query("INSERT INTO best_effort_probe VALUES (2)");
            await c.query("SELECT * FROM no_such_table_here");
          }),
        ).rejects.toMatchObject({ code: "42P01" });
        // Without the savepoint this would be "current transaction is aborted".
        const { rows } = await c.query("SELECT n FROM best_effort_probe ORDER BY n");
        expect(rows.map((r) => r.n)).toEqual([1]);
        await c.query("COMMIT");
      } catch (err) {
        await c.query("ROLLBACK").catch(() => {});
        throw err;
      }
    });

    it("keeps a successful step's work", async () => {
      await c.query("BEGIN");
      try {
        await c.query("CREATE TEMP TABLE best_effort_keep (n int) ON COMMIT DROP");
        await bestEffort(c, "t_ok", () => c.query("INSERT INTO best_effort_keep VALUES (7)"));
        const { rows } = await c.query("SELECT n FROM best_effort_keep");
        expect(rows.map((r) => r.n)).toEqual([7]);
        await c.query("COMMIT");
      } catch (err) {
        await c.query("ROLLBACK").catch(() => {});
        throw err;
      }
    });
  });
});
