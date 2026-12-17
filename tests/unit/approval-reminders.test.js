"use strict";
/**
 * Approval reminders (owner, 10/12/2026: "Remind at 24h, CEO at 48h"), with
 * the database faked. The real claim-once behaviour is pinned against a schema
 * in tests/integration/approvals-everything-listed.test.js.
 *
 *   - the reminder goes to whoever the approval waits on: the named person,
 *     the step's role, or the grant that decides a module's own decision;
 *   - never to the requester;
 *   - more than three for one person in one sweep is ONE notification;
 *   - the escalation goes to the CEO and says who is holding it up;
 *   - a module's own decision opens the record, a chain's opens the queue row.
 */

jest.mock("../../src/modules/notification/notification.repo");
jest.mock("../../src/modules/notification/notification.service");
jest.mock("../../src/shared/db/identity-schema", () => ({ identityPrefix: async () => "" }));

const repo = require("../../src/modules/notification/notification.repo");
const service = require("../../src/modules/notification/notification.service");
const reminders = require("../../src/services/workflow/approval-reminders");

const task = (over = {}) => ({
  approval_task_id: over.id || "t1", entity_ref: "payment_proof:p1", workflow_id: null,
  assigned_role_id: null, assigned_user_id: null, module_key: "MOD-52", decide_action: "create",
  decision_label: "Client payment proof", requested_by: null, amount_xaf: null, open_url: "/billing/invoices?view=ageing",
  ...over,
});

/** A client whose claims return the given rows, and whose CEO is "ceo". */
function fakeClient({ remind = [], escalate = [], ceo = ["ceo"] } = {}) {
  return {
    query: jest.fn(async (sql) => {
      if (/SET reminded_at/.test(sql)) return { rows: remind };
      if (/SET escalated_at/.test(sql)) return { rows: escalate };
      if (/r\.code = 'CEO'/.test(sql)) return { rows: ceo.map((user_id) => ({ user_id })) };
      if (/FROM app_user WHERE user_id/.test(sql)) return { rows: [{ full_name: "Serge Ndzana" }] };
      if (/FROM role WHERE role_id/.test(sql)) return { rows: [{ name: "Finance Manager" }] };
      return { rows: [] };
    }),
  };
}

beforeEach(() => {
  repo.roleRecipients.mockReset().mockResolvedValue([]);
  repo.recipientsWithPermission.mockReset().mockResolvedValue([]);
  service.notify.mockReset().mockResolvedValue({ notification_id: "n" });
});

describe("who is reminded", () => {
  test("a module's own decision: the holders of the grant that decides it, never the requester", async () => {
    repo.recipientsWithPermission.mockResolvedValue(["fin1", "asker"]);
    const out = await reminders.sweep(fakeClient({ remind: [task({ requested_by: "asker" })] }));
    expect(repo.recipientsWithPermission).toHaveBeenCalledWith(expect.anything(), "MOD-52", "create");
    expect(out).toMatchObject({ reminded: 1, escalated: 0, notified: 1 });
    const n = service.notify.mock.calls[0][1];
    expect(n).toMatchObject({
      userId: "fin1", title: "Approval still waiting", eventTypeKey: "approval.reminder",
      url: "/billing/invoices?view=ageing", priority: "HIGH", urgency: "high", emailFallback: true,
    });
    expect(n.body).toMatch(/^Client payment proof: .* is still awaiting your approval\.$/);
  });

  test("a chain step: its role's holders, and the queue row", async () => {
    repo.roleRecipients.mockResolvedValue(["r1"]);
    await reminders.sweep(fakeClient({ remind: [task({ workflow_id: "w", assigned_role_id: "role", module_key: "MOD-30", decide_action: null })] }));
    expect(repo.roleRecipients).toHaveBeenCalledWith(expect.anything(), "role");
    expect(service.notify.mock.calls[0][1]).toMatchObject({ userId: "r1", url: "/approvals?focus=t1" });
  });

  test("a person named on the task: them alone", async () => {
    await reminders.sweep(fakeClient({ remind: [task({ assigned_user_id: "mgr" })] }));
    expect(repo.recipientsWithPermission).not.toHaveBeenCalled();
    expect(service.notify.mock.calls.map((c) => c[1].userId)).toEqual(["mgr"]);
  });

  test("more than three for one person is one notification that opens the list", async () => {
    repo.recipientsWithPermission.mockResolvedValue(["fin1"]);
    const due = [1, 2, 3, 4, 5].map((i) => task({ id: `t${i}`, entity_ref: `payment_proof:p${i}` }));
    const out = await reminders.sweep(fakeClient({ remind: due }));
    expect(out.notified).toBe(1);
    expect(service.notify).toHaveBeenCalledTimes(1);
    expect(service.notify.mock.calls[0][1]).toMatchObject({
      userId: "fin1", title: "Approvals still waiting", body: "5 approvals are still awaiting your decision.", url: "/approvals",
    });
  });

  test("nothing due, nothing sent", async () => {
    expect(await reminders.sweep(fakeClient())).toEqual({ reminded: 0, escalated: 0, notified: 0 });
    expect(service.notify).not.toHaveBeenCalled();
  });
});

describe("the 48-hour escalation", () => {
  test("goes to the CEO and names who is holding it", async () => {
    const out = await reminders.sweep(fakeClient({ escalate: [task({ assigned_user_id: "mgr", decision_label: "Held punch", entity_ref: "attendance:a1", open_url: "/hr/attendance" })] }));
    expect(out).toMatchObject({ reminded: 0, escalated: 1, notified: 1 });
    const n = service.notify.mock.calls[0][1];
    expect(n).toMatchObject({ userId: "ceo", title: "Approval overdue", eventTypeKey: "approval.overdue", url: "/hr/attendance", priority: "HIGH" });
    expect(n.body).toMatch(/^Held punch: .* has waited over two days for Serge Ndzana\.$/);
  });

  test("not to a CEO about their own request", async () => {
    const out = await reminders.sweep(fakeClient({ escalate: [task({ requested_by: "ceo" })] }));
    expect(out.notified).toBe(0);
  });

  test("bunched for the CEO too", async () => {
    const late = [1, 2, 3, 4].map((i) => task({ id: `t${i}`, entity_ref: `payment_proof:p${i}` }));
    await reminders.sweep(fakeClient({ escalate: late }));
    expect(service.notify).toHaveBeenCalledTimes(1);
    expect(service.notify.mock.calls[0][1]).toMatchObject({ title: "Approvals overdue", body: "4 approvals have waited over two days." });
  });
});

describe("copy", () => {
  test("no dash in anything a tenant reads", async () => {
    repo.recipientsWithPermission.mockResolvedValue(["fin1"]);
    await reminders.sweep(fakeClient({ remind: [task()], escalate: [task({ id: "t9" })] }));
    for (const [, n] of service.notify.mock.calls) {
      expect(`${n.title} ${n.body}`).not.toMatch(/—|--/);
    }
  });
});
