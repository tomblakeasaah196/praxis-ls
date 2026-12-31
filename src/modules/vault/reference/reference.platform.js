/**
 * The shared texts, as our own staff keep them in the console: added once,
 * published to every company at once, replaced everywhere at once. The rules are
 * reference.engine.js's; what is added here is who did it.
 */
"use strict";
const { reference: shared } = require("@praxis/shared");
const countries = require("@praxis/shared/data/countries");
const platformDb = require("../../../services/platform/db");
const { AppError } = require("../../../utils/errors");
const { included, queueReading, queueScan, hurryScan, queueAskAgain } = require("./reference.service");

const FOLDER = "reference-library";
const place = (actor) => ({ folder: FOLDER, actorId: actor.platform_user_id, queueReading: (fileId) => queueReading("included", fileId), queueScan: (fileId, at) => queueScan("included", fileId, at), hurryScan });

async function note(actor, action, doc, payload = {}) {
  await platformDb.query("INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload) VALUES ($1,NULL,$2,$3,$4)", [
    actor.platform_user_id || null, `reference.${action}`, `reference:${doc.document_id}`, { title: doc.title_en || doc.title_fr, ...payload },
  ]);
}

/**
 * What the console is told beside the document: what still stands before Publish.
 * It is worked out here because the console does not build against
 * @praxis/shared, so it holds no copy of the rules.
 */
const told = (doc) => ({ ...doc, missing: shared.missing(doc.draft || doc.edition || {}, { ours: true }) });
const telling = (fn) => async (...args) => told(await fn(...args));

/** The choices of the form, for the same reason. */
const CHOICES = Object.freeze({
  topics: shared.TOPICS.map((t) => ({ key: t.key, name: t.en })),
  regions: [
    ...shared.BLOCS.map((b) => ({ code: b.code, name: b.en, group: "Regions" })),
    ...countries.COUNTRIES.map((c) => ({ code: c.code, name: countries.nameIn(c.code, "en"), group: "Countries" })).sort((a, b) => a.name.localeCompare(b.name)),
  ],
  max_bytes: shared.MAX_BYTES,
});

const noted = (action, fn, facts = () => ({})) => async (actor, ...args) => {
  const doc = await fn(actor, ...args);
  await note(actor, action, doc, facts(doc));
  return told(doc);
};
const db = platformDb;

/** A scan every company reads is ready: whoever added it here is told, in the console's bell and on their phone. */
async function tellScanned(_db, file) {
  if (!file.scan_for) return;
  const hard = file.scan_hard ? ` ${file.scan_hard === 1 ? "1 page was" : `${file.scan_hard} pages were`} hard to read: a search may miss words there.` : "";
  await require("../../../services/platform/notifications.service").create({
    toUserId: file.scan_for,
    title: "Your scan can be searched",
    body: `${file.title_en || file.title_fr}.${hard}`,
    metadata: { reference: file.document_id },
  });
}

/**
 * Published to every company. Ticked, everybody who had to read the edition before
 * is asked to read this one: each company's own list says who, so the asking is
 * done company by company in the background (reference-ask-again), and by the
 * nightly run for one that missed it.
 */
async function publish(actor, id, { ask_again_by: by = null } = {}) {
  if (by && by < new Date().toISOString().slice(0, 10)) throw new AppError("VALIDATION_ERROR", "Choose today or a later day.", 422, { ask_again_by: ["Choose today or a later day."] });
  await included.repo.setAskAgain(db, id, by);
  const doc = await included.publish(db, id, actor.platform_user_id, place(actor));
  if (by) await queueAskAgain(id);
  return doc;
}

module.exports = {
  tellScanned,
  list: async () => ({ ...CHOICES, documents: (await included.list(db, { editor: true })).map(told) }),
  get: telling((id) => included.get(db, id, { editor: true })),
  fileOf: (fileId) => included.bytesOf(db, fileId, { editor: true }),
  create: noted("created", (actor, details) => included.create(db, details, actor.platform_user_id)),
  change: noted("changed", (_actor, id, details) => included.change(db, id, details)),
  newEdition: telling((actor, id) => included.newEdition(db, id, actor.platform_user_id)),
  changeEdition: telling((_actor, id, details) => included.changeEdition(db, id, details)),
  dropDraft: async (actor, id) => {
    const out = await included.dropDraft(db, id);
    if (out.deleted) await note(actor, "draft_deleted", { document_id: out.document_id, title_en: out.title });
    return out;
  },
  startUpload: (actor, editionId, file) => included.startUpload(db, editionId, file, place(actor)),
  putPiece: (_actor, id, n, body) => included.putPiece(db, id, n, body),
  finishUpload: telling((actor, id) => included.finishUpload(db, id, place(actor))),
  changeFile: telling((_actor, id, details) => included.changeFile(db, id, details)),
  removeFile: noted("file_removed", (_actor, id) => included.removeFile(db, id)),
  readAgain: telling((actor, id) => included.readAgain(db, id, place(actor))),
  setScan: telling((actor, id, wish) => included.setScan(db, id, wish, place(actor))),
  publish: noted("published", publish, (doc) => ({ edition: doc.edition.label, earlier: doc.earlier.length })),
  unpublish: noted("unpublished", (_actor, id) => included.unpublish(db, id)),
  /** For good, and only once no company can read it. */
  remove: async (actor, id) => {
    const doc = await included.get(db, id, { editor: true });
    if (doc.edition) throw new AppError("REFERENCE_PUBLISHED", "Every company can read this document. Unpublish it first.", 409);
    await included.destroy(db, id);
    await note(actor, "deleted_for_good", doc);
    return { deleted: true, document_id: id };
  },
  tidy: async () => {
    const { uploads, unread, scans } = await included.tidy(db);
    for (const fileId of unread) await queueReading("included", fileId);
    for (const f of scans) await queueScan("included", f.file_id, { from: f.scan_done, live: f.live });
    return { uploads, unread: unread.length + scans.length };
  },
};
