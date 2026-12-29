/**
 * The shared texts, as our own staff keep them in the console: added once,
 * published to every company at once, replaced everywhere at once. The rules are
 * reference.engine.js's; what is added here is who did it.
 */
"use strict";
const platformDb = require("../../../services/platform/db");
const { AppError } = require("../../../utils/errors");
const { included, queueReading } = require("./reference.service");

const FOLDER = "reference-library";
const place = (actor) => ({ folder: FOLDER, actorId: actor.platform_user_id, queueReading: (fileId) => queueReading("included", fileId) });

async function note(actor, action, doc, payload = {}) {
  await platformDb.query("INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload) VALUES ($1,NULL,$2,$3,$4)", [
    actor.platform_user_id || null, `reference.${action}`, `reference:${doc.document_id}`, { title: doc.title_en || doc.title_fr, ...payload },
  ]);
}

const noted = (action, fn, facts = () => ({})) => async (actor, ...args) => {
  const doc = await fn(actor, ...args);
  await note(actor, action, doc, facts(doc));
  return doc;
};
const db = platformDb;

module.exports = {
  list: () => included.list(db, { editor: true }),
  get: (id) => included.get(db, id, { editor: true }),
  fileOf: (fileId) => included.bytesOf(db, fileId, { editor: true }),
  create: noted("created", (actor, details) => included.create(db, details, actor.platform_user_id)),
  change: noted("changed", (_actor, id, details) => included.change(db, id, details)),
  newEdition: (actor, id) => included.newEdition(db, id, actor.platform_user_id),
  changeEdition: (_actor, id, details) => included.changeEdition(db, id, details),
  dropDraft: async (actor, id) => {
    const out = await included.dropDraft(db, id);
    if (out.deleted) await note(actor, "draft_deleted", { document_id: out.document_id, title_en: out.title });
    return out;
  },
  startUpload: (actor, editionId, file) => included.startUpload(db, editionId, file, place(actor)),
  putPiece: (_actor, id, n, body) => included.putPiece(db, id, n, body),
  finishUpload: (actor, id) => included.finishUpload(db, id, place(actor)),
  changeFile: (_actor, id, details) => included.changeFile(db, id, details),
  removeFile: noted("file_removed", (_actor, id) => included.removeFile(db, id)),
  readAgain: (actor, id) => included.readAgain(db, id, place(actor)),
  publish: noted("published", (actor, id) => included.publish(db, id, actor.platform_user_id), (doc) => ({ edition: doc.edition.label, earlier: doc.earlier.length })),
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
    const { uploads, unread } = await included.tidy(db);
    for (const fileId of unread) await queueReading("included", fileId);
    return { uploads, unread: unread.length };
  },
};
