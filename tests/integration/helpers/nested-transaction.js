"use strict";

/**
 * A client whose BEGIN, COMMIT and ROLLBACK are savepoints of the transaction
 * already open on it, so a suite can call services that open their own and
 * still roll everything back at the end.
 *
 * A failed statement aborts a transaction until it is rolled back to a
 * savepoint, and every service rolls back when it throws, so a refusal leaves
 * the suite's transaction usable.
 *
 * `alone`: as a request has it, with no transaction open yet. `atomically` asks
 * with a savepoint, and is told no, so its step opens one of its own and is
 * undone when it throws.
 */
function nested(c, { alone = false } = {}) {
  let depth = 0;
  const query = (sql, params) => {
    const s = typeof sql === "string" ? sql.trim().toUpperCase() : "";
    if (s === "BEGIN") { depth += 1; return c.query(`SAVEPOINT nest_${depth}`); }
    if (s === "COMMIT") { const n = depth; depth -= 1; return c.query(`RELEASE SAVEPOINT nest_${n}`); }
    if (s === "ROLLBACK") { const n = depth; depth -= 1; return c.query(`ROLLBACK TO SAVEPOINT nest_${n}`); }
    if (alone && depth === 0 && s === "SAVEPOINT PRAXIS_TX_PROBE") return Promise.reject(new Error("25P01"));
    return c.query(sql, params);
  };
  return new Proxy(c, {
    get(target, key) {
      if (key === "query") return query;
      const v = target[key];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

module.exports = { nested };
