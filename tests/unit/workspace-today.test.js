"use strict";
/**
 * Today's server side: what the Awaiting Me rows are called, and which day the
 * timeline is about.
 *
 * 1. An approval row names what is waiting. `/workspace/approvals` returned the
 *    bare approval_task row, so Today printed "Invoice 3fa85f64": a type and the
 *    first eight characters of a UUID. It now carries the queue's decoration
 *    (workflow, leave summary) and the record's own number.
 *
 * 2. Today sends the day it shows. A bare `YYYY-MM-DD` window is read on the
 *    tenant's clock, and open work due before it is still carried in.
 */

const workspaceService = require("../../src/modules/dashboard/workspace/workspace.service");
const tasksService = require("../../src/modules/dashboard/workspace/tasks.service");

const ME = "11111111-1111-1111-1111-111111111111";

function approvalsClient(rows, numbers = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (/FROM approval_task at/i.test(sql)) return { rows, rowCount: rows.length };
      // A record that may still be a draft is read with its joins, as `t`.
      const m = sql.match(/FROM (\w+) (?:t\b[\s\S]*)?WHERE/);
      if (m) {
        const ids = params[0] || [];
        const out = ids.filter((id) => numbers[`${m[1]}:${id}`]).map((id) => ({ id, label: numbers[`${m[1]}:${id}`] }));
        return { rows: out, rowCount: out.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };
}

const INVOICE = "3fa85f64-5717-4562-b3fc-2c963f66afa6";

describe("Awaiting Me names what is waiting", () => {
  it("says which request is the reader's own, and that only the CEO may answer theirs", async () => {
    const rows = [{ approval_task_id: "a1", entity_ref: `invoice:${INVOICE}`, raised_by: ME }, { approval_task_id: "a2", entity_ref: "x:1", raised_by: "somebody" }];
    const asked = (isCeo) => workspaceService.approvals(approvalsClient(rows), null, { userId: ME, roleIds: [], moduleKeys: [], isCeo });
    expect((await asked(false)).map((r) => [r.raised_by_me, r.can_override])).toEqual([[true, false], [false, false]]);
    expect((await asked(true)).map((r) => [r.raised_by_me, r.can_override])).toEqual([[true, true], [false, false]]);
  });

  it("reads the queue's decoration and the record's own number", async () => {
    const client = approvalsClient(
      [{ approval_task_id: "a1", entity_ref: `invoice:${INVOICE}`, module_key: "MOD-51", status: "PENDING", workflow_name: "Invoice approval" }],
      { [`invoice:${INVOICE}`]: "FAC-2026-0012" },
    );
    const out = await workspaceService.approvals(client, null, { userId: ME, roleIds: [], moduleKeys: ["MOD-51"], isCeo: false });

    expect(out[0].entity_label).toBe("FAC-2026-0012");
    expect(out[0].workflow_name).toBe("Invoice approval");
    // The same joins as the queue: workflow and leave request.
    const read = client.calls.find((c) => /FROM approval_task at/.test(c.sql));
    expect(read.sql).toMatch(/LEFT JOIN workflow/);
    expect(read.sql).toMatch(/LEFT JOIN leave_request/);
    // The number is read by a bound id, never interpolated.
    const lookup = client.calls.find((c) => /FROM invoice t\b/.test(c.sql));
    expect(lookup.params[0]).toEqual([INVOICE]);
    expect(lookup.sql).not.toContain(INVOICE);
  });

  it("does not resolve a number for a module-less row, which is open to anyone", async () => {
    const client = approvalsClient(
      [{ approval_task_id: "a2", entity_ref: `invoice:${INVOICE}`, module_key: null, status: "PENDING" }],
      { [`invoice:${INVOICE}`]: "FAC-2026-0012" },
    );
    const out = await workspaceService.approvals(client, null, { userId: ME, roleIds: [], moduleKeys: [], isCeo: false });
    expect(out[0].entity_label).toBeNull();
    expect(client.calls.some((c) => /FROM invoice t\b/.test(c.sql))).toBe(false);
  });

  it("keeps the panel answering when a number cannot be read", async () => {
    const client = {
      query: async (sql) => {
        if (/FROM approval_task at/i.test(sql)) {
          return { rows: [{ approval_task_id: "a3", entity_ref: "quotation:q-1", module_key: "MOD-27" }] };
        }
        throw new Error("relation does not exist");
      },
    };
    const out = await workspaceService.approvals(client, null, { userId: ME, roleIds: [], moduleKeys: ["MOD-27"], isCeo: true });
    expect(out).toHaveLength(1);
    expect(out[0].entity_label).toBeNull();
  });
});

describe("Today's window is the tenant's day", () => {
  function dayClient(zone) {
    const calls = [];
    return {
      calls,
      query: async (sql, params = []) => {
        calls.push({ sql, params });
        if (/ FROM setting /i.test(sql)) return { rows: [{ value: zone }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
    };
  }

  it("reads a bare from/to as tenant midnight, and carries open work due before it", async () => {
    const client = dayClient("Africa/Douala");
    const ctx = { user: { user_id: ME }, permission_scope: "all", scope_ids: null };
    const out = await tasksService.dayTimeline(client, ctx, { from: "2026-12-01", to: "2026-12-02" });
    expect(out.timezone).toBe("Africa/Douala");

    const taskReads = client.calls.filter((c) => /t\.due_at/.test(c.sql) && /FROM task/i.test(c.sql));
    // Douala is UTC+1: 01/12 00:00 there is 30/11 23:00 UTC.
    const current = taskReads.find((c) => /t\.due_at >= \$1 AND t\.due_at < \$2/.test(c.sql));
    expect(current.params.slice(0, 2)).toEqual(["2026-11-30T23:00:00.000Z", "2026-12-01T23:00:00.000Z"]);
    // The overdue segment is everything still open and due before the day.
    const overdue = taskReads.find((c) => /t\.due_at < \$1/.test(c.sql) && !/t\.due_at >= \$1/.test(c.sql));
    expect(overdue.params[0]).toBe("2026-11-30T23:00:00.000Z");
  });
});
