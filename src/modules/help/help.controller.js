// ai:none until Help Center PR 3, which adds help.ai.js (search_help) once the meaning search and the cited answer exist (doc/HELP_CENTER.md §10).
/**
 * The Help Center's API (doc/HELP_CENTER.md §9). Every answer is cut to the
 * reader before it is sent: the reader is `navAccess()`, the answer the shell's
 * ribbon is built from, so the guide describes exactly the screens and buttons
 * this person is offered.
 */
"use strict";
const service = require("./help.service");
const permission = require("../security/permission/permission.service");
const { asyncHandler, AppError } = require("../../utils/errors");

/** The reader of this request. Grants are identity data, so the identity connection. */
async function readerOf(req) {
  const access = await req.identityDb((c) => permission.navAccess(c, req.user));
  return service.readerFor(access);
}

const NOT_FOUND = () => new AppError("NOT_FOUND", "Help page not found", 404);

module.exports = {
  contents: asyncHandler(async (req, res) => {
    res.json({ data: service.contents(await readerOf(req)) });
  }),

  chapter: asyncHandler(async (req, res) => {
    // Nothing of it is theirs and it does not exist are the same answer: a
    // reader learns nothing about a chapter they may not read.
    const data = service.chapter(req.helpParams.slug, await readerOf(req));
    if (!data) throw NOT_FOUND();
    res.json({ data });
  }),

  forScreen: asyncHandler(async (req, res) => {
    res.json({ data: service.forScreen(req.helpQuery.route, await readerOf(req)) });
  }),

  search: asyncHandler(async (req, res) => {
    // The words came in the body and go nowhere else: not a log line, not a
    // table (§8.5).
    res.json({ data: service.search(req.helpSearch, await readerOf(req)) });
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
