// search:none: help videos are found through the Help Center's own search (doc/HELP_CENTER.md §8, PR 3), which filters each reader's moments itself, not through a record provider.
// ai:none: Praxis AI reaches videos through search_help in help.ai.js (Help Center PR 3); this module only serves and uploads the files.
"use strict";
/**
 * Help videos over HTTP (doc/HELP_CENTER.md §7, §9). Three audiences:
 *
 *   readers   GET /api/tenant/help/videos, /:slug (the player's manifest), and /:slug/stream,
 *             /captions/:lang, /poster with their own sign-in (the gate answers 403); POST
 *             /:slug/views and PATCH /:slug/views/:viewId record what they watch, and GET
 *             /:slug/viewers (MOD-81 view) lists who watched it;
 *   anyone holding a ticket   GET /api/help-media/:slug/:part?ticket= (what the <video> element
 *             loads: it cannot send a header), host-independent so the console's preview uses it too;
 *   Praxis staff   /api/platform/help-videos/… (list, upload in pieces, publish, remove, preview).
 *
 * Every byte goes through `sendPart`, which answers HTTP Range requests (206, and 416 for a range
 * outside the file) so the player can seek, and never reads more than one slice of storage at a time.
 */
const { pipeline } = require("node:stream/promises");
const { asyncHandler, AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const storage = require("../../services/storage.service");
const service = require("./help-video.service");
const permission = require("../security/permission/permission.service");
const views = require("./help-video-views.service");

/** At most this much per 206: a seek fetches a slice, not the rest of a 100 MB file. */
const SLICE = 8 * 1024 * 1024;

/**
 * The byte range a Range header asks for, clamped to `size`. `null` for no (or an unusable) header,
 * which is answered with the whole file; `"unsatisfiable"` for a range outside it.
 */
function rangeOf(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  // Several ranges in one request ("bytes=0-1,5-9") are legal and rare; answering the whole file is too.
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start;
  let end;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || end < start) return "unsatisfiable";
  return { start, end: Math.min(end, start + SLICE - 1) };
}

/** Send a stored part: the whole of it, or the slice a Range asks for. */
async function sendPart(req, res, part) {
  const size = part.size;
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Type", part.type);
  res.setHeader("X-Content-Type-Options", "nosniff");
  // A ticket's address is per revision and per reader: a private cache may keep it, nothing shared may.
  res.setHeader("Cache-Control", "private, max-age=3600");
  const range = rangeOf(req.headers.range, size);
  if (range === "unsatisfiable") {
    res.setHeader("Content-Range", `bytes */${size}`);
    res.status(416).end();
    return;
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  if (range) {
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  res.setHeader("Content-Length", String(end - start + 1));
  if (req.method === "HEAD") return void res.end();
  const body = await storage.getRange(part.key, start, end);
  try {
    if (Buffer.isBuffer(body)) res.end(body);
    else await pipeline(body, res);
  } catch (err) {
    // A viewer who seeks closes the request mid-slice: that is how a player works, not a fault.
    if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") logger.warn({ err, key: part.key }, "[help-video] stream ended early");
  }
}

/** The reader's navigation access, read once per request (the same answer the shell is given). */
async function readerAccess(req) {
  if (!req._helpAccess) req._helpAccess = await req.identityDb((c) => permission.navAccess(c, req.user));
  return req._helpAccess;
}

const PARTS = { "captions/en": "captions-en", "captions/fr": "captions-fr" };

/* ── readers ── */

/** This reader's Watched and Finished marks. The library without them is still the library. */
async function readerMarks(req) {
  try {
    return await req.identityDb((c) => views.marksFor(c, req.user.user_id));
  } catch (err) {
    // taxonomy: degraded-optional: the cards show no mark, and the videos still play.
    logger.warn({ err }, "[help-video] watched marks unreadable");
    return new Map();
  }
}

const library = asyncHandler(async (req, res) => {
  const [access, marks] = await Promise.all([readerAccess(req), readerMarks(req)]);
  res.json({ data: await service.library(access, req.user.user_id, marks) });
});

/* ── who watched (help-video-views.service.js) ── */

const openView = asyncHandler(async (req, res) => {
  const access = await readerAccess(req);
  res.status(201).json({ data: await req.identityDb((c) => views.open(c, access, req.params.slug, req.user.user_id)) });
});

const viewProgress = asyncHandler(async (req, res) => {
  res.json({ data: await req.identityDb((c) => views.progress(c, req.params.slug, req.params.viewId, req.user.user_id, req.body)) });
});

const viewers = asyncHandler(async (req, res) => {
  res.json({ data: await req.identityDb((c) => views.viewers(c, req.params.slug, (person) => permission.navAccess(c, person))) });
});

const video = asyncHandler(async (req, res) => {
  res.json({ data: await service.readerVideo(await readerAccess(req), req.params.slug, req.user.user_id) });
});

/** /stream, /captions/:lang and /poster with the reader's own sign-in. */
const readerMedia = (which) =>
  asyncHandler(async (req, res) => {
    let part = which;
    if (which === "captions") {
      part = PARTS[`captions/${req.params.lang}`];
      if (!part) throw new AppError("HELP_VIDEO_NOT_FOUND", "There is no such video.", 404);
    }
    await sendPart(req, res, await service.readerPart(await readerAccess(req), req.params.slug, part));
  });

/* ── a ticket ── */

const ticketMedia = asyncHandler(async (req, res) => {
  const part = String(req.params.part || "");
  if (!["video", "captions-en", "captions-fr", "poster"].includes(part)) throw new AppError("HELP_VIDEO_NOT_FOUND", "There is no such video.", 404);
  await sendPart(req, res, await service.ticketPart(req.query.ticket, req.params.slug, part));
});

/* ── Praxis staff ── */

const actor = (req) => req.platformUser;

const staffList = asyncHandler(async (_req, res) => res.json({ data: await service.list() }));
const staffFolders = asyncHandler(async (_req, res) => res.json({ data: await service.consoleFolders() }));
const staffStartRevision = asyncHandler(async (req, res) => res.status(201).json({ data: await service.startRevision(req.params.slug, actor(req)) }));
const staffStartUpload = asyncHandler(async (req, res) =>
  res.status(201).json({ data: await service.startUpload(req.params.slug, req.params.revisionId, req.body, actor(req)) }));
const staffPiece = asyncHandler(async (req, res) =>
  res.json({ data: await service.putPiece(req.params.slug, req.params.uploadId, Number(req.params.n), req.body) }));
const staffFinishUpload = asyncHandler(async (req, res) => res.json({ data: await service.finishUpload(req.params.slug, req.params.uploadId) }));
const staffFinishRevision = asyncHandler(async (req, res) =>
  res.json({ data: await service.finishRevision(req.params.slug, req.params.revisionId, actor(req)) }));
const staffSetState = asyncHandler(async (req, res) => res.json({ data: await service.setState(req.params.slug, req.body.state, actor(req)) }));
const staffRemove = asyncHandler(async (req, res) => res.json({ data: await service.remove(req.params.slug, actor(req)) }));
const staffPreview = asyncHandler(async (req, res) => res.json({ data: await service.preview(req.params.slug, actor(req)) }));

module.exports = {
  rangeOf,
  sendPart,
  library,
  video,
  openView,
  viewProgress,
  viewers,
  readerMedia,
  ticketMedia,
  staffList,
  staffFolders,
  staffStartRevision,
  staffStartUpload,
  staffPiece,
  staffFinishUpload,
  staffFinishRevision,
  staffSetState,
  staffRemove,
  staffPreview,
};
