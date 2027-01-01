"use strict";

/**
 * What GET /leave answers. HR's list is not the shared one (each waiting request
 * says whose turn it is), and it wrote its answer by hand: the totals the query
 * counted were left behind, and the page said "0 Pending" above a pending
 * request (seen on the screen, 01/01/2027).
 */

jest.mock("../../src/modules/workflow/workflow.controller", () => ({ approvalActor: jest.fn(async () => ({ user_id: "u1", is_ceo: true })) }));
jest.mock("../../src/modules/hr/leave_allowance/leave_allowance.service", () => ({ deskList: jest.fn() }));

const service = require("../../src/modules/hr/leave_allowance/leave_allowance.service");
const controller = require("../../src/modules/hr/leave_allowance/leave_allowance.controller");

test("the page, its true total, and the totals above it", async () => {
  service.deskList.mockResolvedValue(
    Object.assign([{ leave_request_id: "l1" }], { _total: 60, _page: { limit: 50, offset: 0 }, _figures: { all: 70, requested: 60 } }),
  );
  const res = { json: jest.fn() };
  const next = jest.fn();
  await controller.list({ query: { status: "REQUESTED" }, user: { user_id: "u1" }, tenantDb: (fn) => fn({}) }, res, next);
  expect(next).not.toHaveBeenCalled();
  // As it is sent: the list carries its total beside its rows, and the wire does not.
  expect(JSON.parse(JSON.stringify(res.json.mock.calls[0][0]))).toEqual({
    data: [{ leave_request_id: "l1" }],
    meta: { total: 60, limit: 50, offset: 0, has_more: true, figures: { all: 70, requested: 60 } },
  });
});
