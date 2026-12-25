/**
 * Print and Authenticate over HTTP, the same six calls for a staff chat
 * (smartcomm.routes.js) and a client's thread (portal_auth.routes.js). What
 * differs is handed in: which schema the conversation lives in, and how the
 * request proves the person is in it.
 */
"use strict";
const { asyncHandler } = require("../../utils/errors");
const { whileThere } = require("../../shared/http/send-pdf");
const { contentDisposition } = require("../../shared/http/content-disposition");
const service = require("./smartcomm.certificate.service");

const actor = (req) => req.user || { user_id: null };
const originOf = (req) => (req.get("host") ? `${req.protocol}://${req.get("host")}` : null);

/**
 * @param {object} o
 * @param {(req, fn) => Promise<any>} o.run     a connection on the conversation's own schema
 * @param {(req) => string} o.env               "live" or "sandbox", for the verify link
 * @param {(req, client) => Promise<object>} o.sourceFor  refuses somebody who is not in the conversation
 * @param {"CHAT"|"CLIENT"} o.surface
 */
function certificateHandlers({ run, env, sourceFor, surface }) {
  const read = (fn) => asyncHandler(async (req, res) =>
    res.json({ data: await run(req, async (c) => fn(c, await sourceFor(req, c), req)) }));
  return {
    messages: read((c, source, req) => service.day(c, source, req.query)),
    summary: read((c, source, req) => service.summary(c, source, req.query)),
    mine: read((c, source, req) => service.mine(c, source, actor(req))),
    issue: asyncHandler(async (req, res) => {
      // A person who closes the window while it prints leaves nothing behind.
      const data = await whileThere(req, res, (signal) => service.issue({
        db: (fn) => run(req, fn),
        sourceFor: (c) => sourceFor(req, c),
        body: req.body, actor: actor(req), slug: req.tenant.slug, origin: originOf(req), env: env(req), signal,
      }));
      if (data) res.status(201).json({ data });
    }),
    file: asyncHandler(async (req, res) => {
      const { buffer, filename } = await run(req, (c) => service.file(c, { id: req.params.id, surface, actor: actor(req) }));
      res.set("Content-Type", "application/pdf");
      res.set("Content-Disposition", contentDisposition(filename, { fallback: "certificate.pdf" }));
      res.set("Cache-Control", "private, no-store");
      res.send(buffer);
    }),
  };
}

module.exports = { certificateHandlers };
