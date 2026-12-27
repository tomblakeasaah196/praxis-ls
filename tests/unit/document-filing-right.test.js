"use strict";

/**
 * Who may attach a document (E2E-105): whoever may work on the record it goes to.
 *
 * An Operations Officer types what a file cost and was then refused the receipt
 * that proves it, because the upload asked for the vault's own right whatever
 * the document was. These cases go through the real route and the real
 * permission check, one person at a time; only the grants, the file and the
 * storing are stand-ins. The queries behind the rule run on a real database in
 * tests/integration/document-filing-right.test.js.
 */

// As server.js does: an async middleware's rejection reaches the error handler.
require("../../src/shared/http/async-safe");
const express = require("express");
const request = require("supertest");

jest.mock("sanitize-html", () => (html) => String(html || ""));
jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    const who = req.headers["x-test-user"];
    req.user = { user_id: who, role_ids: [who], is_ceo: who === "ceo" };
    next();
  },
}));

/** What each person holds, as the permission table says it. */
const mockGrants = {
  // As set on LIVE: works on files and on their costs, reads the vault.
  officer: { "MOD-29": { can_update: true }, "MOD-76": { can_update: true }, "MOD-64": { can_read: true } },
  costs: { "MOD-76": { can_update: true } },
  files: { "MOD-29": { can_update: true } },
  vault: { "MOD-64": { can_create: true } },
  reader: { "MOD-64": { can_read: true }, "MOD-29": { can_read: true }, "MOD-76": { can_read: true } },
};
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getGrants: async (_client, { role_ids: [who], module }) => [(mockGrants[who] || {})[module] || {}],
  getUserScopeClosure: async () => [],
}));

const repo = require("../../src/modules/vault/document_vault/document_vault.repo");
const service = require("../../src/modules/vault/document_vault/document_vault.service");
const { router } = require("../../src/modules/vault/document_vault/document_vault.routes");
const { gatesFrom } = require("../../src/shared/http/feature-modules");
const { errorHandler } = require("../../src/middleware/error-handler");

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FILE = uuid(1);
const CLIENT = uuid(2);
const OTHER_CLIENT = uuid(3);
const ORDER = uuid(4);
const ELSEWHERE = uuid(5);
const LISTED = { [uuid(6)]: "BL", [uuid(7)]: "PAYSLIP" };

const app = express();
app.use((req, _res, next) => {
  req.tenant = { slug: "acme" };
  req.tenantDb = (fn) => fn({});
  req.identityDb = (fn) => fn({});
  next();
});
app.use("/documents", router);
app.use(errorHandler);

beforeEach(() => {
  jest.spyOn(repo, "fileToAttachTo").mockImplementation(async (_c, id) => (id === FILE ? { dossier_id: FILE, client_id: CLIENT } : null));
  jest.spyOn(repo, "isPaperOfFile").mockImplementation(async (_c, { kind, id, dossierId }) => kind === "transit_order" && id === ORDER && dossierId === FILE);
  jest.spyOn(repo, "documentTypeCode").mockImplementation(async (_c, id) => LISTED[id] || null);
  jest.spyOn(service, "createDocument").mockResolvedValue({ doc_id: uuid(9) });
});
afterEach(() => jest.restoreAllMocks());

/** Attach a small PDF as `who`, saying `fields`: the status, and the code of a refusal. */
async function attach(who, fields) {
  const sent = Object.entries(fields).reduce(
    (r, [k, v]) => r.field(k, v),
    request(app).post("/documents").set("x-test-user", who),
  );
  const res = await sent.attach("file", Buffer.from("%PDF-1.7\n"), { filename: "receipt.pdf", contentType: "application/pdf" });
  return { status: res.status, code: res.body && res.body.error && res.body.error.code };
}
const DONE = { status: 201, code: undefined };
const REFUSED = { status: 403, code: "PERMISSION_DENIED" };

const receipt = { dossier_id: FILE, doc_type: "COST_PROOF" };
const billOfLading = { dossier_id: FILE, doc_type_ref_id: uuid(6), client_id: CLIENT, entity_ref: `dossier:${FILE}` };

describe("the receipt of a file's cost", () => {
  it.each(["officer", "costs", "vault", "ceo"])("is attached by whoever may record the cost: %s", async (who) => {
    expect(await attach(who, receipt)).toEqual(DONE);
    expect(service.createDocument).toHaveBeenCalledTimes(1);
  });

  it("is refused to somebody who works on the file and not on its costs", async () => {
    expect(await attach("files", receipt)).toEqual(REFUSED);
    expect(service.createDocument).not.toHaveBeenCalled();
  });

  it("on no file, or on one that does not exist, asks for the vault's own right", async () => {
    expect(await attach("officer", { doc_type: "COST_PROOF" })).toEqual(REFUSED);
    expect(await attach("officer", { ...receipt, dossier_id: ELSEWHERE })).toEqual(REFUSED);
    expect(await attach("vault", { doc_type: "COST_PROOF" })).toEqual(DONE);
  });
});

describe("a paper of the file", () => {
  it.each(["officer", "files", "vault", "ceo"])("is attached by whoever may work on the file: %s", async (who) => {
    expect(await attach(who, billOfLading)).toEqual(DONE);
  });

  it("is refused to somebody who only records its costs", async () => {
    expect(await attach("costs", billOfLading)).toEqual(REFUSED);
  });

  it("goes on the signed copy of that file's own transit order, never of another's", async () => {
    const signed = { dossier_id: FILE, doc_type: "TRANSIT_ORDER_SIGNED" };
    expect(await attach("files", { ...signed, entity_ref: `transit_order:${ORDER}` })).toEqual(DONE);
    expect(await attach("files", { ...signed, entity_ref: `transit_order:${ELSEWHERE}` })).toEqual(REFUSED);
  });

  it.each([
    ["another client's name on it", { client_id: OTHER_CLIENT }],
    ["another file's reference", { entity_ref: `dossier:${ELSEWHERE}` }],
    ["the reference of a record that is no paper of a file", { entity_ref: `employee:${ELSEWHERE}` }],
    ["a kind of document another module issues", { doc_type_ref_id: uuid(7) }],
    ["a department of the Library", { area: "hr" }],
    ["a title of the Library", { title: "Leave policy" }],
    ["a version of another document", { replaces_doc_id: ELSEWHERE }],
  ])("with %s, asks for the vault's own right", async (_what, more) => {
    jest.spyOn(service, "readerReach").mockResolvedValue({});
    jest.spyOn(service, "assertDocumentReach").mockResolvedValue({ doc_id: ELSEWHERE });
    jest.spyOn(service, "newVersionOf").mockResolvedValue({});
    expect(await attach("officer", { ...billOfLading, ...more })).toEqual(REFUSED);
    expect(service.createDocument).not.toHaveBeenCalled();
    expect(await attach("vault", { ...billOfLading, ...more })).toEqual(DONE);
  });
});

it("somebody who may only read is turned away before their file is looked at", async () => {
  expect(await attach("reader", receipt)).toEqual(REFUSED);
  expect(await attach("reader", billOfLading)).toEqual(REFUSED);
  expect(repo.fileToAttachTo).not.toHaveBeenCalled();
});

it("anything else still asks for the vault's own right", async () => {
  const policy = { title: "Leave policy", area: "hr" };
  expect(await attach("officer", policy)).toEqual(REFUSED);
  expect(await attach("vault", policy)).toEqual(DONE);
});

it("the route stays the vault's: it does not keep Operations or the costs switched on for a company that has them off", () => {
  expect([...gatesFrom([{ router, feature: null }]).keys()]).toEqual(["MOD-64"]);
});
