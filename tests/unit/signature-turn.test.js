"use strict";

/**
 * "It is your turn to sign it" is said only to somebody who can (SIG-10): the
 * page told a colleague with no right to sign to do so, and offered no Sign;
 * and a cancelled paper still asked for a signature.
 */
jest.mock("../../src/modules/vault/signature_request/signature_request.service", () => ({ isTurnOf: jest.fn(async () => true) }));
const mockRights = { sign: true };
jest.mock("../../src/middleware/rbac", () => ({ readPermissions: jest.fn(async () => [mockRights.sign]) }));

const { withTurnToSign } = require("../../src/modules/vault/signature_request/signature_request.turn");

const req = { user: { user_id: "u1" }, tenantDb: (fn) => fn({}) };
const turn = async (row, sign = true) => {
  mockRights.sign = sign;
  return (await withTurnToSign(req, row, "transit_order:1")).your_turn_to_sign;
};

test("said to the next one, who may sign", async () => expect(await turn({ status: "ISSUED" })).toBe(true));
test("not to one who may not sign for the company", async () => expect(await turn({ status: "ISSUED" }, false)).toBe(false));
test("not on a paper that is cancelled", async () => expect(await turn({ status: "CANCELLED" })).toBe(false));
