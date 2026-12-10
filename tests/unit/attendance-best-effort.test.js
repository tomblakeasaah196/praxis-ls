"use strict";

/**
 * `bestEffort` with a client that keeps Postgres's own transaction rules.
 *
 * The fault (10 Dec 2026, live): `bestEffort` issued `SAVEPOINT` on a plain
 * connection, which Postgres refuses (25P01), so the clock's reminder read
 * failed on every `GET /attendance/me` and the in-app window never drew. The
 * suites around it used fake clients that answered ANY SQL with `{ rows: [] }`,
 * which is exactly why nothing caught it. The fake below says no where Postgres
 * says no. tests/integration/attendance-best-effort.test.js repeats the same
 * cases against a real server in CI.
 */

const { bestEffort } = require("../../src/modules/hr/attendance/attendance.best-effort");

/** A connection that refuses what Postgres refuses. */
function pgLikeClient() {
  const state = { inTx: false, aborted: false, savepoints: [] };
  const fail = (code, message) => Object.assign(new Error(message), { code });
  const client = {
    state,
    async query(sql) {
      const q = String(sql).trim();
      if (/^BEGIN/i.test(q)) { state.inTx = true; return { rows: [] }; }
      if (/^(COMMIT|ROLLBACK)$/i.test(q)) { state.inTx = false; state.aborted = false; state.savepoints = []; return { rows: [] }; }
      const sp = q.match(/^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT)\s+(\w+)/i);
      if (sp) {
        if (!state.inTx) throw fail("25P01", `${sp[1]} can only be used in transaction blocks`);
        const [, verb, name] = sp;
        if (/^ROLLBACK TO/i.test(verb)) { state.aborted = false; return { rows: [] }; }
        if (state.aborted) throw fail("25P02", "current transaction is aborted");
        if (/^SAVEPOINT/i.test(verb)) state.savepoints.push(name);
        else state.savepoints = state.savepoints.filter((s) => s !== name);
        return { rows: [] };
      }
      if (state.aborted) throw fail("25P02", "current transaction is aborted");
      if (/no_such_table/.test(q)) {
        if (state.inTx) state.aborted = true;
        throw fail("42P01", 'relation "no_such_table" does not exist');
      }
      return { rows: [{ ok: 1 }] };
    },
  };
  return client;
}

describe("bestEffort outside a transaction (the clock's read, GET /attendance/me)", () => {
  it("runs the step and returns what it returns, instead of failing on SAVEPOINT", async () => {
    const c = pgLikeClient();
    await expect(bestEffort(c, "read", async () => "the reminder")).resolves.toBe("the reminder");
  });

  it("hands a failing step's own error back, not a savepoint error", async () => {
    const c = pgLikeClient();
    await expect(bestEffort(c, "read", () => c.query("SELECT * FROM no_such_table"))).rejects.toMatchObject({ code: "42P01" });
  });
});

describe("bestEffort inside a transaction (the clock-in refreshing the day)", () => {
  it("rolls back only the failed step, so the transaction goes on", async () => {
    const c = pgLikeClient();
    await c.query("BEGIN");
    await expect(bestEffort(c, "step", () => c.query("SELECT * FROM no_such_table"))).rejects.toMatchObject({ code: "42P01" });
    expect(c.state.aborted).toBe(false);
    await expect(c.query("SELECT 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("releases the savepoint after a step that worked", async () => {
    const c = pgLikeClient();
    await c.query("BEGIN");
    await expect(bestEffort(c, "step", async () => 7)).resolves.toBe(7);
    expect(c.state.savepoints).toEqual([]);
  });

  it("does not hide a refusal that is not 'no transaction'", async () => {
    const c = pgLikeClient();
    await c.query("BEGIN");
    await expect(c.query("SELECT * FROM no_such_table")).rejects.toMatchObject({ code: "42P01" });
    const step = jest.fn();
    await expect(bestEffort(c, "step", step)).rejects.toMatchObject({ code: "25P02" });
    expect(step).not.toHaveBeenCalled();
  });
});
