/**
 * The Help Center (doc/HELP_CENTER.md §9).
 *
 *   GET  /help                           contents, cut to the reader
 *   GET  /help/chapters/:slug            one chapter, cut to the reader; 404 when nothing is theirs
 *   GET  /help/for-screen?route=         the Help panel's For This Screen
 *   GET  /help/images/:chapter/:file     a picture, only if a part the reader keeps shows it
 *   POST /help/search                    sections and tasks, the words in the BODY
 *
 * SIGNED IN, NOT MODULE-GATED AT THE DOOR. Help is open to every signed-in
 * reader (the registry's `/help` is `module_key: null`), and what each reader
 * receives is cut below the door, section by section and step by step, by the
 * same grants the shell offers screens with (help.service.js).
 *
 * The search is a POST so the words never travel in an address the access log
 * keeps (§8.5). Rate limited per person, like ⌘K.
 *
 * SIBLING ROUTERS. The video library (Help Center PR 2) mounts its routes from
 * its own `help-video.routes.js`: every `help-*.routes.js` beside this file is
 * mounted below these routes, so neither PR edits the other's file (§12).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const express = require("express");
const { authMiddleware } = require("../../middleware/auth");
const { makeLimiter } = require("../../shared/http/rate-limit");
const controller = require("./help.controller");
const v = require("./help.validator");

const helpLimiter = makeLimiter({
  name: "help-search",
  windowMs: 60 * 1000,
  max: Number(process.env.RATE_LIMIT_HELP_PER_MIN || 120),
  keyGenerator: (req) => (req.user && req.user.user_id ? `help:${req.user.user_id}` : `ip:${req.ip}`),
});

const router = express.Router();
router.use(authMiddleware);
router.get("/", controller.contents);
router.get("/chapters/:slug", v.chapter, controller.chapter);
router.get("/for-screen", v.forScreen, controller.forScreen);
router.get("/images/:chapter/:file", v.image, controller.image);
router.post("/search", helpLimiter, v.search, controller.search);

for (const name of fs.readdirSync(__dirname).filter((n) => /^help-[a-z0-9-]+\.routes\.js$/.test(n)).sort()) {
  // dynamic require: a sibling routes file of this module (trusted, local)
  const sibling = require(path.join(__dirname, name));
  router.use(sibling.router || sibling);
}

module.exports = { basePath: "/help", feature: null, router };
