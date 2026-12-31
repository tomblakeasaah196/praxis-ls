/**
 * The Learning library as a company uses it: the texts every company reads and
 * the documents it added itself, on one shelf (owner, 29/12/2026). The rules of
 * a document are reference.engine.js's; this file adds what is a company's own:
 * its Trash, its audit trail, and Move to Learning.
 */
"use strict";
const { reference: shared } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { audit } = require("../../../shared/events/emit");
const platformDb = require("../../../services/platform/db");
const { enqueue, getQueue } = require("../../../jobs/queue-producer");
const { isVectorizationOn } = require("../../../services/ai/memory-access");
const vault = require("../document_vault/document_vault.service");
const trash = require("../document_vault/document_vault.trash");
const { engineFor, view } = require("./reference.engine");
const { forgetReading } = require("./reference.forget");
const asks = require("./reference.asks");
const { localToday } = require("../../master/employees/employees.lifecycle");

const MODULE = "MOD-64";
const included = engineFor("included");
const own = engineFor("own");

/** Which documents a request is about: the shelf decides the engine and the connection. */
const shelfOf = (scope, c) => (scope === "included" ? { engine: included, db: platformDb } : { engine: own, db: c });

/**
 * Ours, for a reader. A platform database that does not answer costs the shelf
 * our texts, never the company its own.
 */
async function ours() {
  try {
    return await included.list(platformDb);
  } catch (err) {
    // taxonomy: degraded-optional: the company's own documents are still listed, and the tab says some are missing.
    logger.warn({ err }, "[reference] the shared texts could not be listed");
    return null;
  }
}

/** Every document this person may read; drafts too for whoever may add documents. */
async function list(c, { editor, mayChange }) {
  const shared_ = await ours();
  const mine = await own.list(c, { editor, mayChange });
  return { documents: [...(shared_ || []), ...mine], incomplete: shared_ === null };
}

async function get(c, scope, id, { editor, mayChange }) {
  const { engine, db } = shelfOf(scope, c);
  return engine.get(db, id, { editor: scope === "own" && editor, mayChange });
}

/** The words and chapters of a file this person may open, from its own shelf. */
async function textOf(c, scope, fileId, { editor }) {
  const { engine, db } = shelfOf(scope, c);
  await engine.bytesOf(db, fileId, { editor: scope === "own" && editor });
  return { pages: () => engine.repo.pages(db, fileId), chapters: () => engine.repo.chapters(db, fileId), pageMap: () => engine.repo.pageMap(db, fileId), places: (page) => engine.repo.places(db, fileId, page) };
}

const fileOf = (c, scope, fileId, { editor }) => {
  const { engine, db } = shelfOf(scope, c);
  return engine.bytesOf(db, fileId, { editor: scope === "own" && editor });
};

/** What the engine needs of a request to keep a file and have it read. */
function placeOf(ctx) {
  return {
    folder: `tenant_${ctx.tenant.slug}/reference`,
    actorId: ctx.actor.user_id || null,
    queueReading: (fileId) => queueReading("own", fileId, { tenantMeta: ctx.tenant, env: ctx.env }),
    queueScan: (fileId, at) => queueScan("own", fileId, at, { tenantMeta: ctx.tenant, env: ctx.env }),
    hurryScan,
  };
}

/**
 * Have a file's words read. The upload stands whatever the queue answers: a file
 * nobody read is picked up again by the nightly tidy, or by Read Again.
 */
async function queueReading(scope, fileId, where = {}) {
  try {
    await enqueue("reference-words", "read", { scope, fileId, ...where }, { jobId: `reference-words-${fileId}`, attempts: 2, removeOnComplete: true, removeOnFail: true });
  } catch (err) {
    // taxonomy: degraded-optional: the file is kept; its words are read by the next tidy.
    logger.warn({ err, fileId }, "[reference] the reading of a file was not queued");
  }
}

/** One job for each page a scan is read from, so a second ask for the same is the same job, and the next is never taken for this one. */
const scanJob = (fileId, from) => `reference-scan-${fileId}-${from}`;
/** Behind every job with none: a draft is read when no published text waits. */
const AFTER_PUBLISHED = 10;

/** Have the next pages of a scan read, `from` there. `live`: people already read the file. */
async function queueScan(scope, fileId, { from, live }, where = {}) {
  await enqueue("reference-scan", "pages", { scope, fileId, ...where }, {
    jobId: scanJob(fileId, from), ...(live ? {} : { priority: AFTER_PUBLISHED }),
    attempts: 5, backoff: { type: "exponential", delay: 60000 }, removeOnComplete: true, removeOnFail: true,
  });
}

/** A draft was published while its scan waits its turn: it no longer waits behind the others. */
async function hurryScan(fileId, from) {
  try {
    const job = await getQueue("reference-scan").getJob(scanJob(fileId, from));
    if (job) await job.changePriority({ priority: 0 });
  } catch (err) {
    // taxonomy: degraded-optional: it is read all the same, after the texts published before it.
    logger.warn({ err, fileId }, "[reference] a published scan kept its place in the queue");
  }
}

/** Every company looks at whom it asked to read a shared text. The nightly run does it for one this missed. */
async function queueAskAgain(editionId) {
  try {
    await enqueue("reference-ask-again", "tick", {}, { jobId: `reference-ask-again-${editionId}`, attempts: 3, removeOnComplete: true, removeOnFail: true });
  } catch (err) {
    // taxonomy: degraded-optional: the edition is published; the nightly run asks its readers.
    logger.warn({ err, editionId }, "[reference] asking the readers of a new edition was not queued");
  }
}

/**
 * Praxis AI learns the company's own texts, where the company keeps an AI memory:
 * switched off, nothing of them is sent, and they are found by their words alone.
 */
async function learnOwn(withDb, options) {
  if (!(await withDb((c) => isVectorizationOn(c)))) return { skipped: "ai.vectorization off" };
  return own.learn(withDb, options);
}

/** A scan of the company's own is ready: whoever added it, or asked for it again, is told. */
async function tellScanned(c, file) {
  if (!file.scan_for) return;
  const names = { en: file.title_en || file.title_fr, fr: file.title_fr || file.title_en };
  const { notify } = require("../../notification/notification.service");
  await notify(c, {
    userId: file.scan_for,
    eventTypeKey: "reference.scan_ready",
    title: "Your scan can be searched",
    body: names.en,
    fr: { title: "Votre scan est prêt pour la recherche", body: names.fr },
    entityRef: `reference:${file.document_id}`,
    url: `/library/learning?focus=${file.document_id}`,
    dedupeKey: `reference-scan:${file.file_id}:${file.scan_total}`,
  });
}

const note = (c, ctx, action, doc, extra = {}) =>
  audit(c, {
    actorUserId: ctx.actor.user_id || null, action: `reference.${action}`, moduleKey: MODULE,
    entityRef: `reference:${doc.document_id}`, after: { title: doc.title_en || doc.title_fr, ...extra },
  });

/** The company's own documents, changed. Each says in the audit trail who did it. */
const writes = {
  create: async (c, ctx, details) => {
    const doc = await own.create(c, details, ctx.actor.user_id);
    await note(c, ctx, "created", doc);
    return doc;
  },
  change: async (c, ctx, id, details) => {
    const doc = await own.change(c, id, details);
    await note(c, ctx, "changed", doc, { topic: doc.topic, region: doc.region });
    return doc;
  },
  newEdition: (c, ctx, id) => own.newEdition(c, id, ctx.actor.user_id),
  changeEdition: (c, _ctx, id, details) => own.changeEdition(c, id, details),
  dropDraft: async (c, ctx, id) => {
    const out = await own.dropDraft(c, id);
    if (out.deleted) await note(c, ctx, "draft_deleted", { document_id: out.document_id, title_en: out.title });
    return out;
  },
  startUpload: (c, ctx, editionId, file) => own.startUpload(c, editionId, file, placeOf(ctx)),
  putPiece: (c, _ctx, id, n, body) => own.putPiece(c, id, n, body),
  finishUpload: (c, ctx, id) => own.finishUpload(c, id, placeOf(ctx)),
  changeFile: (c, _ctx, id, details) => own.changeFile(c, id, details),
  removeFile: async (c, ctx, id) => {
    const doc = await own.removeFile(c, id);
    await note(c, ctx, "file_removed", doc, { file_id: id });
    return doc;
  },
  readAgain: (c, ctx, id) => own.readAgain(c, id, placeOf(ctx)),
  setScan: (c, ctx, id, wish) => own.setScan(c, id, wish, placeOf(ctx)),
  publish: async (c, ctx, editionId, { ask_again_by: by } = {}) => {
    if (by && by < (await localToday(c))) throw new AppError("VALIDATION_ERROR", "Choose today or a later day.", 422, { ask_again_by: ["Choose today or a later day."] });
    const doc = await own.publish(c, editionId, ctx.actor.user_id, placeOf(ctx));
    await note(c, ctx, "published", doc, { edition: doc.edition.label, replaced: doc.earlier.length });
    if (doc.moved_from_doc_id) await leaveLibrary(c, ctx, doc);
    if (by) await asks.askAgain(c, doc, by);
    return own.get(c, doc.document_id, { editor: true });
  },
  unpublish: async (c, ctx, id) => {
    const doc = await own.unpublish(c, id);
    await note(c, ctx, "unpublished", doc);
    return doc;
  },
};

/* ── the Trash: 30 days, like every document of the Library ── */

const removed = async (c, { mayChange } = {}) => (await own.list(c, { removed: true, editor: true, mayChange })).map((d) => ({ ...d, days_left: daysLeft(d.removed_at) }));

function daysLeft(removedAt, now = Date.now()) {
  return Math.max(0, trash.TRASH_DAYS - Math.floor((now - new Date(removedAt).getTime()) / 86400000));
}

async function remove(c, ctx, id) {
  const doc = await own.get(c, id, { editor: true });
  await own.repo.setRemoved(c, id, true, ctx.actor.user_id || null);
  await asks.forget(c, "own", id);
  await note(c, ctx, "removed", doc);
  return { removed: true, document_id: id };
}

async function restore(c, ctx, id) {
  if (!(await own.repo.one(c, id, { removed: true }))) throw new AppError("REFERENCE_NOT_FOUND", "That document is not in the Trash.", 404);
  await own.repo.setRemoved(c, id, false);
  const doc = await own.get(c, id, { editor: true });
  await note(c, ctx, "restored", doc);
  return doc;
}

/** Delete for good, from the Trash only. */
async function destroy(c, ctx, id) {
  const doc = await own.repo.one(c, id, { removed: true });
  if (!doc) throw new AppError("REFERENCE_NOT_FOUND", "That document is not in the Trash.", 404);
  const out = await own.destroy(c, id);
  await forgetReading(c, "own", doc.editions.flatMap((e) => e.files).map((f) => f.file_id));
  await note(c, ctx, "deleted_for_good", { document_id: id, title_en: out.title });
  return { deleted: true, document_id: id };
}

/** The nightly run: 30 days in the Trash are over, uploads nobody finished go, unread files are read. */
async function tidy(c, where) {
  let deleted = 0;
  for (const id of await own.repo.removedBefore(c, trash.TRASH_DAYS)) {
    await destroy(c, { actor: {} }, id);
    deleted += 1;
  }
  const { uploads, unread, scans } = await own.tidy(c);
  for (const fileId of unread) await queueReading("own", fileId, where);
  for (const f of scans) await queueScan("own", f.file_id, { from: f.scan_done, live: f.live }, where);
  const { again } = await followIncluded(c);
  return { reference_deleted: deleted, reference_uploads: uploads, reference_asked_again: again };
}

/** Ask to Read follows the shared texts: a new edition our staff asked everybody to read, a text they deleted. */
const followIncluded = (c) =>
  asks.followIncluded(c, async (id) => {
    const doc = view(await included.repo.one(platformDb, id), "included", { editor: true });
    return doc && { ...doc, ask_again_by: doc.edition && (await included.repo.askAgainBy(platformDb, doc.edition.edition_id)) };
  });

/* ── Move to Learning ── */

/**
 * Start a reference document from a PDF already in the Library. Its file is
 * copied, so either can go without the other; the person then says what it is
 * and publishes, and only then does the Library document go to the Trash
 * (`leaveLibrary`). Given up half way, nothing in the Library has moved.
 *
 * `reach` is what the reader may open; `mayRemove(id)` whether they may take
 * this document out of the Library; `mayChange(addedBy)` whether a move somebody
 * else began is theirs to finish.
 */
async function fromDocument(c, ctx, docId, { reach, mayRemove, mayChange }) {
  const row = await vault.getLibraryRow(c, reach, docId);
  if (!row) throw new AppError("NOT_FOUND", "That document was not found.", 404);
  if (!shared.mayMove(row)) {
    throw new AppError("REFERENCE_NOT_MOVABLE", "Everyone in the company reads what is in Learning. Only a PDF filed in the Library on its own can be moved, not one that belongs to a client, a supplier, a person or a file.", 422);
  }
  if (!(await mayRemove(docId))) throw new AppError("FORBIDDEN", "You may not take this document out of Documents.", 403);
  const started = await own.repo.madeFrom(c, docId);
  if (started) return own.get(c, started, { editor: true, mayChange });
  const { buffer } = await vault.fetchBytes(c, docId);
  const place = placeOf(ctx);
  const doc = await own.create(c, { title_en: row.name.slice(0, 200), topic: "other", region: "INTL" }, place.actorId);
  try {
    await own.addFile(c, doc.draft.edition_id, { name: row.original_name || row.download_name, buffer }, place);
  } catch (err) {
    await own.destroy(c, doc.document_id);
    throw err;
  }
  await own.repo.setMovedFrom(c, doc.document_id, docId);
  await note(c, ctx, "started_from_library", doc, { doc_id: docId });
  return own.get(c, doc.document_id, { editor: true });
}

/**
 * The Library's copy goes to the Trash, once. Whoever started the move was
 * allowed to take it out; it can be restored for 30 days.
 */
async function leaveLibrary(c, ctx, doc) {
  const out = await trash.removeFromLibrary(c, { ids: [doc.moved_from_doc_id], actor: ctx.actor, allowed: async () => true });
  if (out.refused.length && !["NOT_FOUND", "ALREADY_IN_TRASH"].includes(out.refused[0].code)) {
    logger.warn({ refused: out.refused, reference: doc.document_id }, "[reference] the Library document stayed where it was");
  }
  await own.repo.setMovedFrom(c, doc.document_id, null);
}

module.exports = { MODULE, list, get, fileOf, textOf, writes, removed, remove, restore, destroy, tidy, followIncluded, fromDocument, queueReading, queueScan, hurryScan, queueAskAgain, learnOwn, tellScanned, included, own };
