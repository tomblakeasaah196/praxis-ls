"use strict";
/**
 * The Library Trash (Configure review 09/12/2026, tracker rows DOC-14, DOC-15).
 *
 * Removing a client's or a supplier's document used to DELETE its record and
 * leave nothing to undo. Now the record goes, but its file stays in the
 * Library's Trash for 30 days with a snapshot of the record, so:
 *
 *   Restore          puts the record back exactly as it was (its number, its
 *                    dates, its verification) and re-reads compliance. For
 *                    whoever may remove that kind of document (owner answer 6).
 *   Delete for good  removes the vault row and the stored file. Full on the
 *                    vault only, MOD-64 delete (owner answer 6).
 *   The daily purge  does Delete for good to everything 30 days in the Trash.
 *
 * A file still used elsewhere (an email carries it, a signature was made on
 * it) cannot lose its vault row: about sixty columns reference document_vault
 * with NO ACTION. Delete for good then refuses and says so, the file stays in
 * the Trash, and the purge leaves it and logs it. Nothing pretends a file is
 * gone when it is not.
 *
 * The columns are plain (migration 15180): this file is their only writer.
 */
const storage = require("../../../services/storage.service");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { audit } = require("../../../shared/events/emit");

/** How long a file stays in the Trash before the purge deletes it for good. */
const TRASH_DAYS = 30;

/** The two kinds of party document that can be removed to the Trash, and who may remove each. */
const KINDS = Object.freeze({
  client: { table: "client_document", parent: "client_master", parentPk: "client_id", moduleKey: "MOD-03" },
  supplier: { table: "supplier_document", parent: "supplier_master", parentPk: "supplier_id", moduleKey: "MOD-04" },
});

/** The module whose `delete` lets a person remove (and so restore) a document of this kind. */
const removeModuleOf = (kind) => (KINDS[kind] ? KINDS[kind].moduleKey : null);

/**
 * The remover's id if it exists in this schema, else null: under TEST the vault
 * row is in sandbox and the user in live (the same guard soft_delete uses).
 */
async function actorIn(c, userId) {
  if (!userId) return null;
  const { rows } = await c.query("SELECT user_id FROM app_user WHERE user_id = $1", [userId]);
  return rows[0] ? rows[0].user_id : null;
}

/**
 * Send a removed party document's file to the Trash. Called inside the
 * removal's own transaction, after the record has been read and before it is
 * deleted. A record with no file (paper only) has nothing to keep.
 */
async function moveToTrash(c, { kind, partyId, row, actor = {} }) {
  if (!KINDS[kind] || !row || !row.vault_id) return null;
  const payload = { kind, table: KINDS[kind].table, party_id: partyId, row };
  const { rows } = await c.query(
    `UPDATE document_vault
        SET trashed_at = now(), trashed_by = $2, trash_payload = $3::jsonb, updated_at = now()
      WHERE doc_id = $1 AND trashed_at IS NULL
      RETURNING doc_id, trashed_at`,
    [row.vault_id, await actorIn(c, actor.user_id), JSON.stringify(payload)],
  );
  return rows[0] || null;
}

/** One document in the Trash, or a 404 that says it is not there. */
async function trashed(c, id) {
  const { rows } = await c.query(
    "SELECT doc_id, storage_path, entity_ref, trashed_at, trashed_by, trash_payload FROM document_vault WHERE doc_id = $1",
    [id],
  );
  const doc = rows[0];
  if (!doc) throw new AppError("NOT_FOUND", "That document was not found.", 404);
  if (!doc.trashed_at) throw new AppError("NOT_IN_TRASH", "That document is not in the Trash.", 409);
  return doc;
}

/**
 * Put a document back where it was removed from. `mayRemove(kind)` answers
 * whether this person holds `delete` on that kind's module: Restore is for
 * whoever may remove (owner answer 6).
 */
async function restore(c, { id, actor = {}, mayRemove }) {
  const doc = await trashed(c, id);
  const payload = doc.trash_payload || {};
  const spec = KINDS[payload.kind];
  if (!spec || !payload.row) {
    throw new AppError("RESTORE_NOT_SUPPORTED", "This document was not removed from a client or a supplier, so there is no record to put it back on.", 422);
  }
  if (!(await mayRemove(payload.kind))) {
    throw new AppError("FORBIDDEN", `Only someone who may remove ${payload.kind} documents can restore this one.`, 403);
  }
  const parent = await c.query(`SELECT 1 FROM ${spec.parent} WHERE ${spec.parentPk} = $1`, [payload.party_id]);
  if (!parent.rows.length) {
    throw new AppError("PARTY_GONE", `The ${payload.kind} this document belonged to no longer exists, so it cannot be put back.`, 409);
  }
  await c.query("BEGIN");
  try {
    // The record exactly as it was removed: jsonb_populate_record maps the
    // snapshot onto the table's own columns, so a column added since is left
    // at its default instead of failing the restore.
    const { rows } = await c.query(
      `INSERT INTO ${spec.table} SELECT * FROM jsonb_populate_record(NULL::${spec.table}, $1::jsonb) RETURNING *`,
      [JSON.stringify(payload.row)],
    );
    await c.query(
      "UPDATE document_vault SET trashed_at = NULL, trashed_by = NULL, trash_payload = NULL, updated_at = now() WHERE doc_id = $1",
      [id],
    );
    await audit(c, {
      actorUserId: actor.user_id || null, action: `${spec.table}.restored`, moduleKey: spec.moduleKey,
      entityRef: `${spec.table}:${rows[0].document_id}`, after: rows[0],
    });
    await c.query("COMMIT");
    await recheckCompliance(c, payload.kind, payload.party_id);
    return { restored: true, id, kind: payload.kind, party_id: payload.party_id, document_id: rows[0].document_id };
  } catch (e) {
    await c.query("ROLLBACK");
    if (e && e.code === "23505") {
      throw new AppError("ALREADY_RESTORED", "This document is already back on its record.", 409);
    }
    throw e;
  }
}

/** Compliance read again after a document comes or goes (DOC-14). Best effort: the 360 reads it again on open. */
async function recheckCompliance(c, kind, partyId) {
  try {
    // Required here, not at the top: the compliance service reaches the
    // master modules, which reach the vault, and a top-level require would
    // close that loop at load time.
    await require("../../master/compliance/compliance.service").sync(c, { kind, partyId });
  } catch (err) {
    logger.warn({ err, kind, partyId }, "[trash] compliance not re-read; the record's 360 reads it again on open");
  }
}

/**
 * Remove one file for good: its vault row in the database, then its bytes
 * (and any thumbnails) in storage. Refuses, saying why, when another record
 * still uses the file.
 */
async function destroy(c, { id, actor = {} }) {
  const doc = await trashed(c, id);
  const payload = doc.trash_payload || {};
  await c.query("BEGIN");
  try {
    // document_activity keeps its lines: its doc_id is a plain column, and
    // who opened a file stays history after the file is gone.
    await c.query("DELETE FROM document_vault WHERE doc_id = $1", [id]);
    await audit(c, {
      actorUserId: actor.user_id || null, action: "document_vault.deleted_for_good",
      moduleKey: "MOD-64", entityRef: `document_vault:${id}`, before: { doc_id: id, entity_ref: doc.entity_ref, trash_payload: payload },
    });
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    if (e && e.code === "23503") {
      throw new AppError(
        "STILL_IN_USE",
        "Another record still uses this file (an email or a signature, for example), so it cannot be deleted for good. It stays in the Trash.",
        409,
      );
    }
    throw e;
  }
  // The bytes after the row: a crash between the two leaves an orphan file,
  // never a row that points at nothing.
  await removeBytes(doc.storage_path);
  return { deleted: true, id };
}

/** The file and its derivatives. A key never written answers ENOENT, which is expected. */
async function removeBytes(storagePath) {
  if (!storagePath || String(storagePath).startsWith("pending://")) return;
  const { byteKeysFor } = require("./attachment_outbox.service");
  for (const key of byteKeysFor(storagePath, [])) {
    await storage.delete(key).catch((err) => {
      if (err && err.code !== "ENOENT") logger.warn({ err, key }, "[trash] a stored file was not deleted");
    });
  }
}

/**
 * The daily purge: Delete for good to every file in the Trash longer than
 * TRASH_DAYS. One failure does not stop the rest; a file still in use stays
 * and is counted.
 */
async function purgeExpired(c, { now = new Date(), limit = 500 } = {}) {
  const { rows } = await c.query(
    `SELECT doc_id FROM document_vault
      WHERE trashed_at IS NOT NULL AND trashed_at < $1::timestamptz - make_interval(days => $2)
      ORDER BY trashed_at LIMIT $3`,
    [now.toISOString(), TRASH_DAYS, limit],
  );
  const out = { deleted: 0, kept: 0, failed: 0 };
  for (const { doc_id: id } of rows) {
    try {
      await destroy(c, { id, actor: { user_id: null } });
      out.deleted += 1;
    } catch (err) {
      if (err && err.code === "STILL_IN_USE") out.kept += 1;
      else {
        out.failed += 1;
        logger.warn({ err, docId: id }, "[trash] purge could not delete a file");
      }
    }
  }
  return out;
}

module.exports = { TRASH_DAYS, KINDS, removeModuleOf, moveToTrash, restore, destroy, purgeExpired, recheckCompliance };
