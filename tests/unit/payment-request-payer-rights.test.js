"use strict";
/**
 * Who may pay a payment request (D4, ACC-14), through its own route: the Pay
 * level and the APPROVER authority, and not the right to approve.
 */
require("../../src/shared/http/async-safe");
const express = require("express");
const request = require("supertest");

const mockWho = { grants: {}, capabilities: [] };
jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { user_id: "11111111-1111-4111-8111-111111111111", role_ids: ["22222222-2222-4222-8222-222222222222"] };
    req.identityDb = (fn) => fn({});
    req.tenantDb = (fn) => fn({});
    next();
  },
}));
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getGrants: async () => [mockWho.grants],
  getUserScopeClosure: async () => [],
  getUserCapabilities: async () => ({ capabilities: mockWho.capabilities, is_line_manager: false }),
}));
const { access } = require("@praxis/shared");
const service = require("../../src/modules/costing/cash_request/cash_request.service");
const { router } = require("../../src/modules/costing/cash_request/cash_request.routes");
const { errorHandler } = require("../../src/middleware/error-handler");

const ID = "33333333-3333-4333-8333-333333333333";
const app = express();
app.use(express.json());
app.use("/cash-requests", router);
app.use(errorHandler);
const pay = () => request(app).post(`/cash-requests/${ID}/disburse`).send({ treasury_account_id: ID, amount: 5000, entry_date: "2027-01-05" });

describe("who may pay a payment request", () => {
  let disburse;
  beforeEach(() => {
    disburse = jest.spyOn(service, "disburse").mockResolvedValue({ cash_request: { cash_request_id: ID } });
  });
  afterEach(() => jest.restoreAllMocks());

  it("the Pay level with the APPROVER authority, which cannot approve", async () => {
    Object.assign(mockWho, { grants: access.flagsFor("pay"), capabilities: ["APPROVER"] });
    expect((await pay()).status).toBeLessThan(300);
    expect(disburse).toHaveBeenCalledTimes(1);
    const approve = await request(app).post(`/cash-requests/${ID}/transition`).send({ to: "APPROVED" });
    expect(approve.status).toBe(403);
  });

  it("not somebody who can approve and cannot pay", async () => {
    Object.assign(mockWho, { grants: access.flagsFor("approve"), capabilities: ["APPROVER"] });
    expect((await pay()).status).toBe(403);
    expect(disburse).not.toHaveBeenCalled();
  });

  it("not the Pay level alone: the authority is the second key", async () => {
    Object.assign(mockWho, { grants: access.flagsFor("pay"), capabilities: [] });
    const refused = await pay();
    expect(refused.status).toBe(403);
    expect(disburse).not.toHaveBeenCalled();
  });
});
