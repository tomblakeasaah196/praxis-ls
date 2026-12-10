"use strict";
/**
 * Line manager steps (tracker WF-01, owner decisions of 10/12/2026).
 *
 *  - the step goes to the person the requester reports to, by name;
 *  - no manager, no account, or the manager raised it: the step is SKIPPED
 *    with its reason and the chain moves on;
 *  - a line manager step that is the last step goes to the CEO instead, so
 *    the request always reaches someone who can decide it;
 *  - a withdrawn request closes its open task (APR-05).
 */
jest.mock("../../src/services/workflow/notify-approvals", () => ({
  onTaskOpened: jest.fn(async () => {}),
  onOutcome: jest.fn(async () => {}),
}));
const notify = require("../../src/services/workflow/notify-approvals");
const { start, closeForEntity, lineManagerFor } = require("../../src/services/workflow/executor");

const WF = { workflow_id: "w1", module_key: "MOD-15" };
const LM = (seq) => ({ workflow_step_id: "lm" + seq, step_seq: seq, step_kind: "APPROVE", approver_kind: "LINE_MANAGER", role_id: null });
const ROLE = (seq, role) => ({ workflow_step_id: "r" + seq, step_seq: seq, step_kind: "APPROVE", approver_kind: "ROLE", role_id: role });

/**
 * A database with one requester (employee e-req, user u-req) whose manager is
 * employee e-mgr. `manager` decides what the lookup finds.
 */
function fakeDb({ steps, manager = { employee_id: "e-mgr", full_name: "Mia Manager" }, managerUser = "u-mgr", maker = "u-req" }) {
  const tasks = [];
  const client = {
    tasks,
    query: async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, " ").trim();
      if (s.startsWith("SELECT current_schema()")) return { rows: [{ s: "live" }] };
      if (s.startsWith("SELECT 1 FROM approval_task WHERE entity_ref")) return { rows: [] };
      if (/FROM workflow w JOIN event_type/.test(s)) return { rows: [WF] };
      if (/FROM workflow_step WHERE workflow_id/.test(s)) return { rows: steps };
      if (/FROM event_log/.test(s)) return { rows: maker ? [{ actor_user_id: maker }] : [] };
      if (/SELECT employee_id FROM leave_request/.test(s)) return { rows: [] };
      if (/SELECT employee_id FROM app_user WHERE user_id/.test(s)) return { rows: [{ employee_id: "e-req" }] };
      if (/JOIN employee m ON m.employee_id = e.reports_to/.test(s)) return { rows: manager ? [manager] : [] };
      if (/SELECT user_id FROM app_user WHERE employee_id/.test(s)) return { rows: managerUser ? [{ user_id: managerUser }] : [] };
      if (/SELECT role_id FROM role WHERE code = 'CEO'/.test(s)) return { rows: [{ role_id: "role-ceo" }] };
      if (s.startsWith("INSERT INTO approval_task")) {
        const cols = s.match(/\(([^)]+)\)/)[1].split(",").map((c) => c.trim().replace(/"/g, ""));
        const row = { approval_task_id: "t" + (tasks.length + 1) };
        cols.forEach((c, i) => {
          row[c] = params[i];
        });
        tasks.push(row);
        return { rows: [row] };
      }
      if (s.startsWith("UPDATE approval_task SET status = 'CANCELLED'")) {
        let n = 0;
        for (const t of tasks) {
          if (t.entity_ref === params[0] && (t.status || "PENDING") === "PENDING") {
            t.status = "CANCELLED";
            t.note = params[1];
            n += 1;
          }
        }
        return { rows: [], rowCount: n };
      }
      return { rows: [] };
    },
  };
  return client;
}

beforeEach(() => notify.onTaskOpened.mockClear());

describe("a line manager step", () => {
  it("goes to the requester's manager by name, not to a role", async () => {
    const db = fakeDb({ steps: [LM(1), ROLE(2, "role-ceo")] });
    const out = await start(db, { eventTypeKey: "disbursal.requested", entityRef: "cash_request:c1", amountXaf: 50000 });
    expect(out.autoApproved).toBe(false);
    expect(db.tasks).toHaveLength(1);
    expect(db.tasks[0].assigned_user_id).toBe("u-mgr");
    expect(db.tasks[0].assigned_role_id ?? null).toBeNull();
    expect(notify.onTaskOpened).toHaveBeenCalledWith(db, expect.objectContaining({ userId: "u-mgr" }));
  });

  it("is skipped, with its reason, when the requester has no manager, and the next step opens", async () => {
    const db = fakeDb({ steps: [LM(1), ROLE(2, "role-ceo")], manager: null });
    await start(db, { eventTypeKey: "disbursal.requested", entityRef: "cash_request:c2", amountXaf: 50000 });
    expect(db.tasks.map((t) => t.status || "PENDING")).toEqual(["SKIPPED", "PENDING"]);
    expect(db.tasks[0].note).toMatch(/no line manager/);
    expect(db.tasks[1].workflow_step_id).toBe("r2");
  });

  it("is skipped when the manager raised the request themself", async () => {
    const db = fakeDb({ steps: [LM(1), ROLE(2, "role-ceo")], maker: "u-mgr" });
    await start(db, { eventTypeKey: "disbursal.requested", entityRef: "cash_request:c3", amountXaf: 50000 });
    expect(db.tasks[0].status).toBe("SKIPPED");
    expect(db.tasks[0].note).toMatch(/line manager raised/);
  });

  it("goes to the CEO when it is the last step and nobody can answer it", async () => {
    const db = fakeDb({ steps: [LM(1)], managerUser: null });
    await start(db, { eventTypeKey: "leave_allowance.created", entityRef: "leave_allowance:l1" });
    expect(db.tasks).toHaveLength(1);
    expect(db.tasks[0].status || "PENDING").toBe("PENDING");
    expect(db.tasks[0].assigned_role_id).toBe("role-ceo");
  });

  it("names the manager with no account as the reason", async () => {
    const db = fakeDb({ steps: [LM(1)], managerUser: null });
    const got = await lineManagerFor(db, "cash_request:c9");
    expect(got.userId).toBeNull();
    expect(got.reason).toMatch(/Mia Manager has no active account/);
  });
});

describe("withdrawing a request", () => {
  it("closes its open approval task", async () => {
    const db = fakeDb({ steps: [ROLE(1, "role-hr")] });
    await start(db, { eventTypeKey: "leave_allowance.created", entityRef: "leave_allowance:l2" });
    const closed = await closeForEntity(db, "leave_allowance:l2", { note: "Withdrawn" });
    expect(closed).toBe(1);
    expect(db.tasks[0].status).toBe("CANCELLED");
  });
});
