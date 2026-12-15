/**
 * The Help Center (doc/HELP_CENTER.md §9).
 *
 *   GET  /help?lang=                     contents, cut to the reader, in their language
 *   GET  /help/chapters/:slug            one chapter, cut to the reader; 404 when nothing is theirs
 *   GET  /help/for-screen?route=         the Help panel's For This Screen
 *   GET  /help/images/:chapter/:file     a picture, only if a part the reader keeps shows it
 *   POST /help/search                    sections, tasks and video moments, the words in the BODY
 *   POST /help/answer                    the cited answer (§8.4), the question in the BODY
 *
 * SIGNED IN, NOT MODULE-GATED AT THE DOOR. Help is open to every signed-in
 * reader (the registry's `/help` is `module_key: null`), and what each reader
 * receives is cut below the door, section by section and step by step, by the
 * same grants the shell offers screens with (help.service.js).
 *
 * The search and the answer are POSTs so the words never travel in an address
 * the access log keeps (§8.5). The search is rate limited per person like ⌘K;
 * the answer like Praxis AI's questions, since each one is a model call.
 *
 * Ask is open to every signed-in reader whose organisation has AI on and budget
 * left (decision 23), not only to roles holding Praxis AI: the gate is inside
 * (help-answer.js), and an organisation without AI gets `answer: null`, never a
 * refusal.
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

const answerLimiter = makeLimiter({
  name: "help-answer",
  windowMs: 60 * 1000,
  max: Number(process.env.RATE_LIMIT_HELP_ANSWER_PER_MIN || 20),
  keyGenerator: (req) => (req.user && req.user.user_id ? `help-answer:${req.user.user_id}` : `ip:${req.ip}`),
});

const router = express.Router();
router.use(authMiddleware);
router.get("/", v.contents, controller.contents);
router.get("/chapters/:slug", v.chapter, v.chapterQuery, controller.chapter);
router.get("/for-screen", v.forScreen, controller.forScreen);
router.get("/images/:chapter/:file", v.image, controller.image);
router.post("/search", helpLimiter, v.search, controller.search);
router.post("/answer", answerLimiter, v.answer, controller.answer);

for (const name of fs.readdirSync(__dirname).filter((n) => /^help-[a-z0-9-]+\.routes\.js$/.test(n)).sort()) {
  // dynamic require: a sibling routes file of this module (trusted, local)
  const sibling = require(path.join(__dirname, name));
  router.use(sibling.router || sibling);
}

module.exports = { basePath: "/help", feature: null, router };
