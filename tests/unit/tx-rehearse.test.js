"use strict";

/**
 * `rehearse`: do something for its answer and keep nothing of it (QUO-06). Its
 * promise is about what is NOT left behind, so that is what is counted here:
 * the statements that take the work back, in every way the work can end, and
 * the messages that must not go out for something that never happened.
 */
const { afterCommit, atomically, rehearse, inTransaction, DEPTH } = require("../../src/shared/db/tx");

/** A connection that knows only whether a transaction is open. */
function connection({ foreign = false } = {}) {
  const said = [];
  let open = foreign;
  return {
    said,
    async query(sql) {
      if (/^SAVEPOINT/.test(sql) && !open) throw new Error("SAVEPOINT can only be used in transaction blocks");
      if (sql === "BEGIN") open = true;
      if (sql === "COMMIT" || sql === "ROLLBACK") open = false;
      if (!/praxis_tx_probe/.test(sql)) said.push(sql);
      return { rows: [] };
    },
  };
}
const BACK = "ROLLBACK TO SAVEPOINT praxis_rehearsal";

describe("rehearse", () => {
  test("gives the answer, and takes back what was written for it", async () => {
    const c = connection();
    await expect(rehearse(c, async () => { await c.query("UPDATE x"); return 42; })).resolves.toBe(42);
    expect(c.said).toEqual(["BEGIN", "SAVEPOINT praxis_rehearsal", "UPDATE x", BACK, "COMMIT"]);
    expect(inTransaction(c)).toBe(false);
  });

  test("what waits for a commit is dropped: nobody is told of a save that did not happen", async () => {
    const c = connection();
    const told = jest.fn();
    await rehearse(c, () => afterCommit(c, told));
    expect(told).not.toHaveBeenCalled();
  });

  test("inside a transaction already open, only its own part is taken back", async () => {
    const c = connection();
    const kept = jest.fn();
    const dropped = jest.fn();
    await atomically(c, async () => {
      await c.query("INSERT kept");
      await afterCommit(c, kept);
      await rehearse(c, () => afterCommit(c, dropped));
    });
    expect(c.said).toEqual(["BEGIN", "INSERT kept", "SAVEPOINT praxis_rehearsal", BACK, "COMMIT"]);
    expect(kept).toHaveBeenCalledTimes(1);
    expect(dropped).not.toHaveBeenCalled();
  });

  test("and inside one opened without this helper", async () => {
    const c = connection({ foreign: true });
    await rehearse(c, () => c.query("UPDATE x"));
    expect(c.said).toEqual(["SAVEPOINT praxis_rehearsal", "UPDATE x", BACK]);
  });

  test("a refusal is passed on, and leaves nothing either", async () => {
    const c = connection();
    const refused = new Error("not at cost");
    await expect(rehearse(c, async () => { await c.query("UPDATE x"); throw refused; })).rejects.toBe(refused);
    expect(c.said).toEqual(["BEGIN", "SAVEPOINT praxis_rehearsal", "UPDATE x", BACK, "ROLLBACK"]);
    expect(c[DEPTH]).toBe(0);
  });
});
