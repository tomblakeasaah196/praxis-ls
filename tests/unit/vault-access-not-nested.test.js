"use strict";

/**
 * The document check reads the grants and the document ONE AFTER THE OTHER.
 *
 * `req.tenantDb` and `req.identityDb` share one pinned connection and re-pin
 * its search_path (middleware/tenant-context.js), so a nested pair hands both
 * callbacks the same client, pointed at LIVE. In TEST the document was looked
 * up on LIVE, was not found, `assertDocumentAccess` returned null, and the
 * middleware let the request through to a controller that read the file from
 * TEST: no record check for anyone who was not the CEO.
 *
 * The fake below models that pin: one client, whose schema is whichever call
 * is innermost, and the document exists only in TEST.
 */

// As server.js does: an async middleware's rejection reaches the error handler.
require("../../src/shared/http/async-safe");
const express = require("express");
const request = require("supertest");

jest.mock("sanitize-html", () => (html) => String(html || ""));
jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { user_id: "outsider", is_ceo: false };
    next();
  },
}));
jest.mock("../../src/middleware/rbac", () => ({
  requirePermission: () => (_req, _res, next) => next(),
  requireAnyPermission: () => (_req, _res, next) => next(),
}));

const repo = require("../../src/modules/vault/document_vault/document_vault.repo");
const library = require("../../src/modules/vault/document_vault/document_vault.library");
const service = require("../../src/modules/vault/document_vault/document_vault.service");
const { router } = require("../../src/modules/vault/document_vault/document_vault.routes");
const { errorHandler } = require("../../src/middleware/error-handler");

const DOC_ID = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";

function app() {
  const a = express();
  a.use((req, _res, next) => {
    // ONE client for both, re-pinned by whichever call is innermost, put back
    // when it ends: the shape of withPinned in tenant-context.js, in TEST.
    const client = { schema: null };
    const pinned = (schema) => async (fn) => {
      const outer = client.schema;
      client.schema = schema;
      try {
        return await fn(client);
      } finally {
        if (outer) client.schema = outer;
      }
    };
    req.tenantDb = pinned("sandbox");
    req.identityDb = pinned("live");
    next();
  });
  a.use("/documents", router);
  a.use(errorHandler);
  return a;
}

const seen = { grants: [], document: [] };
beforeEach(() => {
  seen.grants = [];
  seen.document = [];
  // The file is in the TEST vault only.
  jest.spyOn(repo, "get").mockImplementation(async (c) => {
    seen.document.push(c.schema);
    return c.schema === "sandbox" ? { doc_id: DOC_ID, doc_type: "EMPLOYMENT_CONTRACT" } : null;
  });
  jest.spyOn(library, "reachFor").mockImplementation(async (c) => {
    seen.grants.push(c.schema);
    return {};
  });
  jest.spyOn(repo, "isReadable").mockResolvedValue(false);
  jest.spyOn(service, "fetchBytes").mockResolvedValue({ doc: { doc_id: DOC_ID }, buffer: Buffer.from("x") });
});
afterEach(() => jest.restoreAllMocks());

test("in TEST a file the reader may not open is refused, not waved through", async () => {
  const res = await request(app()).get(`/documents/${DOC_ID}/download`);
  expect(res.status).toBe(403);
  expect(service.fetchBytes).not.toHaveBeenCalled();
  expect(seen.grants).toEqual(["live"]);
  expect(seen.document[0]).toBe("sandbox");
});
