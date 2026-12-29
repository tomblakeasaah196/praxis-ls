/**
 * SQL for the Learning library. The same five tables stand twice: in the
 * platform database for the texts every company reads (0153), and in each
 * company's own database for the documents it adds (16210). `repoFor` gives the
 * same functions for either; the schema comes from this file, never from a
 * request. The company's tables have four columns more (its Trash, and the
 * Library document a reference document was made from).
 */
"use strict";

const DOC_COLS = "document_id, title_en, title_fr, topic, region, created_at, updated_at";
const OWN_COLS = "removed_at, removed_by_name, moved_from_doc_id";
const FILE_COLS = `file_id, edition_id, live, file_name, bytes, pages, language, language_found, source_name, source_url,
  right_to_share, permission_note, words_state, storage_key, created_at`;

/** `SET a = $2, b = $3` for the known columns a change carries. */
function assignments(change, allowed, from) {
  const keys = allowed.filter((k) => change[k] !== undefined);
  return { sql: keys.map((k, i) => `${k} = $${from + i}`), values: keys.map((k) => change[k]) };
}

function repoFor(scope) {
  const own = scope === "own";
  const t = (name) => `${own ? "" : "platform."}reference_${name}`;
  const docCols = own ? `${DOC_COLS}, ${OWN_COLS}` : DOC_COLS;

  /**
   * Documents with their editions and files. `removed`: the company's Trash
   * instead of its shelf; the two are never in one answer.
   */
  async function documents(db, { id = null, removed = false } = {}) {
    const params = [];
    const where = [];
    if (own) where.push(`removed_at IS ${removed ? "NOT NULL" : "NULL"}`);
    if (id) where.push(`document_id = $${params.push(id)}`);
    const { rows: docs } = await db.query(
      `SELECT ${docCols} FROM ${t("document")}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY COALESCE(title_en, title_fr)`,
      params,
    );
    if (!docs.length) return [];
    const { rows: editions } = await db.query(
      `SELECT edition_id, document_id, label, text_date, state, published_at, replaced_at
         FROM ${t("edition")} WHERE document_id = ANY($1::uuid[])
        ORDER BY COALESCE(replaced_at, published_at, created_at) DESC`,
      [docs.map((d) => d.document_id)],
    );
    const { rows: files } = editions.length
      ? await db.query(`SELECT ${FILE_COLS} FROM ${t("file")} WHERE edition_id = ANY($1::uuid[]) ORDER BY created_at`, [editions.map((e) => e.edition_id)])
      : { rows: [] };
    return docs.map((d) => ({
      ...d,
      editions: editions
        .filter((e) => e.document_id === d.document_id)
        .map((e) => ({ ...e, files: files.filter((f) => f.edition_id === e.edition_id).map((f) => ({ ...f, bytes: Number(f.bytes) })) })),
    }));
  }

  const one = async (db, id, options) => (await documents(db, { ...options, id }))[0] || null;

  async function createDocument(db, d, actorId) {
    const { rows } = await db.query(
      `INSERT INTO ${t("document")} (title_en, title_fr, topic, region, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING document_id`,
      [d.title_en || null, d.title_fr || null, d.topic, d.region, actorId || null],
    );
    return rows[0].document_id;
  }

  async function changeDocument(db, id, change) {
    const { sql, values } = assignments(change, ["title_en", "title_fr", "topic", "region"], 2);
    if (sql.length) await db.query(`UPDATE ${t("document")} SET ${sql.join(", ")}, updated_at = now() WHERE document_id = $1`, [id, ...values]);
  }

  /** Locks the document for the rest of the transaction: two people publishing at once take turns. */
  const lock = (db, id) => db.query(`SELECT 1 FROM ${t("document")} WHERE document_id = $1 FOR UPDATE`, [id]);

  async function createEdition(db, documentId, e, actorId) {
    const { rows } = await db.query(
      `INSERT INTO ${t("edition")} (document_id, label, text_date, created_by) VALUES ($1,$2,$3,$4) RETURNING edition_id`,
      [documentId, e.label || null, e.text_date || null, actorId || null],
    );
    return rows[0].edition_id;
  }

  async function edition(db, id) {
    const { rows } = await db.query(
      `SELECT e.edition_id, e.document_id, e.label, e.text_date, e.state FROM ${t("edition")} e
         ${own ? `JOIN ${t("document")} d ON d.document_id = e.document_id AND d.removed_at IS NULL` : ""}
        WHERE e.edition_id = $1`,
      [id],
    );
    return rows[0] || null;
  }

  async function changeEdition(db, id, change) {
    const { sql, values } = assignments(change, ["label", "text_date"], 2);
    if (sql.length) await db.query(`UPDATE ${t("edition")} SET ${sql.join(", ")}, updated_at = now() WHERE edition_id = $1`, [id, ...values]);
  }

  const deleteEdition = (db, id) => db.query(`DELETE FROM ${t("edition")} WHERE edition_id = $1`, [id]);

  const replaceOthers = (db, documentId, keep) =>
    db.query(
      `UPDATE ${t("edition")} SET state = 'replaced', replaced_at = now(), updated_at = now()
        WHERE document_id = $1 AND state = 'published' AND edition_id <> $2`,
      [documentId, keep],
    );

  const publishEdition = (db, id, actorId) =>
    db.query(
      `UPDATE ${t("edition")}
          SET state = 'published', published_at = COALESCE(published_at, now()), published_by = COALESCE(published_by, $2), updated_at = now()
        WHERE edition_id = $1`,
      [id, actorId || null],
    );

  const unpublishEdition = (db, id) =>
    db.query(`UPDATE ${t("edition")} SET state = 'draft', published_at = NULL, published_by = NULL, updated_at = now() WHERE edition_id = $1`, [id]);

  async function createFile(db, f) {
    const { rows } = await db.query(
      `INSERT INTO ${t("file")} (edition_id, file_name, storage_key, bytes, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING file_id`,
      [f.editionId, f.name, f.key, f.bytes, f.actorId || null],
    );
    return rows[0].file_id;
  }

  async function file(db, id) {
    const { rows } = await db.query(
      `SELECT ${FILE_COLS.split(",").map((c) => `f.${c.trim()}`).join(", ")}, e.state, e.document_id, d.title_en, d.title_fr, e.label
              ${own ? ", d.removed_at" : ", NULL::timestamptz AS removed_at"}
         FROM ${t("file")} f JOIN ${t("edition")} e USING (edition_id) JOIN ${t("document")} d USING (document_id)
        WHERE f.file_id = $1`,
      [id],
    );
    return rows[0] ? { ...rows[0], bytes: Number(rows[0].bytes) } : null;
  }

  async function changeFile(db, id, change) {
    const { sql, values } = assignments(change, ["language", "source_name", "source_url", "right_to_share", "permission_note"], 2);
    if (sql.length) await db.query(`UPDATE ${t("file")} SET ${sql.join(", ")}, updated_at = now() WHERE file_id = $1`, [id, ...values]);
  }

  async function deleteFiles(db, ids) {
    if (ids.length) await db.query(`DELETE FROM ${t("file")} WHERE file_id = ANY($1::uuid[])`, [ids]);
  }

  const goLive = (db, ids) => db.query(`UPDATE ${t("file")} SET live = true, updated_at = now() WHERE file_id = ANY($1::uuid[])`, [ids]);

  /** What was read in a file. A language a person already chose is kept. */
  async function saveWords(db, id, { state, language = null, pages: count = null, chapters: contents = [], words = [], map = null }) {
    await db.query(
      `UPDATE ${t("file")}
          SET words_state = $2, words_at = now(), language_found = $3, language = COALESCE(language, $3), pages = COALESCE($4, pages),
              chapters = $5::jsonb, page_map = $6, updated_at = now()
        WHERE file_id = $1`,
      [id, state, language, count, JSON.stringify(contents), map],
    );
    await db.query(`DELETE FROM ${t("page")} WHERE file_id = $1`, [id]);
    if (!words.length) return;
    await db.query(
      `INSERT INTO ${t("page")} (file_id, page, language, words)
       SELECT $1, x.page, x.language, x.words FROM jsonb_to_recordset($2::jsonb) AS x(page int, language text, words text)`,
      [id, JSON.stringify(words)],
    );
  }

  /** The words of a file, page by page. */
  async function pages(db, id) {
    const { rows } = await db.query(`SELECT page, words FROM ${t("page")} WHERE file_id = $1 ORDER BY page`, [id]);
    return rows;
  }

  /** Where its pages are, zipped (services/pdf-map.js), or null. */
  async function pageMap(db, id) {
    const { rows } = await db.query(`SELECT page_map FROM ${t("file")} WHERE file_id = $1`, [id]);
    return rows[0] ? rows[0].page_map : null;
  }

  /** Its own table of contents. */
  async function chapters(db, id) {
    const { rows } = await db.query(`SELECT chapters FROM ${t("file")} WHERE file_id = $1`, [id]);
    return rows[0] ? rows[0].chapters : [];
  }

  /** Files whose words were never read: a worker that was away, or stopped half way. */
  async function unread(db, minutes) {
    const { rows } = await db.query(
      `SELECT file_id FROM ${t("file")} WHERE words_state = 'reading' AND created_at < now() - make_interval(mins => $1) ORDER BY created_at LIMIT 50`,
      [minutes],
    );
    return rows.map((r) => r.file_id);
  }

  /* ── uploads ── */

  const UPLOAD_COLS = "upload_id, edition_id, file_name, storage_key, multipart_id, total_bytes, piece_bytes, piece_count, pieces";

  async function createUpload(db, u) {
    const { rows } = await db.query(
      `INSERT INTO ${t("upload")} (edition_id, file_name, storage_key, multipart_id, total_bytes, piece_bytes, piece_count, started_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING upload_id`,
      [u.editionId, u.name, u.key, u.multipartId, u.totalBytes, u.pieceBytes, u.pieceCount, u.actorId || null],
    );
    return rows[0].upload_id;
  }

  async function upload(db, id) {
    const { rows } = await db.query(`SELECT ${UPLOAD_COLS} FROM ${t("upload")} WHERE upload_id = $1`, [id]);
    return rows[0] || null;
  }

  const recordPiece = (db, id, n, etag) =>
    db.query(`UPDATE ${t("upload")} SET pieces = pieces || jsonb_build_object($2::text, $3::text) WHERE upload_id = $1`, [id, String(n), etag]);

  /** True for the one caller that took it: a Finish pressed twice makes one file. */
  async function takeUpload(db, id) {
    const { rowCount } = await db.query(`DELETE FROM ${t("upload")} WHERE upload_id = $1`, [id]);
    return rowCount > 0;
  }

  async function staleUploads(db, hours) {
    const { rows } = await db.query(`SELECT ${UPLOAD_COLS} FROM ${t("upload")} WHERE started_at < now() - make_interval(hours => $1)`, [hours]);
    return rows;
  }

  async function uploadsOf(db, documentId) {
    const { rows } = await db.query(
      `SELECT ${UPLOAD_COLS} FROM ${t("upload")} WHERE edition_id IN (SELECT edition_id FROM ${t("edition")} WHERE document_id = $1)`,
      [documentId],
    );
    return rows;
  }

  /* ── leaving ── */

  const deleteDocument = (db, id) => db.query(`DELETE FROM ${t("document")} WHERE document_id = $1`, [id]);

  /** The name is kept beside the id: the Trash still says who, after they have left. */
  const setRemoved = (db, id, removed, userId = null) =>
    db.query(
      `UPDATE reference_document
          SET removed_at = CASE WHEN $2::boolean THEN now() END, removed_by = $3::uuid,
              removed_by_name = (SELECT full_name FROM app_user WHERE user_id = $3::uuid), updated_at = now()
        WHERE document_id = $1`,
      [id, removed, userId],
    );

  async function removedBefore(db, days) {
    const { rows } = await db.query("SELECT document_id FROM reference_document WHERE removed_at < now() - make_interval(days => $1)", [days]);
    return rows.map((r) => r.document_id);
  }

  /** A Library document has one name. Its text turns out to be French: so is its name, until somebody has published it. */
  const nameInFrench = (db, fileId) =>
    db.query(
      `UPDATE reference_document d SET title_fr = d.title_en, title_en = NULL, updated_at = now()
         FROM reference_edition e JOIN reference_file f ON f.edition_id = e.edition_id
        WHERE f.file_id = $1 AND d.document_id = e.document_id AND e.state = 'draft'
          AND d.moved_from_doc_id IS NOT NULL AND d.title_fr IS NULL
          AND NOT EXISTS (SELECT 1 FROM reference_edition p WHERE p.document_id = d.document_id AND p.state <> 'draft')`,
      [fileId],
    );
  const setMovedFrom = (db, id, docId) => db.query("UPDATE reference_document SET moved_from_doc_id = $2 WHERE document_id = $1", [id, docId]);

  async function madeFrom(db, docId) {
    const { rows } = await db.query("SELECT document_id FROM reference_document WHERE moved_from_doc_id = $1 AND removed_at IS NULL LIMIT 1", [docId]);
    return rows[0] ? rows[0].document_id : null;
  }

  return {
    documents, one, createDocument, changeDocument, lock, createEdition, edition, changeEdition, deleteEdition, replaceOthers, publishEdition,
    unpublishEdition, createFile, file, changeFile, deleteFiles, goLive, saveWords, pages, pageMap, chapters, unread, createUpload, upload, recordPiece, takeUpload,
    staleUploads, uploadsOf, deleteDocument,
    ...(own ? { setRemoved, removedBefore, setMovedFrom, nameInFrench, madeFrom } : {}),
  };
}

module.exports = { repoFor };
