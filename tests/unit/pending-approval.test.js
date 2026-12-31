"use strict";
/**
 * `withApproval`: whose turn it is, added to a record's own GET. Asked once for
 * a whole list, and not at all when nothing can wait.
 */
const mockList = jest.fn();
jest.mock("../../src/modules/workflow/workflow.repo", () => ({ listApprovals: (...a) => mockList(...a) }));
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getApprovableModules: jest.fn(async () => ["MOD-30"]),
  getDecisionGrants: jest.fn(async () => []),
}));
jest.mock("../../src/shared/db/identity-schema", () => ({ identityPrefix: jest.fn(async () => "") }));

const { withApproval, withApprovals } = require("../../src/modules/workflow/pending-approval");

const client = { query: jest.fn(async () => ({ rows: [{ role_id: "r1", name: "Manager" }] })) };
const req = (user) => ({ user, tenantDb: jest.fn((fn) => fn(client)), identityDb: (fn) => fn(client) });
const READER = { user_id: "u1", role_ids: ["r1"] };
const task = (over) => ({ approval_task_id: "t1", entity_ref: "costing:c1", step_kind: "APPROVE", assigned_role_id: "r1", raised_by: "u9", decided_on_record: false, ...over });

beforeEach(() => jest.clearAllMocks());

describe("withApproval", () => {
  it("adds whose turn it is, and leaves the rest of the record alone", async () => {
    mockList.mockResolvedValue([task()]);
    expect(await withApproval(req(READER), { costing_id: "c1", status: "SUBMITTED" }, "costing:c1")).toEqual({
      costing_id: "c1",
      status: "SUBMITTED",
      approval: { approval_task_id: "t1", decision: "approve", on_record: false, waits_for: "Manager", may_decide: true, can_override: false },
    });
  });

  it("asks nothing when the record is not waiting", async () => {
    const r = req(READER);
    expect(await withApproval(r, { costing_id: "c1" }, "costing:c1", false)).toEqual({ costing_id: "c1", approval: null });
    expect(r.tenantDb).not.toHaveBeenCalled();
    expect(mockList).not.toHaveBeenCalled();
  });

  it("is null when nothing waits on it after all", async () => {
    mockList.mockResolvedValue([]);
    expect((await withApproval(req(READER), { costing_id: "c1" }, "costing:c1")).approval).toBeNull();
  });
});

describe("withApprovals", () => {
  const rows = [{ costing_id: "c1", waits: true }, { costing_id: "c2", waits: false }, { costing_id: "c3", waits: true }];
  const ref = (r) => `costing:${r.costing_id}`;

  it("reads a whole list at once, each row with its own", async () => {
    mockList.mockResolvedValue([task(), task({ approval_task_id: "t3", entity_ref: "costing:c3", step_kind: "VALIDATE" })]);
    const r = req(READER);
    const out = await withApprovals(r, rows, ref, (x) => x.waits);
    expect(out.map((x) => x.approval && [x.approval.approval_task_id, x.approval.decision])).toEqual([["t1", "approve"], null, ["t3", "validate"]]);
    expect(r.tenantDb).toHaveBeenCalledTimes(1);
    expect(mockList.mock.calls[0][1].entity_refs).toEqual(["costing:c1", "costing:c3"]);
  });

  it("keeps the total a page of a list carries", async () => {
    mockList.mockResolvedValue([]);
    const { listed } = require("../../src/shared/db/query-helpers");
    const paged = listed([{ costing_id: "c1", _total: 41 }], { limit: 1, offset: 0 });
    const out = await withApprovals(req(READER), paged, ref);
    expect(out._total).toBe(paged._total);
    expect(out._page).toEqual({ limit: 1, offset: 0 });
  });
});
