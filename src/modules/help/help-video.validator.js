"use strict";
/**
 * Input to the help video routes. The console is the only writer, and it is Praxis staff, but every
 * body is still checked: a slug, a revision and an upload are path parameters a URL can carry anything
 * in, and a piece's size is what keeps a file whole.
 */
const { z } = require("zod");
const { body, params, invalid } = require("../../shared/http/validate");
const { SLUG_RE } = require("@praxis/shared/guide/manifest");
const { KINDS, PIECE_BYTES } = require("./help-video.files");

const slug = z.string().regex(SLUG_RE).max(80);
const uuid = z.string().uuid();

const slugParams = params(z.object({ slug }).strict());
const readerPartParams = params(z.object({ slug, lang: z.enum(["en", "fr"]).optional() }).strict());
const revisionParams = params(z.object({ slug, revisionId: uuid }).strict());
const uploadParams = params(z.object({ slug, uploadId: uuid }).strict());
const pieceParams = params(z.object({ slug, uploadId: uuid, n: z.coerce.number().int().min(1).max(10000) }).strict());
const ticketParams = params(z.object({ slug, part: z.enum(["video", "captions-en", "captions-fr", "poster"]) }).strict());

const startUpload = body(
  z.object({
    kind: z.enum(Object.keys(KINDS)),
    bytes: z.number().int().positive(),
    // What the person dropped, for the audit only: the stored name is the manifest's.
    name: z.string().max(260).optional(),
  }).strict(),
);

const viewParams = params(z.object({ slug, viewId: uuid }).strict());

/** What the player has counted for one opening so far: seconds played, furthest point, ended. */
const viewProgress = body(
  z.object({
    watched: z.number().min(0).max(24 * 3600),
    furthest: z.number().min(0).max(24 * 3600),
    ended: z.boolean().optional(),
  }).strict(),
);

const setState = body(z.object({ state: z.enum(["draft", "published"]) }).strict());

/** A piece arrives as raw bytes, at most one piece long. */
function pieceBody(req, _res, next) {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return next(invalid("Send the piece as application/octet-stream."));
  if (req.body.length > PIECE_BYTES) return next(invalid(`A piece is at most ${PIECE_BYTES} bytes.`));
  return next();
}

module.exports = {
  slugParams,
  readerPartParams,
  revisionParams,
  uploadParams,
  pieceParams,
  ticketParams,
  viewParams,
  viewProgress,
  startUpload,
  setState,
  pieceBody,
};
