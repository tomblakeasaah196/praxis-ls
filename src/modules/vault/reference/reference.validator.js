"use strict";
/** Input to the Learning library, the same for the console and for a company. The bodies are shared with the screens (packages/shared). */
const { z } = require("zod");
const { reference: shared, findWords } = require("@praxis/shared");
const { body, params, query, invalid } = require("../../../shared/http/validate");
const { PIECE_BYTES } = require("./reference.engine");

const uuid = z.string().guid();
const scope = z.enum(["included", "own"]);

/** A piece arrives as raw bytes, at most one piece long. */
function pieceBody(req, _res, next) {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return next(invalid("Send the piece as application/octet-stream."));
  if (req.body.length > PIECE_BYTES) return next(invalid(`A piece is at most ${PIECE_BYTES} bytes.`));
  return next();
}

module.exports = {
  id: params(z.object({ documentId: uuid }).strict()),
  inScope: params(z.object({ scope, documentId: uuid }).strict()),
  fileInScope: params(z.object({ scope, fileId: uuid }).strict()),
  pageInFile: params(z.object({ scope, fileId: uuid, page: z.coerce.number().int().min(1).max(20000) }).strict()),
  // `vault`: any PDF of the Library, which the same reader opens.
  reading: params(z.object({ shelf: z.enum(["included", "own", "vault"]), itemId: uuid }).strict()),
  stoppedAt: body(z.object({ page: z.number().int().min(1).max(20000) }).strict()),
  highlight: body(shared.highlight),
  highlightId: params(z.object({ highlightId: uuid }).strict()),
  recolour: body(shared.recolour),
  ask: body(shared.ask),
  askToRead: body(shared.askToRead),
  aboutText: query(z.object({ scope: scope.optional(), document_id: uuid.optional() }).strict()),
  requestId: params(z.object({ requestId: uuid }).strict()),
  publish: body(shared.publish),
  words: query(z.object({ q: z.string().trim().min(1).max(findWords.MAX_QUERY) }).strict()),
  editionId: params(z.object({ editionId: uuid }).strict()),
  fileId: params(z.object({ fileId: uuid }).strict()),
  uploadId: params(z.object({ uploadId: uuid }).strict()),
  piece: params(z.object({ uploadId: uuid, n: z.coerce.number().int().min(1).max(1000) }).strict()),
  asWhat: query(z.object({ as: z.enum(["download"]).optional() }).strict()),
  create: body(shared.create),
  change: body(shared.change),
  edition: body(shared.edition),
  startUpload: body(shared.startUpload),
  file: body(shared.file),
  scan: body(shared.scan),
  fromDocument: body(shared.fromDocument),
  pieceBody,
};
