"use strict";
/**
 * The help video library's routes (doc/HELP_CENTER.md §7, §9). One file, three routers:
 *
 *   router          readers, at /api/tenant/help/videos: help.routes.js mounts every sibling
 *                   help-*.routes.js below its own routes, after it has authenticated the reader,
 *                   so this router answers under /videos and does not authenticate again;
 *   platformRouter  Praxis staff, mounted by platform.routes.js at /api/platform/help-videos, after
 *                   platformAuth, every route behind help.read or help.write;
 *   mediaRouter     the bytes a <video>, <track> or <img> loads with a ticket, mounted at
 *                   /api/help-media by src/routes/index.js: host-independent, because the console's
 *                   preview is on the admin host and the reader's player on the tenant's.
 */
const express = require("express");
const { requireCap } = require("../../middleware/platform-auth");
const { requirePermission } = require("../../middleware/rbac");
const c = require("./help-video.controller");
const v = require("./help-video.validator");
const { PIECE_BYTES } = require("./help-video.files");

/* ── readers (signed in by help.routes.js) ── */
const videos = express.Router();
videos.get("/", c.library);
videos.get("/:slug", v.slugParams, c.video);
videos.get("/:slug/stream", v.slugParams, c.readerMedia("video"));
videos.get("/:slug/captions/:lang", v.readerPartParams, c.readerMedia("captions"));
videos.get("/:slug/poster", v.slugParams, c.readerMedia("poster"));
// Who watched (help-video-views.service.js). Recording is every reader's own; the list is MOD-81.
videos.post("/:slug/views", v.slugParams, c.openView);
videos.patch("/:slug/views/:viewId", v.viewParams, v.viewProgress, c.viewProgress);
videos.get("/:slug/viewers", requirePermission("MOD-81", "view"), v.slugParams, c.viewers);
const router = express.Router();
router.use("/videos", videos);

/* ── Praxis staff ── */
const platformRouter = express.Router();
const read = requireCap("help.read");
const write = requireCap("help.write");
// A piece is raw bytes: the JSON parser above passes an octet-stream body by untouched.
const rawPiece = express.raw({ type: "application/octet-stream", limit: PIECE_BYTES + 1024 });
platformRouter.get("/", read, c.staffList);
// The folders, empty ones included (doc/HELP_CENTER.md §7.5). A slug is lowercase words and dashes, and
// no GET answers a bare slug here, so "folders" names no video.
platformRouter.get("/folders", read, c.staffFolders);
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

module.exports = { router, platformRouter, mediaRouter };
