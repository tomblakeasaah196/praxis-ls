"use strict";
/**
 * 15570, at the HTTP layer: the holder's two routes from before the fix.
 *
 * POST /regie/mine/:id/retire and /return-cash used to post a holder's own
 * receipt or returned cash straight to the ledger. They stay for one window so
 * an app opened before the update still works, but they now DECLARE, exactly
 * as /mine/:id/claims does: same validator, same service call, the session's
 * user as holder, and the date and entity the old body carried are dropped.
 * Finance's retire and returnCash are never reached from here.
 *
 * The real regie router and error handler; login passes; the service is stubbed.
 */
const express = require("express");
const request = require("supertest");

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { user_id: "11111111-1111-1111-1111-111111111111" };
    next();
  },
}));
jest.mock("../../src/middleware/rbac", () => ({
  requirePermission: () => (_req, _res, next) => next(),
  readPermissions: async () => [],
}));
jest.mock("../../src/modules/costing/regie/regie.service", () => ({
  mineClaim: jest.fn(async () => ({ regie_advance_id: "adv", claims: [] })),
  retire: jest.fn(),
  returnCash: jest.fn(),
}));

const service = require("../../src/modules/costing/regie/regie.service");
const { router } = require("../../src/modules/costing/regie/regie.routes");
const { errorHandler } = require("../../src/middleware/error-handler");

const ADV = "22222222-2222-2222-2222-222222222222";
const FILE = "33333333-3333-3333-3333-333333333333";
const DOC = "44444444-4444-4444-4444-444444444444";
const BOX = "55555555-5555-5555-5555-555555555555";

function app() {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    req.tenant = { slug: "acme" };
    req.env = "live";
    req.tenantDb = (fn) => fn({ query: async () => ({ rows: [] }) });
    next();
  });
  a.use("/regie", router);
  a.use(errorHandler);
  return a;
}

beforeEach(() => jest.clearAllMocks());

test("the old /retire declares a receipt for Finance to confirm, and says it is going", async () => {
  const res = await request(app())
    .post(`/regie/mine/${ADV}/retire`)
    .send({ kind: "RECEIPT", amount: 20000, dossier_id: FILE, proof_vault_id: DOC, entry_date: "2026-12-17" });
  expect(res.status).toBe(201);
  expect(res.headers.deprecation).toBe("true");
  expect(res.headers.link).toMatch(/\/regie\/mine\/:id\/claims/);
  expect(service.mineClaim).toHaveBeenCalledTimes(1);
  const [, holder, args] = service.mineClaim.mock.calls[0];
  expect(holder).toBe("11111111-1111-1111-1111-111111111111");
  expect(args).toMatchObject({ advanceId: ADV, kind: "RECEIPT", amount: 20000, dossierId: FILE, proofVaultId: DOC });
  expect(service.retire).not.toHaveBeenCalled();
});

test("the old /return-cash declares returned cash, whatever kind the body claims", async () => {
  const res = await request(app())
    .post(`/regie/mine/${ADV}/return-cash`)
    .send({ amount: 30000, treasury_account_id: BOX, entry_date: "2026-12-17", entity_id: FILE });
  expect(res.status).toBe(201);
  const [, , args] = service.mineClaim.mock.calls[0];
  expect(args).toMatchObject({ advanceId: ADV, kind: "CASH_RETURN", amount: 30000, treasuryAccountId: BOX });
  expect(service.returnCash).not.toHaveBeenCalled();
});

test("a receipt with no document is refused before it reaches the service", async () => {
  const res = await request(app())
    .post(`/regie/mine/${ADV}/retire`)
    .send({ amount: 20000, dossier_id: FILE });
  expect(res.status).toBe(422);
  expect(service.mineClaim).not.toHaveBeenCalled();
});
