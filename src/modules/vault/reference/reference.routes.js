/**
 * The Learning library's routes (doc/DOCUMENT_LIBRARY.md §12). Two routers over
 * the same rules:
 *
 *   router          a company, at /api/tenant/reference. READING asks for a
 *                   sign-in and nothing else: everyone in the company reads
 *                   every reference document (owner, 29/12/2026). Adding one
 *                   of the company's own asks for the right to upload to the
 *                   Library (MOD-64 create). Changing, replacing, removing and
 *                   restoring one asks for that too, and to have added it
 *                   oneself; anybody's is for whoever approves (MOD-64 approve).
 *                   Deleting one for good asks for Full. Nothing here writes to
 *                   the shared texts: those routes do not exist for a company.
 *   platformRouter  our own staff, mounted by platform.routes.js at
 *                   /api/platform/reference-library behind reference.read and
 *                   reference.write.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireCap } = require("../../../middleware/platform-auth");
const { makeLimiter } = require("../../../shared/http/rate-limit");
const c = require("./reference.controller");
const v = require("./reference.validator");
const { PIECE_BYTES } = require("./reference.engine");

/** A piece is raw bytes: the JSON parser above passes an octet-stream body by untouched. */
const rawPiece = express.raw({ type: "application/octet-stream", limit: PIECE_BYTES + 1024 });

/** What each write takes from its request, in the order the service asks for it. */
const ARGS = {
  create: (req) => [req.body],
  change: (req) => [req.params.documentId, req.body],
  newEdition: (req) => [req.params.documentId],
  unpublish: (req) => [req.params.documentId],
  changeEdition: (req) => [req.params.editionId, req.body],
  dropDraft: (req) => [req.params.editionId],
  publish: (req) => [req.params.editionId, req.body],
  startUpload: (req) => [req.params.editionId, req.body],
  putPiece: (req) => [req.params.uploadId, req.params.n, req.body],
  finishUpload: (req) => [req.params.uploadId],
  changeFile: (req) => [req.params.fileId, req.body],
  removeFile: (req) => [req.params.fileId],
  readAgain: (req) => [req.params.fileId],
  setScan: (req) => [req.params.fileId, req.body],
};

/**
 * The writes both shelves have, on `r`, each behind `may` and answered by
 * `handler(name, args, status)`; `theirs` stands before every change to a document
 * that is already there.
 */
function mountWrites(r, base, may, handler, theirs = []) {
  const h = (name, status) => handler(name, ARGS[name], status);
  r.post(`${base}/`, may, v.create, h("create", 201));
  r.patch(`${base}/editions/:editionId`, may, v.editionId, theirs, v.edition, h("changeEdition"));
  r.delete(`${base}/editions/:editionId`, may, v.editionId, theirs, h("dropDraft"));
  r.post(`${base}/editions/:editionId/publish`, may, v.editionId, theirs, v.publish, h("publish"));
  r.post(`${base}/editions/:editionId/files`, may, v.editionId, theirs, v.startUpload, h("startUpload", 201));
  r.put(`${base}/uploads/:uploadId/pieces/:n`, may, v.piece, theirs, rawPiece, v.pieceBody, h("putPiece"));
  r.post(`${base}/uploads/:uploadId/finish`, may, v.uploadId, theirs, h("finishUpload"));
  r.patch(`${base}/files/:fileId`, may, v.fileId, theirs, v.file, h("changeFile"));
  r.delete(`${base}/files/:fileId`, may, v.fileId, theirs, h("removeFile"));
  r.post(`${base}/files/:fileId/read`, may, v.fileId, theirs, h("readAgain"));
  r.post(`${base}/files/:fileId/scan`, may, v.fileId, theirs, v.scan, h("setScan"));
  r.patch(`${base}/:documentId`, may, v.id, theirs, v.change, h("change"));
  r.post(`${base}/:documentId/editions`, may, v.id, theirs, h("newEdition", 201));
  r.post(`${base}/:documentId/unpublish`, may, v.id, theirs, h("unpublish"));
}

const router = express.Router();
router.use(authMiddleware);
const mayAdd = requirePermission("MOD-64", "create");
router.get("/", c.list);
router.get("/own/removed", mayAdd, c.removed);
router.get("/:scope/files/:fileId", v.fileInScope, v.asWhat, c.file);
router.get("/:scope/files/:fileId/map", v.fileInScope, c.pageMap);
router.get("/:scope/files/:fileId/pages/:page/words", v.pageInFile, c.wordsOn);
router.get("/:scope/files/:fileId/find", v.fileInScope, v.words, c.find);
// Where the reader stopped, theirs alone: one row per person, keyed on the caller.
router.get("/reading/:shelf/:itemId", v.reading, c.reading);
router.put("/reading/:shelf/:itemId", v.reading, v.stoppedAt, c.stoppedAt);
// Their coloured highlights, theirs alone in the same way.
router.post("/reading/:shelf/:itemId/highlights", v.reading, v.highlight, c.addHighlight);
router.patch("/reading/highlights/:highlightId", v.highlightId, v.recolour, c.recolour);
router.delete("/reading/highlights/:highlightId", v.highlightId, c.removeHighlight);
// Which page answers a question. It reads what they may all read, so a sign-in is enough; each one costs a vendor call.
router.post("/ask", makeLimiter({ name: "learning-ask", max: 20, windowMs: 60000, keyGenerator: (req) => `learning-ask:${req.tenant.slug}:${req.user.user_id}` }), v.ask, c.ask);
// Ask to Read (reference.asks.js): a manager asks their own people, whoever runs Training asks anybody, and each person answers for themselves.
router.get("/asks/people", c.asks.people);
router.get("/asks/to-read", c.asks.toRead);
router.get("/asks", v.aboutText, c.asks.asked);
router.post("/asks", v.askToRead, c.asks.ask);
router.get("/asks/:requestId", v.requestId, c.asks.open);
router.post("/asks/:requestId/read", v.requestId, c.asks.read);
router.post("/asks/:requestId/stop", v.requestId, c.asks.stop);
router.get("/own/:documentId/asked", mayAdd, v.id, c.asks.count);
router.get("/:scope/:documentId", v.inScope, c.get);
router.post("/own/from-document", mayAdd, v.fromDocument, c.fromDocument);
mountWrites(router, "/own", mayAdd, c.write, c.onlyTheirs);
router.delete("/own/:documentId", mayAdd, v.id, c.onlyTheirs, c.remove);
router.post("/own/:documentId/restore", mayAdd, v.id, c.onlyTheirs, c.restore);
router.delete("/own/:documentId/forever", requirePermission("MOD-64", "delete"), v.id, c.destroy);

const platformRouter = express.Router();
const read = requireCap("reference.read");
const manage = requireCap("reference.write");
platformRouter.get("/", read, c.staffList);
platformRouter.get("/files/:fileId", read, v.fileId, v.asWhat, c.staffFile);
platformRouter.get("/:documentId", read, v.id, c.staffGet);
mountWrites(platformRouter, "", manage, c.staff);
platformRouter.delete("/:documentId", manage, v.id, c.staff("remove", ARGS.newEdition));

module.exports = { basePath: "/reference", feature: null, router, platformRouter };
