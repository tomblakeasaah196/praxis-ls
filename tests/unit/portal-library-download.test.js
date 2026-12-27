"use strict";
/**
 * A document of the client's Library, downloaded: the file's own bytes and kind.
 * The bytes were sent wrapped in the vault's own record (its storage path among it),
 * so every download was a "PDF" nothing could open.
 */
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const repo = require("../../src/modules/portal/portal.repo");
const portal = require("../../src/modules/portal/portal.service");
const controller = require("../../src/modules/portal/portal.controller");

const buffer = Buffer.from("bytes");

test("is its bytes, with its own kind, and nothing of the vault's record", async () => {
  jest.spyOn(vault, "fetchBytes").mockResolvedValue({ doc: { doc_id: "v-1", storage_path: "acme/vault/declaration.png" }, buffer });
  const owned = jest.spyOn(repo, "clientDocument").mockResolvedValue({ doc_id: "v-1", original_name: "declaration.png" });
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k] = v; }, send: jest.fn() };
  const req = { params: { id: "v-1" }, portal: { grant: { client_id: "c-1" }, clientId: "c-1" }, query: {}, tenantDb: (fn) => fn({}) };
  await portal.clientDocumentDownload({}, { clientId: "c-1", docId: "v-1" }).then((out) => expect(out.buffer).toBe(buffer));
  await controller.clientDocumentDownload(req, res, (err) => { throw err; });
  expect(owned).toHaveBeenLastCalledWith({}, "c-1", "v-1");
  expect(res.send).toHaveBeenCalledWith(buffer);
  expect(headers).toMatchObject({ "Content-Type": "image/png", "Content-Disposition": 'attachment; filename="declaration.png"' });
});
