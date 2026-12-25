/**
 * My Notes: a private notebook for everyone who can sign in (migrations 15820
 * and 15830).
 *
 *   GET    /my-notes                 the list, a page at a time (q, view=trash)
 *   GET    /my-notes/starred-lines   every starred line, under its note
 *   GET    /my-notes/around          the record on screen, the meeting now, and the notes about them
 *   POST   /my-notes/transcribe      a recording into text; the recording is not kept
 *   GET    /my-notes/:id             one note
 *   PUT    /my-notes/:id             save it (the device makes the id)
 *   PUT    /my-notes/:id/star        star or unstar the note
 *   DELETE /my-notes/:id             into Recently Deleted
 *   POST   /my-notes/:id/restore     back out of it
 *   DELETE /my-notes/:id/for-good    erased now, from Recently Deleted only
 *   PUT    /my-notes/:id/reminder    ring at a time, or not at all
 *   GET    /my-notes/:id/tasks       the tasks its lines became, as they stand
 *   GET    /my-notes/:id/pdf         on the company's letterhead
 *   POST   /my-notes/:id/tidy        corrected and put in order by Praxis AI
 *   POST   /my-notes/:id/tidy/keep   the tidied words stay
 *   POST   /my-notes/:id/tidy/undo   what was typed comes back
 *
 * SIGNED IN, NOT PERMISSION-GATED, as /me/preferences and /my-signature are:
 * every note here is the caller's own, no route takes a person's id, and the
 * owner's decision is that everyone has it. An administrator has no route to
 * anybody else's notes, the CEO included.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { makeLimiter } = require("../../../shared/http/rate-limit");
const c = require("./notes.controller");
const v = require("./notes.validator");

const router = express.Router();
router.use(authMiddleware);

const MINUTE = 60 * 1000;
const byUser = (name) => (req) => `${name}:${(req.tenant && req.tenant.slug) || "-"}:${(req.user && req.user.user_id) || req.ip}`;
const tidyLimiter = makeLimiter({ name: "notes-tidy", max: 10, windowMs: MINUTE, keyGenerator: byUser("notes-tidy") });
const speechLimiter = makeLimiter({ name: "notes-speech", max: 20, windowMs: MINUTE, keyGenerator: byUser("notes-speech") });
const pdfLimiter = makeLimiter({ name: "notes-pdf", max: 12, windowMs: MINUTE, keyGenerator: byUser("notes-pdf") });

router.get("/", v.list, c.list);
router.get("/starred-lines", c.starredLines);
router.get("/around", v.around, c.around);
router.post("/transcribe", speechLimiter, v.speech, c.transcribe);
router.get("/:id", c.get);
router.put("/:id", v.save, c.save);
router.put("/:id/star", v.star, c.star);
router.delete("/:id", c.remove);
router.post("/:id/restore", c.restore);
router.delete("/:id/for-good", c.erase);
router.put("/:id/reminder", v.remind, c.remind);
router.get("/:id/tasks", c.tasks);
router.get("/:id/pdf", pdfLimiter, v.pdf, c.pdf);
router.post("/:id/tidy", tidyLimiter, v.tidy, c.tidy);
router.post("/:id/tidy/keep", c.keepTidy);
router.post("/:id/tidy/undo", c.putBack);

module.exports = { basePath: "/my-notes", feature: null, router };
