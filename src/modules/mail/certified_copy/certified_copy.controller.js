// ai:none — a certified copy is evidence a named person takes out of the company in their own name; the assistant never issues, downloads or withdraws one (owner's answer 4: Export on Mail, recorded under the person's name).
// search:none — a copy is found from the conversation it was made from, or by the code printed on it.
"use strict";

const { asyncHandler } = require("../../../utils/errors");
const { contentDisposition } = require("../../../shared/http/content-disposition");
const service = require("./certified_copy.service");

const actor = (req) => req.user || { user_id: null };

/**
 * 202: the row exists and the PDF is on its way. The window asks again until
 * it is there.
 */
async function answerWhilePreparing(req, res, copy) {
  const id = copy.email_certified_copy_id;
  const slug = req.tenant && req.tenant.slug;
  await service.enqueue(req.tenant, id, {
    inline: () => service.prepare(id, { run: (fn) => req.identityDb(fn), slug }).catch(() => { /* @silent:reported prepare logged it and marked the copy as failed, which is what the window shows */ }),
  });
  res.status(202).json({ data: await req.identityDb((c) => service.get(c, req.params.id, id)) });
}

module.exports = {
  list: asyncHandler(async (req, res) => {
    res.json({ data: await req.identityDb((c) => service.list(c, req.params.id)) });
  }),

  /**
   * `req.mailThread` was put there by requireVisibleThread, which has already
   * refused a conversation this person cannot read.
   */
  issue: asyncHandler(async (req, res) => {
    await answerWhilePreparing(req, res, await req.identityDb((c) => service.request(c, {
      thread: req.mailThread, messageIds: req.body.message_ids, language: req.body.language, actor: actor(req),
    })));
  }),

  retry: asyncHandler(async (req, res) => {
    await answerWhilePreparing(req, res, await req.identityDb((c) => service.retry(c, req.params.id, req.params.copyId, actor(req))));
  }),

  download: asyncHandler(async (req, res) => {
    const { buffer, filename } = await req.identityDb((c) => service.download(c, req.params.id, req.params.copyId, actor(req)));
    res.set("Content-Type", "application/pdf");
    res.set("Content-Disposition", contentDisposition(filename, { fallback: "certified-copy.pdf" }));
    res.set("Cache-Control", "private, no-store");
    res.send(buffer);
  }),

  withdraw: asyncHandler(async (req, res) => {
    res.json({
      data: await req.identityDb((c) => service.withdraw(c, req.params.id, req.params.copyId, { reason: req.body.reason, actor: actor(req) })),
    });
  }),
};
