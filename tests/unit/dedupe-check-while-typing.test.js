"use strict";
/**
 * Fault 17f5c385 (15 times by 22/12/2026, back once): "VALIDATION_ERROR: email"
 * on POST /clients/dedupe-check.
 *
 * The New Client and New Supplier forms ask for possible duplicates while the
 * person is still typing, so the address arrives half written ("ap@tot"). The
 * check demanded a finished one and refused the whole question: a fault each
 * time, and the warning about a client of the same NAME left the form until
 * the address was complete. Here: the real route, validator and detector.
 */
const mockReport = jest.fn();
jest.mock("../../src/shared/observability/error-reporter", () => ({ report: (...a) => mockReport(...a) }));
jest.mock("../../src/middleware/auth", () => ({
  ...jest.requireActual("../../src/middleware/auth"),
  authMiddleware: (_req, _res, next) => next(),
}));
jest.mock("../../src/middleware/rbac", () => ({
  ...jest.requireActual("../../src/middleware/rbac"),
  requirePermission: () => (_req, _res, next) => next(),
}));

const express = require("express");
const request = require("supertest");
const { errorHandler } = require("../../src/middleware/error-handler");
const { partyCommon } = require("@praxis/shared");

const ON_FILE = { id: "c-1", name: "Total Energies SA", ref: "CL-0001", status: "VERIFIED", name_norm: "total energies", email_norm: "ap@total.cm" };
const db = { query: jest.fn() };

function appFor(kind) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { user_id: "u-1", role_ids: [] };
    req.tenantDb = (fn) => fn(db);
    next();
  });
  app.use(`/${kind}s`, require(`../../src/modules/master/${kind}_master/${kind}_master.routes`).router);
  app.use(errorHandler);
  return app;
}

beforeEach(() => {
  mockReport.mockClear();
  db.query.mockReset().mockImplementation(async (sql) => {
    if (/upper\(replace/.test(sql)) return { rows: [{ id: "c-1" }] };
    if (/party_registration/.test(sql)) return { rows: [{ id: "c-1", number: "M012345678901A" }] };
    return { rows: [ON_FILE] };
  });
});

describe.each(["client", "supplier"])("possible duplicates while a %s is being typed", (kind) => {
  const ask = (body) => request(appFor(kind)).post(`/${kind}s/dedupe-check`).send(body);

  test.each(["ap@", "ap@tot", "ap", "ap@total."])("a half-typed email (%s) does not hide the same registration number", async (email) => {
    const res = await ask({ name: "Total Energies", email, registrations: [{ kind: "NIU", number: "M012345678901A" }] });
    expect(res.status).toBe(200);
    expect(res.body.data.candidates).toEqual([expect.objectContaining({ id: "c-1", name: "Total Energies SA" })]);
    expect(res.body.data.candidates[0].reasons).not.toContain("Same email");
    expect(mockReport).not.toHaveBeenCalled();
  });

  test("a finished email is still compared, whatever its case and spaces", async () => {
    const res = await ask({ legal_name: "Total Energies", email: " AP@Total.cm " });
    expect(res.status).toBe(200);
    expect(res.body.data.candidates[0].reasons).toContain("Same email");
  });
});

test("saving a contact still asks for a real email address", () => {
  expect(partyCommon.contactCreate.safeParse({ name: "Ada", email: "ap@tot" }).success).toBe(false);
});
