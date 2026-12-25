/**
 * My Notes: a private notebook for everyone who can sign in (migration 15820).
 *
 *   GET    /my-notes                 the list, a page at a time (q, view=trash)
 *   GET    /my-notes/starred-lines   every starred line, under its note
 *   GET    /my-notes/:id             one note
 *   PUT    /my-notes/:id             save it (the device makes the id)
 *   PUT    /my-notes/:id/star        star or unstar the note
 *   DELETE /my-notes/:id             into Recently Deleted
 *   POST   /my-notes/:id/restore     back out of it
 *   DELETE /my-notes/:id/for-good    erased now, from Recently Deleted only
 *
 * SIGNED IN, NOT PERMISSION-GATED, as /me/preferences and /my-signature are:
 * every note here is the caller's own, no route takes a person's id, and the
 * owner's decision is that everyone has it. An administrator has no route to
 * anybody else's notes, the CEO included.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const c = require("./notes.controller");
const v = require("./notes.validator");

const router = express.Router();
router.use(authMiddleware);

router.get("/", v.list, c.list);
router.get("/starred-lines", c.starredLines);
router.get("/:id", c.get);
router.put("/:id", v.save, c.save);
router.put("/:id/star", v.star, c.star);
router.delete("/:id", c.remove);
router.post("/:id/restore", c.restore);
router.delete("/:id/for-good", c.erase);

module.exports = { basePath: "/my-notes", feature: null, router };
