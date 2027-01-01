"use strict";
/**
 * What this reader may do to a payment request, as its own page asks it
 * (CST-22, D4): whose turn it is, what is somebody else's to do whatever rights
 * they hold, and whether paying and approving are theirs at all. Each of those
 * two asks a right AND the Signing Authority, and a page that knew the right
 * alone offered Disburse to somebody the server then refused.
 */
const mockPending = jest.fn(async () => new Map());
jest.mock("../../src/modules/workflow/pending-approval", () => ({
  withApproval: async (req, row, ref, waiting = true) => ({ ...row, approval: (waiting && (await mockPending([ref])).get(ref)) || null }),
  withApprovals: async (req, rows, refOf, waits) => {
    const asked = await mockPending(rows.filter(waits).map(refOf));
    return rows.map((r) => ({ ...r, approval: asked.get(refOf(r)) || null }));
  },
}));
const mockHolds = jest.fn();
jest.mock("../../src/middleware/rbac", () => ({ ...jest.requireActual("../../src/middleware/rbac"), holdsAuthority: (...a) => mockHolds(...a) }));
const mockService = { get: jest.fn(), list: jest.fn() };
jest.mock("../../src/modules/costing/cash_request/cash_request.service", () => mockService);

const controller = require("../../src/modules/costing/cash_request/cash_request.controller");

const ME = "u-me";
const call = async (handler, req) => {
  let sent;
  const res = { json: (b) => { sent = b; return res; }, status: () => res, set: () => res, setHeader: () => res };
  await new Promise((resolve, reject) => {
    const settle = (e) => (e ? reject(e) : resolve());
    Promise.resolve(handler({ params: { id: "cr-1" }, query: {}, user: { user_id: ME }, tenantDb: (fn) => fn({}), ...req }, res, settle)).then(() => resolve(), reject);
  });
  return sent.data;
};
const read = (row, user) => {
  mockService.get.mockResolvedValue({ cash_request_id: "cr-1", requested_by: "u-other", ...row });
  return call(controller.get, user ? { user } : {});
};

beforeEach(() => {
  jest.clearAllMocks();
  mockHolds.mockResolvedValue(true);
});

describe("the page of a payment request", () => {
  it("asks the right and the Signing Authority together, as the two routes do", async () => {
    mockHolds.mockImplementation(async (_req, _module, action) => action === "disburse");
    expect(await read({ status: "APPROVED" })).toMatchObject({ may_pay: true, may_sign: false });
    expect(mockHolds.mock.calls.map(([, ...asked]) => asked).sort()).toEqual([
      ["MOD-49", "approve", "APPROVER"],
      ["MOD-49", "disburse", "APPROVER"],
    ]);
  });

  it("asks one right after the other: in TEST, two at once on the request's one connection read each other's half", async () => {
    let asking = 0;
    mockHolds.mockImplementation(async () => {
      asking += 1;
      await new Promise((r) => { setImmediate(r); });
      const alone = asking === 1;
      asking -= 1;
      return alone;
    });
    expect(await read({ status: "APPROVED" })).toMatchObject({ may_pay: true, may_sign: true });
  });

  it("never assumes that whoever approves can pay, or the reverse", async () => {
    mockHolds.mockImplementation(async (_req, _module, action) => action === "approve");
    expect(await read({ status: "VALIDATED" })).toMatchObject({ may_pay: false, may_sign: true });
  });

  it("carries the step that waits, one decided on the record included", async () => {
    const step = { approval_task_id: "t1", decision: "approve", on_record: true, waits_for: "Manager", may_decide: true, can_override: false };
    mockPending.mockResolvedValue(new Map([["cash_request:cr-1", step]]));
    expect((await read({ status: "VALIDATED" })).approval).toEqual(step);
    expect((await read({ status: "APPROVED" })).approval).toBeNull();
  });

  it.each([
    ["APPROVED", { approver_id: ME }, "PAY"],
    ["PARTIALLY_DISBURSED", { approver_id: ME }, "PAY"],
    ["VALIDATED", { requested_by: ME }, "APPROVE"],
    ["VALIDATED", {}, null],
    ["APPROVED", {}, null],
  ])("%s %j: barred from %s", async (status, more, barred) => {
    expect((await read({ status, ...more })).barred).toBe(barred);
  });

  it("the CEO is barred from nothing", async () => {
    expect((await read({ status: "APPROVED", approver_id: ME }, { user_id: ME, is_ceo: true })).barred).toBeNull();
  });
});

describe("the list", () => {
  it("reads every waiting step together, and keeps what is somebody else's", async () => {
    mockPending.mockResolvedValue(new Map([["cash_request:a", { approval_task_id: "t", on_record: false }]]));
    mockService.list.mockResolvedValue([
      { cash_request_id: "a", status: "SUBMITTED" },
      { cash_request_id: "b", status: "APPROVED", approver_id: ME },
    ]);
    const rows = await call(controller.list, {});
    expect(rows.map((r) => [r.approval && r.approval.approval_task_id, r.barred])).toEqual([["t", null], [null, "PAY"]]);
    expect(mockPending).toHaveBeenCalledTimes(1);
    expect(mockPending).toHaveBeenCalledWith(["cash_request:a"]);
  });
});
