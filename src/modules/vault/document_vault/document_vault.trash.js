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
 * Remove from the Library itself (owner answers of 10/12/2026): ANY document
 * may be removed, legal records included, by whoever holds `delete` on the
 * vault (MOD-64), or on clients (MOD-03) or suppliers (MOD-04) for their
 * documents. A client's or a supplier's file takes its record with it, as on
 * the 360; every other file just leaves the Library, and whatever record it
 * belongs to keeps it. Each goes to the Trash on its own and comes back on its
 * own.
 *
 * A file still used elsewhere (an email carries it, a signature was made on
 * it) cannot lose its vault row: about sixty columns reference document_vault
 * with NO ACTION, and one stored copy serves every email that carries the same
 * file (DOC-02). Delete for good and the purge then KEEP the row and the
 * bytes, so the email still opens its attachment, and mark the row
 * `deleted_for_good_at` in its payload: it leaves the Trash and never comes
 * back to the Library. Nothing breaks a conversation.
 *
 * The columns are plain (migration 15180): this file is their only writer.
 */
const storage = require("../../../services/storage.service");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { audit } = require("../../../shared/events/emit");
const library = require("./document_vault.library");
const { forgetReading } = require("../reference/reference.forget");

/** How long a file stays in the Trash before the purge deletes it for good. */
const TRASH_DAYS = 30;

/**
 * The kinds of record document that can be removed to the Trash, and who may
 * remove each. A corporate entity's administrative documents joined the two
 * party kinds with audit row E-01 (14/12/2026): before, removing one on the
 * entity 360 deleted it for good with its file. Entities have no compliance
 * engine run (`compliance: false`), so nothing is re-read after one moves.
 */
const KINDS = Object.freeze({
  client: { table: "client_document", parent: "client_master", parentPk: "client_id", moduleKey: "MOD-03", label: "client" },
  supplier: { table: "supplier_document", parent: "supplier_master", parentPk: "supplier_id", moduleKey: "MOD-04", label: "supplier" },
  entity: { table: "entity_document", parent: "corporate_entity", parentPk: "entity_id", moduleKey: "MOD-01", label: "corporate entity", compliance: false },
  // Audit TD-09 (15/12/2026): a treasury account's bank letter or RIB removed
  // on its 360 went nowhere. It now waits in the Trash like an entity's.
  treasury: { table: "treasury_account_document", parent: "treasury_account", parentPk: "treasury_account_id", moduleKey: "MOD-09", label: "treasury account", compliance: false },
  /*
   * A staff paper (Library audit S-01, owner decision D6, 15/12/2026). A staff
   * file is evidence, so its row is never erased: `archive` keeps the row,
   * deactivated, while its file waits in the Trash, and Restore reactivates
   * it. Before, removing one on the employee's record archived it and left its
   * file in the Library, while removing it in the Library sent it nowhere a
   * person could restore it from.
   */
  employee: { table: "employee_document", parent: "employee", parentPk: "employee_id", moduleKey: "MOD-12", label: "employee", compliance: false, archive: true },
});

/** The record modules whose `delete` removes their own kind of document. */
const REMOVE_MODULES = Object.freeze(Object.values(KINDS).map((k) => k.moduleKey));

/** The kinds a person may remove, from the modules they hold `delete` on (`removableFor`). */
const kindsFor = (may = {}) =>
  may.all ? [...Object.keys(KINDS), "library"] : Object.keys(KINDS).filter((k) => (may.modules || []).includes(KINDS[k].moduleKey));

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

/** SQL: a trashed row that was deleted for good but kept because something still uses its file. */
const KEPT_IN_USE = "(dv.trash_payload->>'deleted_for_good_at') IS NOT NULL";

/** One document in the Trash, or a 404 that says it is not there. */
async function trashed(c, id) {
  const { rows } = await c.query(
    `SELECT doc_id, storage_path, entity_ref, dossier_id, client_id, supplier_id, trashed_at, trashed_by, trash_payload
       FROM document_vault WHERE doc_id = $1`,
    [id],
  );
  const doc = rows[0];
  if (!doc || (doc.trash_payload && doc.trash_payload.deleted_for_good_at)) {
    throw new AppError("NOT_FOUND", "That document was not found.", 404);
  }
  if (!doc.trashed_at) throw new AppError("NOT_IN_TRASH", "That document is not in the Trash.", 409);
  return doc;
}

/** The record a file belongs to (a client, a supplier, an entity, an employee), if it is one of theirs. */
async function partyRecordOf(c, docId) {
  for (const [kind, spec] of Object.entries(KINDS)) {
    const live = spec.archive ? " AND is_active" : "";
    const { rows } = await c.query(`SELECT * FROM ${spec.table} WHERE vault_id = $1${live} LIMIT 1`, [docId]);
    if (rows[0]) return { kind, row: rows[0], partyId: rows[0][spec.parentPk] };
  }
  return null;
}

/** Most documents one Remove takes. */
const REMOVE_MAX = 100;

/**
 * Remove documents from the Library to the Trash, each in its own transaction
 * so each can be restored on its own. `allowed(kind, id)` answers, per file,
 * whether this person may remove it ("client", "supplier" or "library"): the
 * caller checks they may read it and hold the right `delete`. What one file
 * refuses does not stop the rest; the answer says which went and which did not.
 */
async function removeFromLibrary(c, { ids, actor = {}, allowed }) {
  const unique = [...new Set((ids || []).map(String))].slice(0, REMOVE_MAX);
  const out = { removed: [], refused: [] };
  for (const id of unique) {
    try {
      const { rows } = await c.query("SELECT doc_id, status, trashed_at, entity_ref, dossier_id, client_id, supplier_id FROM document_vault WHERE doc_id = $1", [id]);
      const doc = rows[0];
      if (!doc) throw new AppError("NOT_FOUND", "That document was not found.", 404);
      // The copy a reprint and the public check are compared with.
      if (library.isPrivate(doc)) throw new AppError("KEPT_AS_EVIDENCE", "A certified conversation is kept and cannot be removed.", 409);
      if (doc.trashed_at) throw new AppError("ALREADY_IN_TRASH", "That document is already in the Trash.", 409);
      const party = await partyRecordOf(c, id);
      const kind = party ? party.kind : "library";
      if (!(await allowed(kind, id))) {
        throw new AppError("FORBIDDEN", "You may not remove this document.", 403);
      }
      await c.query("BEGIN");
      try {
        if (party) {
          const spec = KINDS[kind];
          await moveToTrash(c, { kind, partyId: party.partyId, row: party.row, actor });
          await leaveRecord(c, spec, party.row.document_id);
          await audit(c, {
            actorUserId: actor.user_id || null, action: `${spec.table}.trashed`, moduleKey: spec.moduleKey,
            entityRef: `${spec.table}:${party.row.document_id}`, before: party.row,
          });
        } else {
          const gone = await c.query(
            `UPDATE document_vault
                SET trashed_at = now(), trashed_by = $2, trash_payload = $3::jsonb, updated_at = now()
              WHERE doc_id = $1 AND trashed_at IS NULL`,
            [id, await actorIn(c, actor.user_id), JSON.stringify({ kind: "library", status: doc.status })],
          );
          // Read through their own email, and first brought by one the company
          // wall keeps from them (16610): theirs to open, not to remove.
          if (gone.rowCount === 0) {
            throw new AppError("SHARED_FILE", "This file is also used elsewhere in the workspace, so it cannot be removed from here.", 409);
          }
          await audit(c, {
            actorUserId: actor.user_id || null, action: "document_vault.trashed", moduleKey: "MOD-64",
            entityRef: `document_vault:${id}`, partOf: library.sitsOn(doc), before: { doc_id: id, status: doc.status },
          });
        }
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      }
      if (party) await recheckCompliance(c, kind, party.partyId);
      out.removed.push({ id, kind });
    } catch (err) {
      if (!(err instanceof AppError)) logger.warn({ err, docId: id }, "[trash] a document was not removed");
      out.refused.push({ id, code: err.code || "FAILED", message: err instanceof AppError ? err.message : "It could not be removed." });
    }
  }
  return out;
}

/** The record lets the paper go: deleted, or for a staff paper deactivated (it is evidence). */
async function leaveRecord(c, spec, documentId) {
  if (spec.archive) {
    await c.query(`UPDATE ${spec.table} SET is_active = false, updated_at = now() WHERE document_id = $1`, [documentId]);
  } else {
    await c.query(`DELETE FROM ${spec.table} WHERE document_id = $1`, [documentId]);
  }
}

/**
 * Put a document back where it was removed from. `mayRemove(kind, id)` answers
 * whether this person holds `delete` on that kind's module: Restore is for
 * whoever may remove (owner answer 6).
 */
async function restore(c, { id, actor = {}, mayRemove }) {
  const doc = await trashed(c, id);
  const payload = doc.trash_payload || {};
  if (payload.kind === "library") return restoreToLibrary(c, { doc, actor, mayRemove });
  const spec = KINDS[payload.kind];
  if (!spec || !payload.row) {
    throw new AppError("RESTORE_NOT_SUPPORTED", "This document was not removed from a client, a supplier, a corporate entity or an employee, so there is no record to put it back on.", 422);
  }
  if (!(await mayRemove(payload.kind, id))) {
    throw new AppError("FORBIDDEN", `Only someone who may remove ${spec.label} documents can restore this one.`, 403);
  }
  const parent = await c.query(`SELECT 1 FROM ${spec.parent} WHERE ${spec.parentPk} = $1`, [payload.party_id]);
  if (!parent.rows.length) {
    throw new AppError("PARTY_GONE", `The ${spec.label} this document belonged to no longer exists, so it cannot be put back.`, 409);
  }
  await c.query("BEGIN");
  try {
    // The record exactly as it was removed: jsonb_populate_record maps the
    // snapshot onto the table's own columns, so a column added since is left
    // at its default instead of failing the restore.
    // A staff paper's row was kept, deactivated: it comes back as it was.
    const { rows } = spec.archive
      ? await c.query(`UPDATE ${spec.table} SET is_active = true, updated_at = now() WHERE document_id = $1 RETURNING *`, [payload.row.document_id])
      : await c.query(
        `INSERT INTO ${spec.table} SELECT * FROM jsonb_populate_record(NULL::${spec.table}, $1::jsonb) RETURNING *`,
        [JSON.stringify(payload.row)],
      );
    if (!rows[0]) throw new AppError("PARTY_GONE", `The ${spec.label} record this document belonged to no longer exists, so it cannot be put back.`, 409);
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

/**
 * A file removed from the Library alone (no client or supplier record went
 * with it) comes back as it was: out of the Trash, its status untouched.
 */
async function restoreToLibrary(c, { doc, actor = {}, mayRemove }) {
  const id = doc.doc_id;
  if (!(await mayRemove("library", id))) {
    throw new AppError("FORBIDDEN", "Only someone who may remove this document can restore it.", 403);
  }
  await c.query("BEGIN");
  try {
    await c.query(
      "UPDATE document_vault SET trashed_at = NULL, trashed_by = NULL, trash_payload = NULL, updated_at = now() WHERE doc_id = $1",
      [id],
    );
    await audit(c, {
      actorUserId: actor.user_id || null, action: "document_vault.restored", moduleKey: "MOD-64",
      entityRef: `document_vault:${id}`, partOf: library.sitsOn(doc),
    });
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
  return { restored: true, id, kind: "library" };
}

/** Compliance read again after a document comes or goes (DOC-14). Best effort: the 360 reads it again on open. */
async function recheckCompliance(c, kind, partyId) {
  if (kind === "employee") {
    // A staff file's readiness (which papers are in), the employee's own engine.
    await require("../../master/employees/employees.papers.service").syncQuietly(c, partyId);
    return;
  }
  if (KINDS[kind] && KINDS[kind].compliance === false) return;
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
 * (and any thumbnails) in storage. When another record still uses the file
 * (an email, a signature, an invoice), the row and the bytes stay for it and
 * the file leaves the Trash and the Library for good: `kept: true`.
 */
async function destroy(c, { id, actor = {} }) {
  const doc = await trashed(c, id);
  const payload = doc.trash_payload || {};
  await c.query("BEGIN");
  try {
    // A staff paper's row is kept as evidence (KINDS.employee): deleting its
    // file for good leaves the row with no scan, as a paper-only record.
    const spec = KINDS[payload.kind];
    if (spec && spec.archive) {
      await c.query(`UPDATE ${spec.table} SET vault_id = NULL WHERE vault_id = $1 AND NOT is_active`, [id]);
    }
    // document_activity keeps its lines: its doc_id is a plain column, and
    // who opened a file stays history after the file is gone.
    await c.query("DELETE FROM document_vault WHERE doc_id = $1", [id]);
    await forgetReading(c, "vault", [id]);
    await audit(c, {
      actorUserId: actor.user_id || null, action: "document_vault.deleted_for_good",
      moduleKey: "MOD-64", entityRef: `document_vault:${id}`, before: { doc_id: id, entity_ref: doc.entity_ref, trash_payload: payload },
    });
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    if (e && e.code === "23503") return keepForItsUser(c, { id, doc, payload, actor });
    throw e;
  }
  // The bytes after the row: a crash between the two leaves an orphan file,
  // never a row that points at nothing.
  await removeBytes(doc.storage_path);
  return { deleted: true, id };
}

/**
 * Delete for good, for a file another record still uses: the email keeps its
 * attachment (owner answer 2, 10/12/2026). The row and the bytes stay; the
 * file leaves the Trash and never returns to the Library.
 */
async function keepForItsUser(c, { id, doc, payload, actor = {} }) {
  await c.query("BEGIN");
  try {
    await c.query(
      `UPDATE document_vault
          SET trash_payload = COALESCE(trash_payload, '{}'::jsonb) || jsonb_build_object('deleted_for_good_at', now()), updated_at = now()
        WHERE doc_id = $1`,
      [id],
    );
    await audit(c, {
      actorUserId: actor.user_id || null, action: "document_vault.deleted_for_good",
      moduleKey: "MOD-64", entityRef: `document_vault:${id}`,
      before: { doc_id: id, entity_ref: doc.entity_ref, trash_payload: payload },
      metadata: { kept_for: "another record still uses this file" },
    });
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
  return { deleted: true, kept: true, id };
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
        AND (trash_payload->>'deleted_for_good_at') IS NULL
      ORDER BY trashed_at LIMIT $3`,
    [now.toISOString(), TRASH_DAYS, limit],
  );
  const out = { deleted: 0, kept: 0, failed: 0 };
  for (const { doc_id: id } of rows) {
    try {
      const done = await destroy(c, { id, actor: { user_id: null } });
      if (done.kept) out.kept += 1;
      else out.deleted += 1;
    } catch (err) {
      out.failed += 1;
      logger.warn({ err, docId: id }, "[trash] purge could not delete a file");
    }
  }
  return out;
}

module.exports = {
  TRASH_DAYS, KINDS, REMOVE_MODULES, kindsFor, KEPT_IN_USE, REMOVE_MAX, removeModuleOf, leaveRecord, moveToTrash, removeFromLibrary, restore, destroy, purgeExpired, recheckCompliance,
};
