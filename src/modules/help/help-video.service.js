"use strict";
/**
 * The Help Center's video library (doc/HELP_CENTER.md §7): Praxis staff upload a video's four files
 * once in the platform console; every tenant's readers stream the same files through the API, after a
 * check that they may see the video.
 *
 * THE STATES a slug is in, as the console names them (§7.1):
 *   none       No File: the release ships its manifest, nothing has been uploaded.
 *   draft      Draft: a checked file is in, readers do not see it yet.
 *   published  Published: readers who may see it do.
 *   stale      Needs New File: the release changed the manifest's length, so a cue would point at the
 *              wrong second; hidden from readers until a file of the new length is uploaded.
 *   orphan     Not In This Release: files are stored for a slug the release no longer ships.
 *
 * A NEW UPLOAD of a slug is a new revision. Its four files go up in pieces, each is checked on what it
 * contains, then the video's length is checked against the manifest; only then does the revision
 * become current, in one transaction, and the files before it are removed. A published slug stays
 * published, so readers get the new file at once: same link, same place in search (JBS Praxis,
 * 07/12/2026: a replacement goes live once checked).
 */
const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const storage = require("../../services/storage.service");
const { lengthMatches, formatMoment } = require("@praxis/shared/guide/manifest");
const repo = require("./help-video.repo");
const manifests = require("./help-video.manifests");
const files = require("./help-video.files");
const access = require("./help-access");
const tickets = require("./help-video.tickets");
const folders = require("@praxis/shared/guide/folders");
const catalogueRepo = require("../catalogue/catalogue.repo");

/**
 * Each video's modules (folders.js): read from the guide, which help.service loads. Required when
 * asked, not at the top, because help.service requires this file.
 */
const modulesBySlug = () => require("./help.service").videoModules();

const KIND_NAMES = Object.keys(files.KINDS);
/** Unfinished pieces are removed after a day (§7.1). */
const PURGE_HOURS = 24;

const notFound = () => new AppError("HELP_VIDEO_NOT_FOUND", "There is no such video.", 404);

function manifestOr404(slug) {
  const m = manifests.get(slug);
  if (!m) throw new AppError("HELP_VIDEO_NOT_SHIPPED", "This release ships no video by that name.", 404);
  return m;
}

/** The state of a slug, from its manifest (or none) and its row (or none). */
function stateOf(manifest, row) {
  if (!manifest) return "orphan";
  if (!row || !row.current || !row.current.complete_at) return "none";
  if (!lengthMatches(manifest, (row.current.duration_ms || 0) / 1000)) return "stale";
  return row.state === "published" ? "published" : "draft";
}

/** What the media route serves for each part of a revision. */
function partsOf(rev) {
  return {
    video: { key: rev.video_key, size: Number(rev.video_bytes), type: files.KINDS.video.type },
    "captions-en": { key: rev.captions_en_key, size: Number(rev.captions_en_bytes), type: files.KINDS.captions_en.type },
    "captions-fr": { key: rev.captions_fr_key, size: Number(rev.captions_fr_bytes), type: files.KINDS.captions_fr.type },
    poster: { key: rev.poster_key, size: Number(rev.poster_bytes), type: rev.poster_type || "image/jpeg" },
  };
}

/** Addresses for the four parts of a revision, each carrying a ticket. */
function mediaUrls(slug, revisionId, viewer, subject) {
  const t = encodeURIComponent(tickets.issue({ slug, revisionId, viewer, subject }));
  const at = (part) => `/api/help-media/${encodeURIComponent(slug)}/${part}?ticket=${t}`;
  return { video: at("video"), captions: { en: at("captions-en"), fr: at("captions-fr") }, poster: at("poster"), expires_in: tickets.TTL_SECONDS };
}

/** Remove a revision's stored files. A file already gone is not an error: removing is the goal. */
async function removeFiles(rev) {
  for (const key of [rev.video_key, rev.captions_en_key, rev.captions_fr_key, rev.poster_key].filter(Boolean)) {
    await storage.delete(key).catch((err) => {
      if (!(err && (err.code === "ENOENT" || err.name === "NoSuchKey"))) logger.warn({ err, key }, "[help-video] could not remove a file");
    });
  }
}

/* ── the console (Praxis staff) ───────────────────────────────────────── */

/** Every shipped manifest with its state, plus stored slugs the release no longer ships. */
async function list() {
  const rows = new Map((await repo.listVideos()).map((r) => [r.slug, r]));
  const out = [];
  for (const m of manifests.all().values()) {
    const row = rows.get(m.slug) || null;
    rows.delete(m.slug);
    out.push(summary(m, row));
  }
  for (const row of rows.values()) out.push(summary(null, row));
  return out;
}

function summary(m, row) {
  const cur = row && row.current;
  return {
    slug: m ? m.slug : row.slug,
    title: m ? m.title : null,
    series: m ? m.series || null : null,
    part: m ? m.part || null : null,
    parts: m ? m.parts || null : null,
    duration: m ? m.duration : null,
    audience: m ? m.audience || null : null,
    routes: m ? m.routes : [],
    chapters: m ? m.chapters.length : 0,
    // The chapters' names, which the console's search looks through (decision 35).
    chapter_titles: m ? m.chapters.map((c) => c.title) : [],
    cues: m ? m.cues.length : 0,
    files: m ? { video: m.file, captions_en: m.captions.en, captions_fr: m.captions.fr, poster: m.poster } : null,
    state: stateOf(m, row),
    uploading: Boolean(row && row.uploading),
    file: cur && cur.complete_at
      ? { revision_id: cur.revision_id, duration: (cur.duration_ms || 0) / 1000, video_bytes: Number(cur.video_bytes), uploaded_at: row.uploaded_at }
      : null,
    published_at: row ? row.published_at : null,
  };
}

/**
 * Every folder the console shows (doc/HELP_CENTER.md §7.5): Getting Started, then each family of the
 * top bar in catalogue order with every module the whole catalogue places in it, empty ones included
 * (decision 34: the console shows what is left to film), each with its videos' slugs.
 */
async function folderTree() {
  const everyModule = folders.catalogueAccess(await catalogueRepo.listModules());
  return folders.folderTree({ modulesBySlug: modulesBySlug(), model: accessModel(), access: everyModule });
}

const accessModel = () => access.routeModel();

/** The console's folders: the tree, and where each shipped video sits in it. */
async function consoleFolders() {
  const tree = await folderTree();
  return tree.map((f) => ({ key: f.key, label: f.label, modules: f.modules.map((m) => ({ key: m.key, label: m.label, slugs: m.slugs })) }));
}

/** Start a new revision of a slug: the four files are uploaded against it. */
async function startRevision(slug, actor) {
  const m = manifestOr404(slug);
  await repo.ensureVideo(slug);
  const rev = await repo.createRevision(slug, actor.platform_user_id);
  return {
    revision_id: rev.revision_id,
    piece_bytes: files.PIECE_BYTES,
    limits: Object.fromEntries(KIND_NAMES.map((k) => [k, files.KINDS[k].max])),
    files: { video: m.file, captions_en: m.captions.en, captions_fr: m.captions.fr, poster: m.poster },
  };
}

async function openRevision(slug, revisionId) {
  const rev = await repo.getRevision(slug, revisionId);
  if (!rev) throw new AppError("HELP_REVISION_NOT_FOUND", "That upload was not found. Start it again.", 404);
  if (rev.complete_at) throw new AppError("HELP_REVISION_CLOSED", "That upload is already finished. Start a new one to replace the files.", 409);
  return rev;
}

/** Start one file of a revision. Starting a kind again replaces the attempt before it. */
async function startUpload(slug, revisionId, { kind, bytes }, actor) {
  const m = manifestOr404(slug);
  await openRevision(slug, revisionId);
  const spec = files.KINDS[kind];
  if (bytes > spec.max) {
    throw new AppError("HELP_FILE_TOO_LARGE", `That file is ${(bytes / 1048576).toFixed(1)} MB; the limit for this file is ${spec.max / 1048576} MB.`, 413);
  }
  const before = await repo.uploadFor(revisionId, kind);
  if (before) {
    if (!before.finished_at) await storage.multipart.abort(before.storage_key, before.multipart_id).catch((err) => logger.warn({ err }, "[help-video] abort failed"));
    await repo.deleteUpload(before.upload_id);
  }
  const key = `help-videos/${slug}/${revisionId}/${files.fileNameOf(m, kind)}`;
  const multipartId = await storage.multipart.create(key, spec.type || "application/octet-stream");
  const pieceCount = Math.max(1, Math.ceil(bytes / files.PIECE_BYTES));
  const up = await repo.createUpload({ revisionId, slug, kind, key, multipartId, totalBytes: bytes, pieceBytes: files.PIECE_BYTES, pieceCount, actorId: actor.platform_user_id });
  return { upload_id: up.upload_id, kind, piece_bytes: files.PIECE_BYTES, piece_count: pieceCount };
}

async function openUpload(slug, uploadId) {
  const up = await repo.getUpload(slug, uploadId);
  if (!up) throw new AppError("HELP_UPLOAD_NOT_FOUND", "That upload was not found. Start it again.", 404);
  if (up.finished_at) throw new AppError("HELP_UPLOAD_FINISHED", "That file is already uploaded.", 409);
  return up;
}

/** One piece. Every piece but the last is exactly `piece_bytes`; the last is whatever is left. */
async function putPiece(slug, uploadId, n, body) {
  const up = await openUpload(slug, uploadId);
  if (!Number.isInteger(n) || n < 1 || n > up.piece_count) throw new AppError("HELP_PIECE_OUT_OF_RANGE", `Piece ${n} is not one of the ${up.piece_count} pieces of this file.`, 422);
  const expected = n < up.piece_count ? up.piece_bytes : Number(up.total_bytes) - up.piece_bytes * (up.piece_count - 1);
  if (!Buffer.isBuffer(body) || body.length !== expected) {
    throw new AppError("HELP_PIECE_SIZE", `Piece ${n} should be ${expected} bytes and arrived as ${Buffer.isBuffer(body) ? body.length : 0}.`, 422);
  }
  const { etag } = await storage.multipart.putPart(up.storage_key, up.multipart_id, n, body);
  await repo.recordPiece(uploadId, n, etag);
  return { n, received: body.length };
}

/** Read bytes start..end (inclusive) of a stored file, as a Buffer. */
async function readRange(key, start, end) {
  const stream = await storage.getRange(key, start, end);
  if (Buffer.isBuffer(stream)) return stream;
  const chunks = [];
  for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks);
}

/** Join the pieces, then check the file on what it contains. A file that fails is removed. */
async function finishUpload(slug, uploadId) {
  const up = await openUpload(slug, uploadId);
  const pieces = up.pieces || {};
  const missing = [];
  for (let n = 1; n <= up.piece_count; n++) if (!pieces[String(n)]) missing.push(n);
  if (missing.length) throw new AppError("HELP_PIECES_MISSING", `Pieces ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""} have not arrived.`, 422);

  await storage.multipart.complete(up.storage_key, up.multipart_id, Object.entries(pieces).map(([n, etag]) => ({ n: Number(n), etag })));
  const stat = await storage.stat(up.storage_key);
  const fail = async (message) => {
    await storage.delete(up.storage_key).catch(() => null); // @silent:storage removing a file that failed its check; the row goes either way
    await repo.deleteUpload(up.upload_id);
    return new AppError("HELP_FILE_REFUSED", message, 422);
  };
  if (!stat || stat.size !== Number(up.total_bytes)) throw await fail("The file arrived incomplete. Upload it again.");

  const checked = await files.checkFile(up.kind, (a, b) => readRange(up.storage_key, a, b), stat.size);
  if (!checked.ok) throw await fail(checked.message);
  if (up.kind === "video") {
    const m = manifestOr404(slug);
    if (!lengthMatches(m, checked.seconds)) {
      throw await fail(`This video is ${formatMoment(checked.seconds)} (${checked.seconds.toFixed(1)} s) long; this release's manifest says ${formatMoment(m.duration)} (${m.duration.toFixed(1)} s). Upload the file assembled with this release.`);
    }
  }
  await repo.setRevisionFile(up.revision_id, up.kind, { key: up.storage_key, bytes: stat.size, seconds: checked.seconds, type: checked.type });
  await repo.finishUpload(up.upload_id);
  return { kind: up.kind, bytes: stat.size, ...(checked.seconds ? { duration: checked.seconds } : {}) };
}

/**
 * The revision is whole: all four files checked. It becomes the slug's current one in one transaction,
 * its state kept (a published slug's readers get it at once), and the files before it are removed.
 */
async function finishRevision(slug, revisionId, actor) {
  const m = manifestOr404(slug);
  const rev = await openRevision(slug, revisionId);
  const missing = KIND_NAMES.filter((k) => !rev[`${k}_key`]);
  if (missing.length) {
    const names = { video: "the MP4", captions_en: "the English captions", captions_fr: "the French captions", poster: "the poster" };
    throw new AppError("HELP_REVISION_INCOMPLETE", `Still needed: ${missing.map((k) => names[k]).join(", ")}.`, 422);
  }
  if (!lengthMatches(m, (rev.duration_ms || 0) / 1000)) throw new AppError("HELP_FILE_REFUSED", "The video's length does not match this release's manifest.", 422);
  const old = await repo.tx(async (db) => {
    await repo.completeRevision(revisionId, db);
    await repo.setCurrent(slug, revisionId, actor.platform_user_id, db);
    const others = await repo.otherRevisions(slug, revisionId, db);
    await repo.deleteRevisions(others.map((r) => r.revision_id), db);
    return others;
  });
  forgetPublished();
  for (const r of old) await removeFiles(r);
  const row = await repo.getVideo(slug);
  await repo.audit(actor.platform_user_id, "help_video.upload", slug, { revision_id: revisionId, duration_ms: rev.duration_ms, replaced: old.length, state: row.state });
  return summary(m, row);
}

/** Publish or unpublish. Publishing needs a checked file of this release's length. */
async function setState(slug, state, actor) {
  const m = manifestOr404(slug);
  const row = await repo.getVideo(slug);
  if (state === "published") {
    const now = stateOf(m, row);
    if (now === "none") throw new AppError("HELP_VIDEO_NO_FILE", "Upload the video's files before publishing it.", 409);
    if (now === "stale") throw new AppError("HELP_VIDEO_STALE", "This release changed the video's length. Upload the new file before publishing it.", 409);
  }
  if (!row) throw notFound();
  await repo.setState(slug, state, actor.platform_user_id);
  forgetPublished();
  await repo.audit(actor.platform_user_id, state === "published" ? "help_video.publish" : "help_video.unpublish", slug, {});
  return summary(m, await repo.getVideo(slug));
}

/** Remove every file of a slug and its rows: the slug reads No File again. */
async function remove(slug, actor) {
  const row = await repo.getVideo(slug);
  if (!row) throw notFound();
  const revs = await repo.otherRevisions(slug, null);
  for (const r of revs) await removeFiles(r);
  await repo.deleteVideo(slug);
  forgetPublished();
  await repo.audit(actor.platform_user_id, "help_video.remove", slug, { revisions: revs.length });
  return { slug, removed: true };
}

/** The console's preview: any video with a file, published or not. */
async function preview(slug, actor) {
  const m = manifestOr404(slug);
  const row = await repo.getVideo(slug);
  if (!row || !row.current || !row.current.complete_at) throw new AppError("HELP_VIDEO_NO_FILE", "This video has no file yet.", 404);
  return { ...readerView(m, () => true), state: stateOf(m, row), media: mediaUrls(slug, row.current.revision_id, "staff", actor.platform_user_id) };
}

/** Abort uploads unfinished after a day and drop the revisions they belonged to (the worker's tick). */
async function purge() {
  let uploads = 0;
  let revisions = 0;
  for (const up of await repo.staleUploads(PURGE_HOURS)) {
    await storage.multipart.abort(up.storage_key, up.multipart_id).catch((err) => logger.warn({ err, upload: up.upload_id }, "[help-video] abort failed"));
    await repo.deleteUpload(up.upload_id);
    uploads += 1;
  }
  const stale = await repo.staleRevisions(PURGE_HOURS);
  for (const r of stale) await removeFiles(r);
  await repo.deleteRevisions(stale.map((r) => r.revision_id));
  revisions = stale.length;
  return { uploads, revisions };
}

/* ── readers (every tenant) ───────────────────────────────────────────── */

/** May this reader see this manifest's video, on its routes? The Help Center's one gate (help-access.js). */
const visible = (m, readerAccess) => access.mayWatch(readerAccess, m);

/**
 * The slugs readers may be offered at all: published, and of this release's
 * length. Search asks on every keystroke (the panel, ⌘K, Praxis AI), so the
 * answer is kept for a few seconds; a publish, unpublish, upload or removal
 * made through this process forgets it at once, and another process's within
 * PUBLISHED_TTL_MS.
 *
 * A database that does not answer is NO videos, never an error: Help's search
 * is words over files and must not fail because the video table is away.
 */
const PUBLISHED_TTL_MS = 15 * 1000;
let published = { at: 0, slugs: null };

async function publishedSlugs() {
  if (published.slugs && Date.now() - published.at < PUBLISHED_TTL_MS) return published.slugs;
  let rows;
  try {
    rows = new Map((await repo.listVideos()).map((r) => [r.slug, r]));
  } catch (err) {
    // taxonomy: degraded-optional: no video table, no moments; the guide still answers.
    logger.warn({ err }, "[help-video] published videos unreadable: no moments this time");
    return new Set();
  }
  const slugs = new Set();
  for (const m of manifests.all().values()) if (stateOf(m, rows.get(m.slug)) === "published") slugs.add(m.slug);
  published = { at: Date.now(), slugs };
  return slugs;
}

function forgetPublished() {
  published = { at: 0, slugs: null };
}

/**
 * The manifest as a reader receives it: every chapter and line (the transcript), but a line's screen
 * only when the reader can open it, so a link is never offered to a screen that would refuse them.
 */
function readerView(m, canOpen) {
  return {
    slug: m.slug,
    title: m.title,
    series: m.series || null,
    part: m.part || null,
    parts: m.parts || null,
    voice: m.voice,
    duration: m.duration,
    chapters: m.chapters,
    // `offer` places a line on a page; it is no part of what is read, and names a screen the reader may not have.
    cues: m.cues.map(({ offer: _offer, ...c }) => ({ ...c, route: c.route && canOpen(c.route) ? c.route : null })),
  };
}

/** Published, of this release's length, and the reader may see it. */
async function readable(readerAccess) {
  const rows = new Map((await repo.listVideos()).map((r) => [r.slug, r]));
  const out = [];
  for (const m of manifests.all().values()) {
    const row = rows.get(m.slug);
    if (stateOf(m, row) !== "published") continue;
    if (!visible(m, readerAccess)) continue;
    out.push({ m, row });
  }
  return out;
}

/**
 * A video's modules as this reader may see them: `start` (Getting Started), and each area whose
 * landing they can open. The client files the areas under the families of the reader's own top bar,
 * so a module they cannot open is never a folder for them (rule seven, §7.5).
 */
function readerModules(readerAccess, slug) {
  const byKey = new Map(accessModel().areas.map((a) => [a.key, a]));
  return (modulesBySlug().get(slug) || []).filter((key) => {
    if (key === folders.START) return true;
    const area = byKey.get(key);
    return Boolean(area) && access.canOpen(readerAccess, area.to || area.basePath || "/");
  });
}

/**
 * The reader's library: their videos, with a poster address each and the modules they sit in. `seen`
 * is this reader's own mark per slug ("opened" or "finished", help-video-views.js); a video not in it
 * carries `seen: null`.
 */
async function library(readerAccess, userId, seen = new Map()) {
  return (await readable(readerAccess)).map(({ m, row }) => ({
    slug: m.slug,
    title: m.title,
    series: m.series || null,
    part: m.part || null,
    parts: m.parts || null,
    duration: m.duration,
    chapters: m.chapters.map((c) => ({ n: c.n, title: c.title, start: c.start })),
    modules: readerModules(readerAccess, m.slug),
    poster: mediaUrls(m.slug, row.current.revision_id, "reader", userId).poster,
    seen: seen.get(m.slug) || null,
  }));
}

/**
 * The manifest of a published video this reader may watch, or the same 404 as a missing one (§7.4).
 * What the player's view record is checked against.
 */
async function watchable(readerAccess, slug) {
  const m = manifests.get(slug);
  if (!m) throw notFound();
  const row = await repo.getVideo(slug);
  if (stateOf(m, row) !== "published" || !visible(m, readerAccess)) throw notFound();
  return m;
}

/**
 * The manifest of a published video, whoever asks: the Viewers list (MOD-81) reports on a video the
 * company's people can watch, which need not be one the person reading the report can open.
 */
async function publishedVideo(slug) {
  const m = manifests.get(slug);
  if (!m) throw notFound();
  if (stateOf(m, await repo.getVideo(slug)) !== "published") throw notFound();
  return m;
}

/** May a person with this navigation access watch this manifest's video? */
const mayWatch = (m, readerAccess) => visible(m, readerAccess);

/** One video for the player. A video the reader may not see is the same 404 as a missing one (§7.4). */
async function readerVideo(readerAccess, slug, userId) {
  const m = manifests.get(slug);
  if (!m) throw notFound();
  const row = await repo.getVideo(slug);
  if (stateOf(m, row) !== "published" || !visible(m, readerAccess)) throw notFound();
  return { ...readerView(m, (r) => access.canOpen(readerAccess, r)), media: mediaUrls(slug, row.current.revision_id, "reader", userId) };
}

/**
 * What a part of a video is, for a reader who asked with their own sign-in (no ticket). A video they may
 * not see answers 403 (§7.4); a slug nobody shipped, 404.
 */
async function readerPart(readerAccess, slug, part) {
  const m = manifests.get(slug);
  if (!m) throw notFound();
  const row = await repo.getVideo(slug);
  if (stateOf(m, row) !== "published" || !visible(m, readerAccess)) throw new AppError("HELP_VIDEO_FORBIDDEN", "This video is not part of your access.", 403);
  return partOr404(row.current, part);
}

function partOr404(rev, part) {
  const p = partsOf(rev)[part];
  if (!p || !p.key) throw notFound();
  return p;
}

/**
 * What a ticket opens. The video's state is read again on every request: a revision that was replaced,
 * or a video that was unpublished or removed, stops answering at once, whatever the ticket says.
 */
async function ticketPart(ticket, slug, part) {
  const t = tickets.verify(ticket);
  if (t.slug !== slug) throw new AppError("HELP_TICKET_INVALID", "This video link has expired. Open the video again.", 403);
  const m = manifests.get(slug);
  const row = await repo.getVideo(slug);
  if (!row || !row.current || row.current.revision_id !== t.rev) throw notFound();
  if (t.viewer !== "staff" && stateOf(m, row) !== "published") throw notFound();
  return partOr404(row.current, part);
}

module.exports = {
  stateOf,
  list,
  consoleFolders,
  readerModules,
  startRevision,
  startUpload,
  putPiece,
  finishUpload,
  finishRevision,
  setState,
  remove,
  preview,
  purge,
  library,
  watchable,
  publishedVideo,
  mayWatch,
  readerVideo,
  readerPart,
  ticketPart,
  readerView,
  publishedSlugs,
  forgetPublished,
  visible,
};
