"use strict";
/**
 * Audit E-01 (14/12/2026): removing a corporate entity's document on the
 * entity 360 deleted the record AND left its file nowhere to come back from,
 * while a client's or a supplier's document went to the Library Trash for 30
 * days. An entity document with a file now goes to the Trash the same way; a
 * paper-only one has nothing to keep and is deleted as before.
 */
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/modules/master/compliance/compliance.service", () => ({ sync: jest.fn(async () => {}) }));

const { mountEntityNested } = require("../../src/modules/master/_shared/nested");
const compliance = require("../../src/modules/master/compliance/compliance.service");
const { audit } = require("../../src/shared/events/emit");

/** A router that records every route, so the test drives the real handler. */
function fakeRouter() {
  const routes = [];
  const add = (method) => (path, ...handlers) => routes.push({ method, path, handlers });
  return { routes, get: add("get"), post: add("post"), patch: add("patch"), delete: add("delete") };
}

function fakeClient(row) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (text, params) => {
      calls.push({ text, params });
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/.test(text)) return { rows: [] };
      if (/^SELECT \* FROM entity_document/.test(text)) return { rows: row ? [row] : [] };
      if (/FROM app_user/.test(text)) return { rows: [{ user_id: "u-1" }] };
      if (/UPDATE document_vault/.test(text)) return { rows: [{ doc_id: row.vault_id }] };
      return { rows: [] };
    }),
  };
}

async function removeDocument(row) {
  const router = fakeRouter();
  mountEntityNested(router, { moduleKey: "MOD-01", parentTable: "corporate_entity", parentPk: "entity_id" });
  const route = router.routes.find((r) => r.method === "delete" && r.path === "/:id/documents/:childId");
  const handler = route.handlers[route.handlers.length - 1];
  const c = fakeClient(row);
  let body = null;
  const req = {
    params: { id: "e-1", childId: row.document_id },
    user: { user_id: "u-1" },
    tenantDb: (fn) => fn(c),
  };
  const res = { json: (b) => { body = b; return res; }, status: () => res };
  await new Promise((resolve, reject) => {
    const out = handler(req, res, (err) => (err ? reject(err) : resolve()));
    Promise.resolve(out).then(resolve, reject);
  });
  return { c, body };
}

beforeEach(() => jest.clearAllMocks());

test("an entity document with a file goes to the Library Trash, not away for good", async () => {
  const row = { document_id: "d-1", entity_id: "e-1", vault_id: "v-1", document_number: "DOC-1" };
  const { c, body } = await removeDocument(row);
  const trashed = c.calls.find((x) => /UPDATE document_vault/.test(x.text));
  expect(trashed).toBeTruthy();
  expect(trashed.text).toContain("trashed_at = now()");
  expect(JSON.parse(trashed.params[2])).toEqual({ kind: "entity", table: "entity_document", party_id: "e-1", row });
  expect(c.calls.some((x) => /DELETE FROM entity_document/.test(x.text))).toBe(true);
  expect(body.data).toEqual({ deleted: true, id: "d-1", trashed: true, vault_id: "v-1" });
  expect(audit).toHaveBeenCalledWith(c, expect.objectContaining({ action: "entity_document.trashed" }));
  // Entities have no compliance run to re-read.
  expect(compliance.sync).not.toHaveBeenCalled();
});

test("a paper-only entity document has no file to keep and is deleted as before", async () => {
  const row = { document_id: "d-2", entity_id: "e-1", vault_id: null };
  const { c, body } = await removeDocument(row);
  expect(c.calls.some((x) => /UPDATE document_vault/.test(x.text))).toBe(false);
  expect(body.data).toMatchObject({ deleted: true, trashed: false });
  expect(audit).toHaveBeenCalledWith(c, expect.objectContaining({ action: "entity_document.deleted" }));
});
