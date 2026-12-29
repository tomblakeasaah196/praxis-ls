"use strict";
/** Input to the Reference library, the same for the console and for a company. The bodies are shared with the screens (packages/shared). */
const { z } = require("zod");
const { reference: shared } = require("@praxis/shared");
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
  fromDocument: body(shared.fromDocument),
  pieceBody,
};
