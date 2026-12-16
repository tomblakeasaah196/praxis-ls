"use strict";
/**
 * Fault c49b6351 (14/12/2026): "A request held a database connection of
 * smartls for over 2 minute(s): GET /api/tenant/branding".
 *
 * The read is one small query, so two minutes is the query WAITING (behind a
 * lock, on a stalled database), with one of the company's ten connections held
 * the whole time. Owner's decision 16/12/2026: give up after 5 seconds. The
 * connection goes back at once, the screen keeps the look it saved last time
 * (lib/appearance-cache.ts), and the slow read is still recorded as a fault.
 */

jest.mock("../../src/shared/http/public-head", () => ({ invalidateHost: jest.fn() }));

const controller = require("../../src/modules/branding/branding.controller");
const { AppError } = require("../../src/utils/errors");

/**
 * A connection that behaves as Postgres does where it matters here: SAVEPOINT
 * is refused outside a transaction, `statement_timeout` is remembered for the
 * transaction that set it, and the settings read can be made to outlast it.
 */
function fakeDb({ readTakesMs = 1 } = {}) {
  const sql = [];
  let inTx = false;
  let timeoutMs = 0;
  const client = {
    sql,
    query: jest.fn(async (text, params = []) => {
      sql.push(text);
      if (/^BEGIN/.test(text)) { inTx = true; return { rows: [] }; }
      if (/^(COMMIT|ROLLBACK)/.test(text)) { inTx = false; timeoutMs = 0; return { rows: [] }; }
      if (/SAVEPOINT/.test(text) && !inTx) {
        throw Object.assign(new Error("SAVEPOINT can only be used in transaction blocks"), { code: "25P01" });
      }
      if (/set_config\('statement_timeout'/.test(text)) {
        timeoutMs = Number(params[0]);
        return { rows: [] };
      }
      if (/FROM live\.setting WHERE section = \$1/.test(text)) {
        if (timeoutMs > 0 && readTakesMs > timeoutMs) {
          throw Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
        }
        if (readTakesMs > 60_000) throw new Error("held for good: no time limit was set");
        return { rows: [{ key: "primary_color", value: "#0a7d55" }] };
      }
      return { rows: [] };
    }),
  };
  return client;
}

function call(client) {
  const req = { tenant: { slug: "acme" }, identityDb: (fn) => fn(client) };
  const out = { status: 200, body: null };
  const res = {
    json: (b) => { out.body = b; return res; },
    status: (s) => { out.status = s; return res; },
  };
  return new Promise((resolve) => {
    controller.get(req, res, (err) => resolve({ ...out, err }));
    setTimeout(() => resolve({ ...out, err: null }), 50);
  });
}

describe("GET /api/tenant/branding on a slow database", () => {
  it("reads inside a transaction that gives up after 5 seconds", async () => {
    const db = fakeDb();
    const { body, err } = await call(db);
    expect(err).toBeFalsy();
    expect(body.data.name).toBe("acme");
    const timeoutAt = db.sql.findIndex((s) => /set_config\('statement_timeout'/.test(s));
    const readAt = db.sql.findIndex((s) => /FROM live\.setting/.test(s));
    const beginAt = db.sql.findIndex((s) => /^BEGIN/.test(s));
    expect(beginAt).toBeGreaterThan(-1);
    expect(timeoutAt).toBeGreaterThan(beginAt);
    expect(timeoutAt).toBeLessThan(readAt);
    expect(Number(db.query.mock.calls[timeoutAt][1][0])).toBe(5000);
    expect(db.sql[db.sql.length - 1]).toMatch(/^COMMIT/);
  });

  it("answers a named error instead of holding the connection, and ends the transaction", async () => {
    // Waiting two minutes, as on 14/12/2026.
    const db = fakeDb({ readTakesMs: 120_000 });
    const { err } = await call(db);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe("BRANDING_READ_SLOW");
    // A server error, so the fault is recorded (error-handler reports >= 500),
    // and not a gateway status, which would put the app on its "can't reach
    // the server" screen for a read the person never sees fail.
    expect(err.status).toBe(500);
    expect(db.sql[db.sql.length - 1]).toMatch(/^ROLLBACK/);
  });
});
