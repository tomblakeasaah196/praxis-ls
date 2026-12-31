/**
 * The Learning library's rules, once for both shelves (doc/DOCUMENT_LIBRARY.md
 * §11): the texts every company reads, kept by our own staff in the platform
 * database, and the documents a company adds for its own people, in its own.
 *
 *   A document   has a name in English, in French, or both; a topic; a region.
 *   An edition   is one version of its text. One is published, and at most one
 *                more is being prepared. Publishing replaces the one before it
 *                in the same transaction, so there is no moment with two or
 *                none; the old one is kept, marked replaced.
 *   A file       is a PDF of an edition, in French, in English, or both in one
 *                file. It goes up in pieces, its words are read, and people see
 *                it from the next Publish. It says where it comes from, or it is
 *                not published (the table refuses it too).
 *
 * WHO SEES WHAT. A reader is given published editions and their live files, and
 * the earlier editions of a document that is still published. A draft, a file
 * waiting for Publish and a document taken off the shelf are for whoever may
 * change them, and answer 404 to everyone else: never "you may not".
 *
 * `engineFor` is given the shelf (`included` or `own`) and nothing of a request:
 * callers check who may do what, and hand over the connection.
 */
"use strict";
const crypto = require("crypto");
const zlib = require("zlib");
const { reference: shared } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const platformDb = require("../../../services/platform/db");
const storage = require("../../../services/storage.service");
const pdfWork = require("../../../services/pdf-work");
const { repoFor } = require("./reference.repo");
const languages = require("./reference.language");
const scans = require("./reference.scan");
const learning = require("./reference.learn");
const contents = require("./reference.headings");

/** Each piece is 5 MiB: S3 refuses a smaller one, and every proxy in front of us lets it by. */
const PIECE_BYTES = 5 * 1024 * 1024;
/** Pieces of an upload nobody finished go after a day. */
const UPLOAD_HOURS = 24;
/** The scans whose pace says how long the next one takes. */
const LAST_SCANS = 5;

const notFound = () => new AppError("REFERENCE_NOT_FOUND", "That document was not found.", 404);

/** What stands before Publish, one thing at a time (the screens list them all beside the button). */
const NEEDED = {
  label: "Write the edition before publishing.",
  text_date: "Give the date of the text before publishing.",
  file: "Add a PDF file before publishing.",
  language: "Choose the language of each file before publishing.",
  source: "Say where each file comes from before publishing.",
  right: "Say why each file may be shared before publishing.",
  permission: "Write who gave the permission before publishing.",
};

function refusal(missing) {
  if (missing.includes("reading")) return new AppError("REFERENCE_STILL_READING", "The words of a file are still being read. Try again in a minute.", 409);
  if (missing.includes("locked")) return new AppError("REFERENCE_FILE_LOCKED", "A file opens only with a password, so nobody could read it. Remove it and upload a copy without a password.", 409);
  if (missing.includes("twice")) return new AppError("REFERENCE_LANGUAGE_TWICE", "Two files are in the same language. Correct one of them, or remove it.", 409);
  if (missing.includes("both_alone")) return new AppError("REFERENCE_LANGUAGE_TWICE", "One file holds both languages, so a second file is one too many. Remove one of them.", 409);
  return new AppError("REFERENCE_NOT_READY", NEEDED[missing[0]], 422);
}

const pathOf = (row) => row.storage_key;

/** A file already gone is what removing it was for. */
async function removeBytes(keys) {
  for (const key of keys.filter(Boolean)) {
    await storage.delete(key).catch((err) => {
      if (!(err && (err.code === "ENOENT" || err.name === "NoSuchKey"))) logger.warn({ err, key }, "[reference] a stored file was not deleted");
    });
  }
}

async function firstBytes(key, size) {
  const body = await storage.getRange(key, 0, Math.min(size, 1024) - 1);
  if (Buffer.isBuffer(body)) return body;
  const chunks = [];
  for await (const c of body) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks);
}

/** `fn(client)` in one transaction, on the platform's pool or on the company's own connection. */
async function tx(db, fn) {
  const pooled = typeof db.getPool === "function";
  const c = pooled ? await db.getPool().connect() : db;
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (err) {
    await c.query("ROLLBACK").catch(() => null); // @silent:teardown the first failure is the one to tell
    throw err;
  } finally {
    if (pooled) c.release();
  }
}

/**
 * How far the reading of a scan is, for a screen; null when the file has no page
 * to read. `left_ms` is worked out from the pages left and what one takes at the
 * moment; before the first is done, from `pace`, what one took on the last scans.
 * Null while nothing was ever measured: never a guess.
 */
const starting = (f) => f.scan_state === "reading" && !f.scan_ms;
function scanView({ scan_state: state, scan_total: total, scan_done: done, scan_hard: hard, scan_ms: ms }, pace) {
  if (!state || state === "none") return null;
  const each = ms || pace;
  return { state, total, done, hard, left_ms: state === "reading" && each ? (total - done) * each : null };
}

/** Ours alone: where a file is kept, who added it, and how its scan is counted. */
const UNSAID = new Set(["storage_key", "edition_id", "created_at", "created_by", "scan_state", "scan_total", "scan_done", "scan_hard", "scan_ms", "scan_page_at", "scan_for"]);
/** A file as a screen reads it. */
const fileView = (f, pace) => ({ ...Object.fromEntries(Object.entries(f).filter(([k]) => !UNSAID.has(k))), scan: scanView(f, pace) });

/**
 * A document as `scope` and this reader see it; null when there is nothing on the
 * shelf for them. `mayChange(addedBy)`: whether what that person added is theirs to
 * change; an editor who was let through to change it needs no asking.
 */
function view(doc, scope, { editor = false, mayChange = () => true, pace = null } = {}) {
  if (!doc) return null;
  const { editions, moved_from_doc_id: moved, created_by: addedBy, ...facts } = doc;
  const shown = (e) => {
    if (!e) return null;
    return { ...e, document_id: undefined, files: e.files.filter((f) => editor || f.live).map((f) => fileView(f, pace)) };
  };
  const edition = editions.find((e) => e.state === "published");
  if (!edition && !editor) return null;
  return {
    ...facts,
    scope,
    can_change: scope === "own" && editor && mayChange(addedBy),
    edition: shown(edition),
    draft: editor ? shown(editions.find((e) => e.state === "draft")) : null,
    earlier: editions.filter((e) => e.state === "replaced").map(shown),
    ...(editor && moved ? { moved_from_doc_id: moved } : {}),
  };
}

function engineFor(scope) {
  const ours = scope === "included";
  const repo = repoFor(scope);

  /**
   * What a page took on the last scans this server read, in ms, or null. The shared
   * texts count for a company's own too: the same server reads both.
   */
  async function lately(db) {
    const mine = await repo.lastScans(db, LAST_SCANS);
    const shared_ = ours ? [] : await repoFor("included").lastScans(platformDb, LAST_SCANS).catch((err) => {
      // taxonomy: degraded-optional: the time left then shows after the first page.
      logger.warn({ err }, "[reference] the pace of the shared scans was not read");
      return [];
    });
    const last = [...mine, ...shared_].sort((a, b) => b.at - a.at).slice(0, LAST_SCANS);
    return last.length ? Math.round(last.reduce((s, x) => s + x.ms, 0) / last.length) : null;
  }

  /** Documents as this reader sees them, the time of a scan just begun included. */
  async function viewed(db, docs, options) {
    const begun = docs.some((d) => d.editions.some((e) => e.files.some(starting)));
    const pace = begun ? await lately(db) : null;
    return docs.map((d) => view(d, scope, { ...options, pace })).filter(Boolean);
  }

  const list = async (db, options = {}) => viewed(db, await repo.documents(db, { removed: options.removed }), options);

  async function get(db, id, options = {}) {
    const found = await repo.one(db, id);
    const [doc] = found ? await viewed(db, [found], options) : [];
    if (!doc) throw notFound();
    return doc;
  }
  const edited = (db, id) => get(db, id, { editor: true });

  async function create(db, details, actorId) {
    const id = await tx(db, async (c) => {
      const documentId = await repo.createDocument(c, details, actorId);
      await repo.createEdition(c, documentId, {}, actorId);
      return documentId;
    });
    return edited(db, id);
  }

  async function change(db, id, details) {
    const before = await edited(db, id);
    // An emptied box is null; `undefined` means the box was not sent.
    const named = { ...before, ...details };
    if (!named.title_en && !named.title_fr) {
      const say = "Write the name in at least one language.";
      throw new AppError("VALIDATION_ERROR", say, 422, { title_en: [say] });
    }
    await repo.changeDocument(db, id, details);
    return edited(db, id);
  }

  /** Start the next edition beside the one people read. */
  async function newEdition(db, id, actorId) {
    const doc = await edited(db, id);
    if (doc.draft) throw new AppError("REFERENCE_DRAFT_EXISTS", "A new edition is already being prepared.", 409);
    await repo.createEdition(db, id, {}, actorId);
    return edited(db, id);
  }

  async function openEdition(db, editionId) {
    const ed = await repo.edition(db, editionId);
    if (!ed) throw notFound();
    if (ed.state === "replaced") throw new AppError("REFERENCE_REPLACED", "A newer edition replaced this one, so it can no longer be changed.", 409);
    return ed;
  }

  async function changeEdition(db, editionId, details) {
    const ed = await openEdition(db, editionId);
    if (ours && ed.state === "published" && (details.label === null || details.text_date === null)) {
      throw new AppError("REFERENCE_NOT_READY", "A published text always says its edition and its date.", 422);
    }
    await repo.changeEdition(db, editionId, details);
    return edited(db, ed.document_id);
  }

  /** Give up an edition being prepared. With nothing else to the document, the document goes with it. */
  async function dropDraft(db, editionId) {
    const ed = await openEdition(db, editionId);
    if (ed.state !== "draft") throw new AppError("REFERENCE_PUBLISHED", "This edition is published. Unpublish it first.", 409);
    const doc = await repo.one(db, ed.document_id);
    const only = doc.editions.length === 1;
    if (only) return { ...(await destroy(db, ed.document_id)), document_id: ed.document_id };
    await abortUploads(db, (await repo.uploadsOf(db, ed.document_id)).filter((u) => u.edition_id === editionId));
    await repo.deleteEdition(db, editionId);
    await removeBytes(doc.editions.find((e) => e.edition_id === editionId).files.map(pathOf));
    return edited(db, ed.document_id);
  }

  /* ── files ── */

  /** `folder`: where this shelf's files are kept. */
  async function startUpload(db, editionId, { name, bytes }, { folder, actorId }) {
    const ed = await openEdition(db, editionId);
    const max = shared.MAX_BYTES;
    if (bytes > max) throw new AppError("REFERENCE_FILE_TOO_LARGE", `This file is ${(bytes / 1048576).toFixed(1)} MB. The limit is ${max / 1048576} MB.`, 413);
    const key = `${folder}/${ed.document_id}/${crypto.randomBytes(12).toString("hex")}.pdf`;
    const multipartId = await storage.multipart.create(key, "application/pdf");
    const pieceCount = Math.max(1, Math.ceil(bytes / PIECE_BYTES));
    const uploadId = await repo.createUpload(db, { editionId, name, key, multipartId, totalBytes: bytes, pieceBytes: PIECE_BYTES, pieceCount, actorId });
    return { upload_id: uploadId, piece_bytes: PIECE_BYTES, piece_count: pieceCount };
  }

  async function openUpload(db, uploadId) {
    const up = await repo.upload(db, uploadId);
    if (!up) throw new AppError("REFERENCE_UPLOAD_NOT_FOUND", "That upload was not found. Start it again.", 404);
    return up;
  }

  async function putPiece(db, uploadId, n, body) {
    const up = await openUpload(db, uploadId);
    if (n > up.piece_count) throw new AppError("REFERENCE_PIECE_REFUSED", `Piece ${n} is not one of the ${up.piece_count} pieces of this file.`, 422);
    const expected = n < up.piece_count ? up.piece_bytes : Number(up.total_bytes) - up.piece_bytes * (up.piece_count - 1);
    if (body.length !== expected) throw new AppError("REFERENCE_PIECE_REFUSED", `Piece ${n} should be ${expected} bytes and arrived as ${body.length}.`, 422);
    const { etag } = await storage.multipart.putPart(up.storage_key, up.multipart_id, n, body);
    await repo.recordPiece(db, uploadId, n, etag);
    return { n, received: body.length };
  }

  /** Join the pieces into a file and check it is a PDF. Its words are read next, in the background (`queueReading`). */
  async function finishUpload(db, uploadId, { actorId, queueReading }) {
    const up = await openUpload(db, uploadId);
    const pieces = up.pieces || {};
    for (let n = 1; n <= up.piece_count; n += 1) {
      if (!pieces[String(n)]) throw new AppError("REFERENCE_PIECES_MISSING", "Part of the file has not arrived. Upload it again.", 422);
    }
    await storage.multipart.complete(up.storage_key, up.multipart_id, Object.entries(pieces).map(([n, etag]) => ({ n: Number(n), etag })));
    const refuse = async (message) => {
      await removeBytes([up.storage_key]);
      await repo.takeUpload(db, uploadId);
      return new AppError("REFERENCE_FILE_REFUSED", message, 422);
    };
    const stat = await storage.stat(up.storage_key);
    if (!stat || stat.size !== Number(up.total_bytes)) throw await refuse("The file arrived incomplete. Upload it again.");
    if (!(await firstBytes(up.storage_key, stat.size)).includes("%PDF-")) throw await refuse("This is not a PDF file. Save it as a PDF, then upload it.");
    const fileId = await tx(db, async (c) => {
      if (!(await repo.takeUpload(c, uploadId))) throw new AppError("REFERENCE_UPLOAD_NOT_FOUND", "That upload was already finished.", 409);
      return repo.createFile(c, { editionId: up.edition_id, name: up.file_name, key: up.storage_key, bytes: stat.size, actorId });
    });
    await queueReading(fileId);
    const ed = await repo.edition(db, up.edition_id);
    return edited(db, ed.document_id);
  }

  /** A file made from bytes we already hold (Move to Learning). */
  async function addFile(db, editionId, { name, buffer }, { folder, actorId, queueReading }) {
    const ed = await openEdition(db, editionId);
    const max = shared.MAX_BYTES;
    if (!buffer.subarray(0, 1024).includes("%PDF-")) throw new AppError("REFERENCE_FILE_REFUSED", "Only a PDF can go in Learning.", 422);
    if (buffer.length > max) throw new AppError("REFERENCE_FILE_TOO_LARGE", `This file is ${(buffer.length / 1048576).toFixed(1)} MB. The limit is ${max / 1048576} MB.`, 413);
    const key = `${folder}/${ed.document_id}/${crypto.randomBytes(12).toString("hex")}.pdf`;
    await storage.put(buffer, { key, contentType: "application/pdf", maxBytes: max });
    const fileId = await repo.createFile(db, { editionId, name, key, bytes: buffer.length, actorId });
    await queueReading(fileId);
    return fileId;
  }

  async function openFile(db, fileId) {
    const f = await repo.file(db, fileId);
    if (!f || f.removed_at) throw notFound();
    return f;
  }

  async function changeFile(db, fileId, details) {
    const f = await openFile(db, fileId);
    await openEdition(db, f.edition_id);
    if (f.live) {
      // What people read keeps saying what it is: the same questions as at Publish.
      const ed = (await repo.one(db, f.document_id)).editions.find((e) => e.edition_id === f.edition_id);
      const live = ed.files.filter((x) => x.live).map((x) => (x.file_id === fileId ? { ...x, ...details } : x));
      const missing = shared.missing({ ...ed, files: live }, { ours });
      if (missing.length) throw refusal(missing);
    }
    await repo.changeFile(db, fileId, details);
    return edited(db, f.document_id);
  }

  async function removeFile(db, fileId) {
    const f = await openFile(db, fileId);
    const ed = await openEdition(db, f.edition_id);
    if (f.live && ed.state === "published") {
      const { files } = (await repo.one(db, f.document_id)).editions.find((e) => e.edition_id === f.edition_id);
      if (files.filter((x) => x.live).length === 1) {
        throw new AppError("REFERENCE_LAST_FILE", "This is the only file people can read. Unpublish the document, or add another file first.", 409);
      }
    }
    await repo.deleteFiles(db, [fileId]);
    await removeBytes([f.storage_key]);
    return edited(db, f.document_id);
  }

  /** Read a file's words again, when the first try failed or never came. */
  async function readAgain(db, fileId, { queueReading }) {
    const f = await openFile(db, fileId);
    await queueReading(fileId);
    return edited(db, f.document_id);
  }

  /** Skip the reading of a scan, or have it read after all. */
  async function setScan(db, fileId, { on }, { actorId, queueScan }) {
    const f = await openFile(db, fileId);
    if (on && ["skipped", "failed"].includes(f.scan_state)) {
      await repo.setScan(db, fileId, "reading", actorId);
      await queueScan(fileId, { from: f.scan_done, live: f.live });
    } else if (!on && f.scan_state === "reading") {
      await repo.setScan(db, fileId, "skipped");
    }
    return edited(db, f.document_id);
  }

  /** The bytes of a file for this reader: `{ key, size, type, name }`. */
  async function bytesOf(db, fileId, { editor = false } = {}) {
    const f = await openFile(db, fileId);
    if (!editor) {
      const doc = view(await repo.one(db, f.document_id), scope);
      const readable = doc && [doc.edition, ...doc.earlier].some((e) => e.files.some((x) => x.file_id === fileId));
      if (!readable) throw notFound();
    }
    return { key: f.storage_key, size: f.bytes, type: "application/pdf", file: f };
  }

  /* ── publishing ── */

  /** `hurryScan(fileId, from)`: a scan people read from now on is read before the drafts. */
  async function publish(db, editionId, actorId, { hurryScan }) {
    const ed = await openEdition(db, editionId);
    const gone = await tx(db, async (c) => {
      await repo.lock(c, ed.document_id);
      const doc = await repo.one(c, ed.document_id);
      const now = doc && doc.editions.find((e) => e.edition_id === editionId);
      if (!now) throw notFound();
      if (now.state === "replaced") throw new AppError("REFERENCE_REPLACED", "A newer edition replaced this one, so it can no longer be changed.", 409);
      const missing = shared.missing(now, { ours });
      if (missing.length) throw refusal(missing);
      const next = now.files.filter((f) => !f.live);
      const old = now.files.filter((f) => f.live && next.some((n) => n.language === f.language));
      await repo.deleteFiles(c, old.map((f) => f.file_id));
      await repo.goLive(c, next.map((f) => f.file_id));
      await repo.replaceOthers(c, ed.document_id, editionId);
      await repo.publishEdition(c, editionId, actorId);
      return old;
    });
    await removeBytes(gone.map(pathOf));
    const doc = await edited(db, ed.document_id);
    for (const f of doc.edition.files) if (f.scan && f.scan.state === "reading") await hurryScan(f.file_id, f.scan.done);
    return doc;
  }

  /** Off the shelf for every reader, at once. It becomes a draft again, so it can be corrected and published. */
  async function unpublish(db, id) {
    const doc = await edited(db, id);
    if (!doc.edition) throw new AppError("REFERENCE_NOT_PUBLISHED", "This document is not published.", 409);
    if (doc.draft) throw new AppError("REFERENCE_DRAFT_EXISTS", "A new edition is being prepared. Publish it or give it up first.", 409);
    await repo.unpublishEdition(db, doc.edition.edition_id);
    return edited(db, id);
  }

  /* ── leaving ── */

  async function abortUploads(db, uploads) {
    for (const up of uploads) {
      await storage.multipart.abort(up.storage_key, up.multipart_id).catch((err) => logger.warn({ err, upload: up.upload_id }, "[reference] an upload was not aborted"));
      await repo.takeUpload(db, up.upload_id);
    }
  }

  /** The document, every edition and every file, for good. */
  async function destroy(db, id) {
    const doc = await repo.one(db, id) || (ours ? null : await repo.one(db, id, { removed: true }));
    if (!doc) throw notFound();
    await abortUploads(db, await repo.uploadsOf(db, id));
    await repo.deleteDocument(db, id);
    await removeBytes(doc.editions.flatMap((e) => e.files).map(pathOf));
    return { deleted: true, title: doc.title_en || doc.title_fr };
  }

  /* ── the background ── */

  /**
   * Read one file's words. `withDb(fn)` lends a connection for a moment: the
   * reading itself takes seconds and holds none.
   */
  async function readWords(withDb, fileId) {
    const f = await withDb((db) => repo.file(db, fileId));
    if (!f) return { gone: true };
    let read;
    try {
      read = await pdfWork.wordsIn(await storage.get(f.storage_key));
    } catch (err) {
      const locked = err && err.code === "PROTECTED";
      if (!locked) logger.warn({ err, file: fileId }, "[reference] the words of a file were not read");
      await withDb((db) => repo.saveWords(db, fileId, { state: locked ? "locked" : "failed" }));
      return { state: locked ? "locked" : "failed" };
    }
    const map = read.map ? zlib.gzipSync(read.map) : null;
    const pictures = new Set(read.pictures);
    const words = read.pages.map((text, i) => ({ page: i + 1, language: languages.ofPage(text), words: text, picture: pictures.has(i + 1) }));
    const scan = pictures.size > 0;
    if (languages.isScan(pictures.size, read.pages.length)) {
      await withDb((db) => tx(db, async (c) => {
        await repo.saveWords(c, fileId, { state: "scan", pages: words.length, chapters: read.chapters, words, map });
        await learning.cut(c, repo, f, null, words);
      }));
      return { state: "scan", pages: words.length, scan, live: f.live };
    }
    const language = languages.ofFile(words.map((w) => w.language));
    await withDb((db) => tx(db, async (c) => {
      await repo.saveWords(c, fileId, { state: "ready", language, pages: words.length, chapters: read.chapters, words, map });
      await learning.cut(c, repo, f, null, words);
      await contents.keepList(c, repo, fileId);
      if (language === "fr" && repo.nameInFrench) await repo.nameInFrench(c, fileId);
    }));
    return { state: "ready", language, pages: words.length, scan, live: f.live };
  }

  /** The next few pages of a scan (reference.scan.js). `ask`, `done` and `stopping` are the caller's. */
  const readScan = (withDb, fileId, { ask, done, stopping }) =>
    scans.readPages({
      repo, tx, withDb, fileId, ask, stopping,
      fetchPdf: (f) => storage.get(f.storage_key),
      done: async (db, f) => {
        if (f.language === "fr" && repo.nameInFrench) await repo.nameInFrench(db, fileId);
        await done(db, f);
      },
    });

  /** Have the passages of its texts understood: of one file just read, or whatever is waiting. */
  const learn = async (withDb, { fileId } = {}) => {
    const cut = fileId ? 0 : await learning.cutWaiting(withDb, repo, tx);
    return { cut, ...(await learning.learn(withDb, repo, { fileId })) };
  };

  /**
   * Uploads nobody finished, the ids of files whose words nobody read, and the scans
   * with pages left. A text read by an earlier release gets its chapters and its passages.
   */
  async function tidy(db) {
    const stale = await repo.staleUploads(db, UPLOAD_HOURS);
    await abortUploads(db, stale);
    await learning.cutWaiting((fn) => fn(db), repo, tx);
    await contents.listWaiting((fn) => fn(db), repo, tx);
    return { uploads: stale.length, unread: await repo.unread(db, 10), scans: await repo.scansLeft(db) };
  }

  return {
    scope, repo, list, get, create, change, newEdition, changeEdition, dropDraft, startUpload, putPiece, finishUpload, addFile, changeFile, removeFile,
    readAgain, setScan, bytesOf, publish, unpublish, destroy, readWords, readScan, learn, tidy,
  };
}

module.exports = { engineFor, view, PIECE_BYTES, tx };
