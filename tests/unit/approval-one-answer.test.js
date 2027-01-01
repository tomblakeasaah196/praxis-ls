"use strict";
/**
 * The approvals route tells the engine whether the person deciding holds the
 * register's approve right. A line manager answers their own step without it
 * (WF-01), so without this the engine could take that one answer for a later
 * step they had no right to (executor `alsoTheirs`, 23/12/2026).
 */
const mockAct = jest.fn(async () => ({ completed: true, approved: true }));
jest.mock("../../src/modules/workflow/workflow.service", () => ({ actApproval: (...a) => mockAct(...a) }));
const mockGrants = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getGrants: (...a) => mockGrants(...a),
  getUserScopeClosure: async () => ["s-1"],
  getUserCapabilities: async () => ({ capabilities: [] }),
}));
const controller = require("../../src/modules/workflow/workflow.controller");

const TASK = { module_key: "MOD-15", assigned_user_id: "u-1", assigned_role_id: null, workflow_id: "w-1" };
const act = async (user) => {
  const client = { query: async () => ({ rows: [TASK] }) };
  const req = {
    user, params: { id: "t-1" }, body: { action: "approve" },
    tenantDb: (fn) => fn(client), identityDb: (fn) => fn(client),
  };
  const res = { json: jest.fn() };
  const next = jest.fn();
  await controller.actApproval(req, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith({ data: { completed: true, approved: true, entityRef: null, next: null } });
  return mockAct.mock.calls.at(-1)[1];
};

beforeEach(() => {
  mockAct.mockClear();
  mockGrants.mockReset();
});

it("a manager without the approve right is passed on as such", async () => {
  mockGrants.mockResolvedValue([{ can_view: true, can_approve: false }]);
  const sent = await act({ user_id: "u-1", role_ids: ["r-ops"], is_ceo: false });
  expect(sent).toMatchObject({ approvalTaskId: "t-1", action: "approve", actor: { user_id: "u-1", may_approve: false, scope_ids: ["s-1"] } });
  expect(mockGrants.mock.calls[0][1]).toEqual({ role_ids: ["r-ops"], module: "MOD-15" });
});

it("a manager who holds it is too, and the CEO always is", async () => {
  mockGrants.mockResolvedValue([{ can_approve: true }]);
  expect((await act({ user_id: "u-1", role_ids: ["r-hr"], is_ceo: false })).actor.may_approve).toBe(true);
  mockGrants.mockClear();
  expect((await act({ user_id: "u-1", role_ids: ["r-ceo"], is_ceo: true })).actor.may_approve).toBe(true);
  expect(mockGrants).not.toHaveBeenCalled();
});
