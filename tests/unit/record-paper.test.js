/**
 * The page of a trip, a repair, goods in or a stock count carries where its
 * paper stands and, only while it waits, whose turn it is (SIG-08, APP-51).
 */
"use strict";

const mockStanding = jest.fn();
const mockWithApproval = jest.fn(async (_req, row, ref, waiting) => ({ ...row, approval: waiting ? { ref } : null }));
jest.mock("../../src/modules/vault/document_signature/fact-papers", () => ({ standing: (...a) => mockStanding(...a) }));
jest.mock("../../src/modules/workflow/pending-approval", () => ({ withApproval: (...a) => mockWithApproval(...a) }));

const { pageOf } = require("../../src/shared/records/record-paper");

const DB = {};
async function get(handler) {
  const res = { json: jest.fn() };
  const next = jest.fn();
  handler({ params: { id: "wo-1" }, tenantDb: (fn) => fn(DB) }, res, next);
  await new Promise(setImmediate);
  return next.mock.calls.length ? next.mock.calls[0][0] : res.json.mock.calls[0][0].data;
}
const read = async (_c, id) => ({ work_order_id: id, status: "DONE" });

test("a paper that waits brings its approval", async () => {
  mockStanding.mockResolvedValue({ state: "WAITING" });
  expect(await get(pageOf(read, "WORK_ORDER", "Work order"))).toEqual({
    work_order_id: "wo-1", status: "DONE", paper: { state: "WAITING" }, approval: { ref: "work_order:wo-1" },
  });
  expect(mockStanding).toHaveBeenCalledWith(DB, "WORK_ORDER", "wo-1");
});

test("an answered one, and one that needs none, bring no approval", async () => {
  mockStanding.mockResolvedValue({ state: "APPROVED", by: "Approver" });
  expect(await get(pageOf(read, "WORK_ORDER", "Work order"))).toMatchObject({ paper: { state: "APPROVED" }, approval: null });
  mockStanding.mockResolvedValue(null);
  expect(await get(pageOf(read, "WORK_ORDER", "Work order"))).toMatchObject({ paper: null, approval: null });
});

test("a record without such a paper is sent as it is read", async () => {
  mockStanding.mockClear();
  expect(await get(pageOf(read, null, "Outbound order"))).toEqual({ work_order_id: "wo-1", status: "DONE" });
  expect(mockStanding).not.toHaveBeenCalled();
});

test("a record that does not exist is a 404 that names it", async () => {
  expect(await get(pageOf(async () => null, "WORK_ORDER", "Work order"))).toMatchObject({ status: 404, message: "Work order not found" });
});
