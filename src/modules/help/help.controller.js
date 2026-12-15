/**
 * The Help Center's API (doc/HELP_CENTER.md §9). Every answer is cut to the
 * reader before it is sent: the reader is `navAccess()`, the answer the shell's
 * ribbon is built from, so the guide describes exactly the screens and buttons
 * this person is offered, and the moments come only from videos they may see.
 */
"use strict";
const service = require("./help.service");
const answers = require("./help-answer");
const permission = require("../security/permission/permission.service");
const { asyncHandler, AppError } = require("../../utils/errors");

/** The reader of this request. Grants are identity data, so the identity connection. */
async function readerOf(req) {
  if (!req._helpReader) {
    const access = await req.identityDb((c) => permission.navAccess(c, req.user));
    req._helpReader = await service.readerOf(access);
  }
  return req._helpReader;
}

/** The tenant and environment, so what AI adds is read once per tenant every half minute. */
const tenantKey = (req) => `${(req.tenant && (req.tenant.tenant_id || req.tenant.slug)) || "?"}:${req.env || "live"}`;

/**
 * What AI adds for this tenant now ({ ask, meaning }). Without a tenant
 * connection (a test mounting the router bare) it is off, never an error.
 */
async function aiOf(req) {
  if (typeof req.tenantDb !== "function") return { ask: false, meaning: false };
  return req.tenantDb((c) => answers.aiFor(c, tenantKey(req)));
}

const NOT_FOUND = () => new AppError("NOT_FOUND", "Help page not found", 404);

module.exports = {
  contents: asyncHandler(async (req, res) => {
    res.json({ data: service.contents(await readerOf(req), await aiOf(req), req.helpQuery && req.helpQuery.lang) });
  }),

  chapter: asyncHandler(async (req, res) => {
    // Nothing of it is theirs and it does not exist are the same answer: a
    // reader learns nothing about a chapter they may not read.
    const data = service.chapter(req.helpParams.slug, await readerOf(req), req.helpQuery && req.helpQuery.lang);
    if (!data) throw NOT_FOUND();
    res.json({ data });
  }),

  forScreen: asyncHandler(async (req, res) => {
    res.json({ data: service.forScreen(req.helpQuery.route, await readerOf(req), req.helpQuery.lang) });
  }),

  search: asyncHandler(async (req, res) => {
    // The words came in the body and go nowhere else: not a log line, not a
    // table (§8.5). The meaning takes part only with AI on for the tenant.
    const ai = await aiOf(req);
    res.json({ data: await service.search(req.helpSearch, await readerOf(req), { meaning: ai.meaning }) });
  }),

  answer: asyncHandler(async (req, res) => {
    // The question too: in the body, to the model, and nowhere else (§8.5).
    const reader = await readerOf(req);
    const data =
      typeof req.tenantDb === "function"
        ? await req.tenantDb((c) =>
            answers.answer(req.helpAnswer.q, reader, { client: c, user: req.user, key: tenantKey(req), lang: req.helpAnswer.lang }),
          )
        : { answer: null };
    res.json({ data });
  }),

  image: asyncHandler(async (req, res, next) => {
    const { chapter, file } = req.helpParams;
    const full = service.picture(chapter, file, await readerOf(req));
    if (!full) throw NOT_FOUND();
    // Private: a picture is served to a signed-in reader only, never from a
    // shared cache or a CDN (§6.3). A release replaces it, so an hour is safe.
    res.sendFile(full, { dotfiles: "deny", headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=3600" } }, (err) => {
      if (err && !res.headersSent) next(NOT_FOUND());
    });
  }),
};
