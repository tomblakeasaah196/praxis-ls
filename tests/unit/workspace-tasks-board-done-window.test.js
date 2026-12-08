/**
 * tasks.repo.boardTasks: the Done column is a 14-day window (audit item 19).
 *
 * Before the fix every task ever finished stayed on the board. A year in,
 * Done held most of the 200 cards the board can carry, open work was pushed
 * past the cap, and the cap notice counted the finished cards as if they
 * were work still to do. The List view (the paged twin) keeps every finished
 * task; the board keeps what was finished recently.
 *
 * There is no Postgres here, so the statement is captured as text, the same
 * way `workspace-tasks-sql.test.js` does it, and the properties that matter
 * are asserted on it:
 *
 *   1. a DONE task is kept only when it was completed in the last 14 days,
 *      and the window narrows DONE alone (an open task of any age stays);
 *   2. DONE sorts after every open column, so when the cap bites it bites
 *      finished cards first and open work is never the part cut off;
 *   3. the answer says how wide the window is (`done_window_days`), which is
 *      what the Done column's ⓘ reads, and the cap figures come from the
 *      same windowed query rather than a second count that could disagree;
 *   4. the placeholders still agree with the parameters on every filter
 *      combination, because the window is the one clause with no `$n`.
 */
"use strict";

const repo = require("../../src/modules/dashboard/workspace/tasks.repo");

function mockClient(rows = []) {
  const calls = [];
  return {
    calls,
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows, rowCount: rows.length };
    },
  };
}

function expectBound({ sql, params }) {
  const used = [...new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  expect(used).toEqual(params.map((_, i) => i + 1));
}

/** Collapse whitespace so a reflowed statement still matches. */
const flat = (sql) => sql.replace(/\s+/g, " ");

const VIS = { audience: "all", userId: "u1" };

describe("boardTasks: the Done window", () => {
  it("keeps a DONE task only when it was completed in the last 14 days", async () => {
    const c = mockClient();
    await repo.boardTasks(c, VIS);
    const sql = flat(c.calls[0].sql);
    // The window is on COMPLETION, not on creation or last edit: a task
    // written a year ago and finished yesterday belongs on the board.
    expect(sql).toMatch(/\(t\.status <> 'DONE' OR t\.completed_at >= now\(\) - interval '14 days'\)/);
  });

  it("narrows DONE alone: no other clause ages an open task off the board", async () => {
    const c = mockClient();
    await repo.boardTasks(c, VIS);
    const sql = flat(c.calls[0].sql);
    // Exactly one time window in the WHERE, and it is the guarded one above.
    expect(sql.match(/now\(\) - interval/g)).toHaveLength(1);
    expect(sql).not.toMatch(/t\.(created_at|updated_at|due_at) >= now\(\)/);
  });

  it("sorts DONE after every open card, so the cap cuts finished work first", async () => {
    const c = mockClient();
    await repo.boardTasks(c, VIS);
    const sql = flat(c.calls[0].sql);
    expect(sql).toMatch(/ORDER BY \(t\.status = 'DONE'\),/);
  });

  it("says how wide the window is, and takes the cap figures from the same query", async () => {
    const c = mockClient([
      { status: "TO_DO", task_id: "t1", _total: "230" },
      { status: "DONE", task_id: "t2", _total: "230" },
    ]);
    const out = await repo.boardTasks(c, VIS);
    expect(c.calls).toHaveLength(1);
    expect(out.done_window_days).toBe(14);
    // 230 rows matched the windowed predicate, 2 came back: the notice says
    // "2 of 230", and an old Done task outside the window is in neither.
    expect(out).toMatchObject({ total: 230, shown: 2, truncated: true });
    expect(flat(c.calls[0].sql)).toMatch(/COUNT\(\*\) OVER\(\) AS _total/);
    // The bookkeeping column never reaches a card.
    expect(out.board.DONE[0]).not.toHaveProperty("_total");
  });

  it("keeps its placeholders bound with every filter at once", async () => {
    const c = mockClient();
    await repo.boardTasks(c, {
      audience: "mine",
      userId: "u1",
      personalOnly: true,
      assignedTo: "u2",
      dossierId: "d1",
      q: "SL3213",
      limit: 50,
    });
    expectBound(c.calls[0]);
    expect(flat(c.calls[0].sql)).toMatch(/interval '14 days'/);
  });
});
