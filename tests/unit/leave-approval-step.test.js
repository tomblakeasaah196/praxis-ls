"use strict";
/**
 * Whose step a waiting leave request is on (TIM-01), and nobody deciding their
 * own (TIM-02, TIM-15): what the Leave screen offers, and what the engine holds.
 */
const { standingOf } = require("../../src/modules/hr/leave_allowance/leave-approval");
const executor = require("../../src/services/workflow/executor");
const validator = require("../../src/modules/hr/leave_allowance/leave_allowance.validator");

const REQUEST = { leave_request_id: "lr-1", employee_id: "e-ada", status: "REQUESTED" };
const MANAGER_STEP = {
  approval_task_id: "t-1", workflow_id: "w-1", step_kind: "APPROVE", approver_kind: "LINE_MANAGER",
  assigned_user_id: "u-boss", assigned_user_name: "Leave Manager", maker_id: "u-ada",
};
const ROLE_STEP = {
  approval_task_id: "t-2", workflow_id: "w-1", step_kind: "APPROVE", approver_kind: "ROLE",
  step_role_id: "r-hr", role_name: "Human Resources", maker_id: "u-ada",
};
const HR = { user_id: "u-hr", employee_id: "e-hr", role_ids: ["r-hr"], can_approve: true };

describe("what the Leave row offers its reader", () => {
  it("offers a line manager's step to the line manager only, and names them to everybody else", () => {
    expect(standingOf(MANAGER_STEP, REQUEST, { user_id: "u-boss", employee_id: "e-boss" }))
      .toMatchObject({ on_chain: true, can_act: true, line_manager: true });
    expect(standingOf(MANAGER_STEP, REQUEST, HR)).toMatchObject({ can_act: false, waiting_for: "Leave Manager" });
  });

  it("offers a role's step to a holder who may approve leave", () => {
    expect(standingOf(ROLE_STEP, REQUEST, HR)).toMatchObject({ can_act: true, waiting_for: "Human Resources" });
    expect(standingOf(ROLE_STEP, REQUEST, { ...HR, can_approve: false }).can_act).toBe(false);
  });

  it("offers a direct decision when no chain is on", () => {
    expect(standingOf(null, REQUEST, HR)).toMatchObject({ on_chain: false, can_act: true, waiting_for: null });
  });

  it("never offers anybody their own request, the CEO apart", () => {
    const self = { user_id: "u-ada", employee_id: "e-ada", role_ids: ["r-hr"], can_approve: true };
    expect(standingOf(ROLE_STEP, REQUEST, self)).toMatchObject({ can_act: false, own: true });
    expect(standingOf(null, REQUEST, self).can_act).toBe(false);
    expect(standingOf({ ...ROLE_STEP, maker_id: "u-ceo" }, REQUEST, { user_id: "u-ceo", is_ceo: true }))
      .toMatchObject({ can_act: true, can_override: true });
  });
});

describe("the chain itself", () => {
  const client = {
    query: jest.fn(async (sql) => {
      if (/SELECT workflow_id FROM approval_task/.test(sql)) return { rows: [{ workflow_id: "w-1" }] };
      if (/SELECT at\.\*/.test(sql)) return { rows: [{ ...ROLE_STEP, status: "PENDING", entity_ref: "leave_allowance:lr-1", step_seq: 1 }] };
      if (/SELECT employee_id FROM leave_request/.test(sql)) return { rows: [{ employee_id: "e-ada" }] };
      throw new Error(`unexpected query ${sql}`);
    }),
  };

  it("refuses the person the leave is for, even when somebody else raised it for them", async () => {
    await expect(executor.act(client, {
      approvalTaskId: "t-2", action: "approve", actor: { user_id: "u-ada", employee_id: "e-ada", role_ids: ["r-hr"] },
    })).rejects.toMatchObject({ code: "SELF_APPROVAL", status: 403 });
  });
});

describe("what the server accepts", () => {
  it("has no status on a request, for the form, the edit or Praxis AI (TIM-02)", () => {
    const { create, mineCreate, update, aiUpdate } = validator.schemas;
    for (const schema of [create, mineCreate, update, aiUpdate]) expect(Object.keys(schema.shape)).not.toContain("status");
  });

  it("asks for the reason of a rejection, on the screen and from Praxis AI (TIM-26)", () => {
    const { decision, aiDecision } = validator.schemas;
    expect(decision.safeParse({ status: "APPROVED" }).success).toBe(true);
    expect(decision.parse({ status: "REJECTED", note: "Year end" }).note).toBe("Year end");
    for (const note of [undefined, "", " a "]) expect(decision.safeParse({ status: "REJECTED", note }).success).toBe(false);
    expect(aiDecision.safeParse({ status: "REJECTED", leave_request_id: "11111111-1111-4111-8111-111111111111" }).success).toBe(false);
  });
});
