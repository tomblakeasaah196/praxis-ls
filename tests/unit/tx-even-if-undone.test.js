"use strict";

/**
 * `evenIfUndone`: what must stand when the transaction beside it is taken back.
 * A wrong signing code refuses the approval it came with, and that refusal took
 * its own count back too. Counted here: once when it was taken back, never
 * twice when it was kept.
 */
const { atomically, evenIfUndone, runUndone, dropAfterCommit } = require("../../src/shared/db/tx");

/** A connection that knows whether a transaction is open, its number, and how each one ended. */
function connection() {
  let open = null;
  let last = 100;
  const ended = new Map();
  return {
    async query(sql, params) {
      if (/^SAVEPOINT/.test(sql) && !open) throw new Error("SAVEPOINT can only be used in transaction blocks");
      if (sql === "BEGIN") open = String((last += 1));
      if (sql === "COMMIT" || sql === "ROLLBACK") {
        ended.set(open, sql === "COMMIT" ? "committed" : "aborted");
        open = null;
      }
      if (/txid_current/.test(sql)) return { rows: [{ id: open }] };
      if (/txid_status/.test(sql)) return { rows: [{ became: ended.get(params[0]) || null }] };
      return { rows: [] };
    },
  };
}
const refused = new Error("That code is not correct.");

describe("evenIfUndone", () => {
  test("with no transaction open, it is done once and its answer is given", async () => {
    const c = connection();
    const count = jest.fn(async () => 4);
    await expect(evenIfUndone(c, count)).resolves.toBe(4);
    await runUndone(c);
    expect(count).toHaveBeenCalledTimes(1);
  });

  test("is done again once the transaction it was in is taken back, and only once", async () => {
    const c = connection();
    const count = jest.fn(async () => 4);
    await expect(atomically(c, () => atomically(c, async () => { await evenIfUndone(c, count); throw refused; }))).rejects.toBe(refused);
    expect(count).toHaveBeenCalledTimes(2);
    await runUndone(c);
    expect(count).toHaveBeenCalledTimes(2);
  });

  test("is not done again when the transaction was kept", async () => {
    const c = connection();
    const count = jest.fn(async () => 4);
    await atomically(c, () => evenIfUndone(c, count));
    await runUndone(c);
    expect(count).toHaveBeenCalledTimes(1);
  });

  test("waits while a transaction opened by hand is still open, then counts", async () => {
    const c = connection();
    const count = jest.fn(async () => 4);
    await c.query("BEGIN");
    await evenIfUndone(c, count);
    await runUndone(c);
    expect(count).toHaveBeenCalledTimes(1);
    await c.query("ROLLBACK");
    await runUndone(c);
    expect(count).toHaveBeenCalledTimes(2);
  });

  test("a count that fails never hides why the work was refused", async () => {
    const c = connection();
    const count = jest.fn().mockResolvedValueOnce(4).mockRejectedValueOnce(new Error("gone"));
    await expect(atomically(c, async () => { await evenIfUndone(c, count); throw refused; })).rejects.toBe(refused);
  });

  test("leaves nothing for the next person on the same connection", async () => {
    const c = connection();
    const count = jest.fn(async () => 4);
    await c.query("BEGIN");
    await evenIfUndone(c, count);
    dropAfterCommit(c);
    await c.query("ROLLBACK");
    await runUndone(c);
    expect(count).toHaveBeenCalledTimes(1);
  });
});
