"use strict";
/**
 * Line manager steps (tracker WF-01, owner decisions of 10/12/2026).
 *
 *  - the step goes to the person the requester reports to, by name;
 *  - no manager, no account, or the manager raised it: the step is SKIPPED
 *    with its reason and the chain moves on;
 *  - a line manager step that is the last step goes to the CEO instead, so
 *    the request always reaches someone who can decide it;
 *  - a withdrawn request closes its open task (APR-05);
 *  - a line manager who also holds the next step's role answers once.
 */
jest.mock("../../src/services/workflow/notify-approvals", () => ({
  onTaskOpened: jest.fn(async () => {}),
  onOutcome: jest.fn(async () => {}),
  onStep: jest.fn(async () => {}),
}));
const notify = require("../../src/services/workflow/notify-approvals");
const { start, act, closeForEntity, lineManagerFor } = require("../../src/services/workflow/executor");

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
    ledger: [],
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
      if (s.startsWith("SELECT workflow_id FROM approval_task WHERE approval_task_id")) return { rows: [{ workflow_id: "w1" }] };
      if (s.startsWith("SELECT at.*, ws.step_seq")) {
        const t = tasks.find((x) => x.approval_task_id === params[0]);
        const st = steps.find((x) => x.workflow_step_id === t.workflow_step_id);
        return {
          rows: [{ ...t, status: t.status || "PENDING", step_seq: st.step_seq, workflow_id: "w1", step_kind: st.step_kind, approver_kind: st.approver_kind, step_role_id: st.role_id, step_scope_id: st.scope_id || null, step_capability_code: null }],
        };
      }
      if (s.startsWith("UPDATE approval_task SET status = $2")) {
        Object.assign(tasks.find((x) => x.approval_task_id === params[0]), { status: params[1], acted_by: params[2] });
        return { rows: [] };
      }
      if (/INSERT INTO immutable_ledger/.test(s)) client.ledger.push(params);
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

  // Found on 31/12/2026: a payment request starts its chain before its own event
  // and its first task are written, so nothing on the record named who sent it.
  // The step was skipped on the first submission and only worked on the second.
  it("is asked on a first submission, when only the caller says who sent it", async () => {
    const db = fakeDb({ steps: [LM(1), ROLE(2, "role-ceo")], maker: null });
    await start(db, { eventTypeKey: "disbursal.requested", entityRef: "cash_request:c5", amountXaf: 50000, actorUserId: "u-req" });
    expect(db.tasks).toHaveLength(1);
    expect(db.tasks[0]).toMatchObject({ assigned_user_id: "u-mgr", requested_by: "u-req" });
  });

  it("is skipped on a first submission sent by the manager themself", async () => {
    const db = fakeDb({ steps: [LM(1), ROLE(2, "role-ceo")], maker: null });
    await start(db, { eventTypeKey: "disbursal.requested", entityRef: "cash_request:c6", amountXaf: 50000, actorUserId: "u-mgr" });
    expect(db.tasks[0].note).toMatch(/line manager raised/);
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

/* Seen while filming Leave (23/12/2026): the chain is line manager, then CEO, so
   whoever reports to the CEO had their request approved twice by one person. */
describe("a line manager who also decides the next step", () => {
  const CEO = { user_id: "u-mgr", is_ceo: true, role_ids: ["role-ceo"] };
  const open = async (steps) => {
    const db = fakeDb({ steps });
    await start(db, { eventTypeKey: "leave_allowance.created", entityRef: "leave_allowance:l1", actorUserId: "u-req" });
    notify.onTaskOpened.mockClear();
    notify.onOutcome.mockClear();
    return db;
  };
  const statuses = (db) => db.tasks.map((t) => t.status || "PENDING");

  it("answers once: both steps are recorded as theirs and the request is decided", async () => {
    const db = await open([{ ...LM(1), step_kind: "VALIDATE" }, ROLE(2, "role-ceo")]);
    const out = await act(db, { approvalTaskId: "t1", action: "validate", actor: CEO });
    expect(out).toMatchObject({ completed: true, approved: true, entityRef: "leave_allowance:l1" });
    expect(statuses(db)).toEqual(["VALIDATED", "APPROVED"]);
    expect(db.tasks[1].acted_by).toBe("u-mgr");
    expect(db.tasks[1].note).toMatch(/same person decides both/);
    expect(db.ledger.filter((p) => p.some((x) => /^approval\.(validated|approved)$/.test(String(x))))).toHaveLength(2);
    expect(notify.onTaskOpened).not.toHaveBeenCalled();
    expect(notify.onOutcome).toHaveBeenCalledTimes(1);
  });

  it("still goes to the CEO when the manager is somebody else", async () => {
    const db = await open([LM(1), ROLE(2, "role-ceo")]);
    const out = await act(db, { approvalTaskId: "t1", action: "approve", actor: { user_id: "u-mgr", role_ids: ["role-ops"], may_approve: true } });
    expect(out.advanced).toBe(true);
    expect(statuses(db)).toEqual(["APPROVED", "PENDING"]);
  });

  it("the CEO does not answer for a role they do not hold", async () => {
    const db = await open([LM(1), ROLE(2, "role-finance")]);
    const out = await act(db, { approvalTaskId: "t1", action: "approve", actor: CEO });
    expect(out.advanced).toBe(true);
    expect(statuses(db)).toEqual(["APPROVED", "PENDING"]);
  });

  it("holding the role is not enough without the right to approve, or outside its branch", async () => {
    const hr = { user_id: "u-mgr", role_ids: ["role-hr"], scope_ids: ["s-douala"] };
    let db = await open([LM(1), ROLE(2, "role-hr")]);
    expect((await act(db, { approvalTaskId: "t1", action: "approve", actor: hr })).advanced).toBe(true);
    db = await open([LM(1), { ...ROLE(2, "role-hr"), scope_id: "s-yaounde" }]);
    expect((await act(db, { approvalTaskId: "t1", action: "approve", actor: { ...hr, may_approve: true } })).advanced).toBe(true);
    db = await open([LM(1), { ...ROLE(2, "role-hr"), scope_id: "s-douala" }, ROLE(3, "role-ceo")]);
    const out = await act(db, { approvalTaskId: "t1", action: "approve", actor: { ...hr, may_approve: true } });
    expect(out).toMatchObject({ advanced: true, step_seq: 3 });
    expect(statuses(db)).toEqual(["APPROVED", "APPROVED", "PENDING"]);
  });

  it("two role steps in a row stay two decisions, even for somebody holding both", async () => {
    const db = await open([ROLE(1, "role-ceo"), ROLE(2, "role-ceo")]);
    const out = await act(db, { approvalTaskId: "t1", action: "approve", actor: CEO });
    expect(out.advanced).toBe(true);
    expect(statuses(db)).toEqual(["APPROVED", "PENDING"]);
  });

  it("a rejection is one answer and closes the request", async () => {
    const db = await open([LM(1), ROLE(2, "role-ceo")]);
    const out = await act(db, { approvalTaskId: "t1", action: "reject", note: "Too many away", actor: CEO });
    expect(out).toMatchObject({ completed: true, approved: false });
    expect(statuses(db)).toEqual(["REJECTED"]);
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
