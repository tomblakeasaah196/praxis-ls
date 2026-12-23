/**
 * The approval steps a printed sheet draws its boxes from (launch review
 * CST-08): the chain as set before a record is sent, the chain as walked after.
 */
"use strict";

const { recordSteps, lastRound } = require("../../src/services/workflow/record-steps");

const step = (seq, kind, role, min = null, max = null) => ({ step_seq: seq, step_kind: kind, role, min_amount_xaf: min, max_amount_xaf: max });
const task = (seq, status, name = null, kind = "APPROVE") => ({ step_seq: seq, step_kind: kind, status, name, title: name && `${name}'s title`, role: `Role ${seq}`, acted_at: name ? "2026-12-23T09:00:00Z" : null });

function client({ chain = true, steps = [], tasks = [] } = {}) {
  return {
    query: jest.fn(async (sql) => {
      if (/current_schema/.test(sql)) return { rows: [{ s: "live" }] };
      if (/FROM workflow w/.test(sql)) return { rows: chain ? [{ workflow_id: "wf" }] : [] };
      if (/FROM workflow_step/.test(sql)) return { rows: steps };
      if (/FROM approval_task/.test(sql)) return { rows: tasks };
      throw new Error(`unexpected query: ${sql.slice(0, 60)}`);
    }),
  };
}
const ask = (c, extra) => recordSteps(c, { entityRef: "costing:1", eventTypeKey: "costing.submitted", amountXaf: 1000000, ...extra });

describe("recordSteps", () => {
  const steps = [step(1, "VALIDATE", "Finance"), step(2, "APPROVE", "Operations"), step(3, "APPROVE", "General Manager", 5000000)];

  test("before it is sent: the chain as set, for this amount only", async () => {
    const out = await ask(client({ steps }));
    expect(out.map((s) => [s.kind, s.role, s.name])).toEqual([["VALIDATE", "Finance", null], ["APPROVE", "Operations", null]]);
    expect(await ask(client({ steps }), { amountXaf: 9000000 })).toHaveLength(3);
  });

  test("waiting: who has already said yes, then the steps still ahead", async () => {
    const out = await ask(client({ steps, tasks: [task(1, "VALIDATED", "Clarisse", "VALIDATE"), task(2, "PENDING")] }), { sent: true, amountXaf: 9000000 });
    expect(out.map((s) => [s.seq, s.name])).toEqual([[1, "Clarisse"], [2, null], [3, null]]);
  });

  test("decided: the steps it really went through, whatever the chain says now", async () => {
    const out = await ask(client({ steps, tasks: [task(1, "APPROVED", "Diane")] }), { decided: true });
    expect(out).toEqual([expect.objectContaining({ kind: "APPROVE", name: "Diane", title: "Diane's title", at: "2026-12-23T09:00:00Z" })]);
  });

  test("no chain set is no step", async () => {
    expect(await ask(client({ chain: false }))).toEqual([]);
  });
});

describe("lastRound", () => {
  test("a record approved, reopened and approved again shows the second round", () => {
    expect(lastRound([task(1, "APPROVED", "A"), task(2, "APPROVED", "B"), task(1, "APPROVED", "C")]).map((t) => t.name)).toEqual(["C"]);
  });

  test("a rejection closes the round it was given in", () => {
    expect(lastRound([task(1, "APPROVED", "A"), task(2, "REJECTED", "B"), task(1, "APPROVED", "C"), task(2, "PENDING")]).map((t) => t.name)).toEqual(["C", null]);
  });
});
