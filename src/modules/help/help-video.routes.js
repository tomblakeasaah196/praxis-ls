"use strict";
/**
 * The help video library's routes (doc/HELP_CENTER.md §7, §9). One file, three routers:
 *
 *   router          readers, mounted by the module loader at /api/tenant/help/videos (a PART of the
 *                   help module, mounted before help.routes.js; see module-loader.js);
 *   platformRouter  Praxis staff, mounted by platform.routes.js at /api/platform/help-videos, after
 *                   platformAuth, every route behind help.read or help.write;
 *   mediaRouter     the bytes a <video>, <track> or <img> loads with a ticket, mounted at
 *                   /api/help-media by src/routes/index.js: host-independent, because the console's
 *                   preview is on the admin host and the reader's player on the tenant's.
 */
const express = require("express");
const { authMiddleware } = require("../../middleware/auth");
const { requireCap } = require("../../middleware/platform-auth");
const c = require("./help-video.controller");
const v = require("./help-video.validator");
const { PIECE_BYTES } = require("./help-video.files");

/* ── readers ── */
const router = express.Router();
router.use(authMiddleware);
router.get("/", c.library);
router.get("/:slug", v.slugParams, c.video);
router.get("/:slug/stream", v.slugParams, c.readerMedia("video"));
router.get("/:slug/captions/:lang", v.readerPartParams, c.readerMedia("captions"));
router.get("/:slug/poster", v.slugParams, c.readerMedia("poster"));

/* ── Praxis staff ── */
const platformRouter = express.Router();
const read = requireCap("help.read");
const write = requireCap("help.write");
// A piece is raw bytes: the JSON parser above passes an octet-stream body by untouched.
const rawPiece = express.raw({ type: "application/octet-stream", limit: PIECE_BYTES + 1024 });
platformRouter.get("/", read, c.staffList);
platformRouter.get("/:slug/preview", read, v.slugParams, c.staffPreview);
platformRouter.post("/:slug/revisions", write, v.slugParams, c.staffStartRevision);
platformRouter.post("/:slug/revisions/:revisionId/uploads", write, v.revisionParams, v.startUpload, c.staffStartUpload);
platformRouter.post("/:slug/revisions/:revisionId/finish", write, v.revisionParams, c.staffFinishRevision);
platformRouter.put("/:slug/uploads/:uploadId/pieces/:n", write, v.pieceParams, rawPiece, v.pieceBody, c.staffPiece);
platformRouter.post("/:slug/uploads/:uploadId/finish", write, v.uploadParams, c.staffFinishUpload);
platformRouter.patch("/:slug", write, v.slugParams, v.setState, c.staffSetState);
platformRouter.delete("/:slug", write, v.slugParams, c.staffRemove);

/* ── a ticket's bytes ── */
const mediaRouter = express.Router();
mediaRouter.get("/:slug/:part", v.ticketParams, c.ticketMedia);

module.exports = { basePath: "/help/videos", feature: null, idParam: "text", router, platformRouter, mediaRouter };
