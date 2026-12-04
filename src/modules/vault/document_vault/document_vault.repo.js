/**
 * Document vault repository (MOD-64). All SQL for document_vault lives here
 * (CONVENTIONS: the repo is the only place with SQL). Capture is create-once by
 * entity_ref, then update-in-sync (version_no bumps) — see BUILD_CONVENTIONS §3.
 */
"use strict";
const { insertOne, getById, page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const library = require("./document_vault.library");
const { atomically } = require("../../../shared/db/tx");

/**
 * Run a library read with PostgreSQL's JIT off for its transaction.
 *
 * The readable rule and the names are one CASE over every kind of record, so
 * the planner prices a page in the hundreds of thousands, past the default
 * `jit_above_cost`, and then spends a second compiling a query that touches 25
 * rows in a millisecond (measured: 918 ms of 918 ms on an empty vault). Off for
 * these reads only, and only until their transaction ends.
 */
function withoutJit(client, fn) {
  return atomically(client, async () => {
    await client.query("SELECT set_config('jit', 'off', true)");
    return fn();
  });
}

async function getByRef(client, entityRef) {
  const { rows } = await client.query(
    "SELECT * FROM document_vault WHERE entity_ref = $1 ORDER BY created_at ASC LIMIT 1",
    [entityRef],
  );
  return rows[0] || null;
}

function insert(client, data) {
  return insertOne(client, "document_vault", data);
}

async function updateSync(client, docId, { storagePath, contentHash, docType, status }) {
  const { rows } = await client.query(
    "UPDATE document_vault SET storage_path = $2, content_hash = COALESCE($3, content_hash), " +
      "doc_type = COALESCE($4, doc_type), status = COALESCE($5, status), " +
      "version_no = version_no + 1, updated_at = now() WHERE doc_id = $1 RETURNING *",
    [docId, storagePath, contentHash, docType, status],
  );
  return rows[0];
}

const get = (client, id) => getById(client, "document_vault", "doc_id", id);

async function listPaged(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.entity_ref) { params.push(q.entity_ref); wh.push("entity_ref = $" + params.length); }
  if (q.doc_type) { params.push(q.doc_type); wh.push("doc_type = $" + params.length); }
  if (q.status) { params.push(q.status); wh.push("status = $" + params.length); }
  if (typeof q.q === "string" && q.q.trim()) {
    params.push("%" + q.q.trim() + "%");
    const term = "$" + params.length;
    // Keep the Vault register's existing client search semantics, but apply the
    // match before LIMIT so older documents remain findable on every page.
    wh.push(`(doc_type ILIKE ${term} OR entity_ref ILIKE ${term} OR folder_ref ILIKE ${term})`);
  }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT *, ${TOTAL_COL} FROM document_vault ${where} ORDER BY created_at DESC, doc_id DESC LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

// Keep the row-array contract for AI and other service consumers. The HTTP
// register uses listPaged so it can expose X-Total-Count without changing this.
async function list(client, q = {}) {
  return (await listPaged(client, q)).rows;
}

/** Soft-delete: the vault is compliance evidence, so we archive rather than
 *  hard-delete (keeps content_hash + storage_path for later audit). */
async function archive(client, id) {
  const { rows } = await client.query(
    "UPDATE document_vault SET status = 'ARCHIVED', updated_at = now() WHERE doc_id = $1 RETURNING *", [id]);
  return rows[0] || null;
}

/* ------------------------------------------------------------------ *
 * The Documents library (document_vault.library.js): rows a reader may see,
 * named from their records, paged at 25.
 * ------------------------------------------------------------------ */

/** A row that holds a file: a placeholder captured before its bytes is not one. */
const HAS_FILE = "dv.storage_path NOT LIKE 'pending://%'";

/** The most words of a search, each held to the row. */
const MAX_WORDS = 8;

/** The library's own facts about the rows named, in the order asked. */
async function libraryRows(client, ids) {
  if (!ids.length) return [];
  return withoutJit(client, () => namedRows(client, ids));
}

async function namedRows(client, ids) {
  const c = library.columns();
  const { rows } = await client.query(
    `SELECT dv.doc_id, dv.doc_type, dv.entity_ref, dv.status, dv.version_no, dv.created_at, dv.updated_at,
            dv.original_name, dv.uploaded_by, dv.storage_path, dv.client_id, dv.dossier_id, dv.content_hash,
            ${c.type_label} AS type_label, ${c.number} AS number, ${c.party} AS party, ${c.area} AS area,
            ${c.category} AS category, ${c.file_name} AS file_name, ${c.mail_subject} AS mail_subject,
            ${c.corporate_entity} AS corporate_entity_id,
            (SELECT u.full_name FROM app_user u WHERE u.user_id = dv.uploaded_by) AS uploaded_by_name
       FROM document_vault dv ${library.REF_JOIN}
      WHERE dv.doc_id = ANY($1::uuid[])`,
    [ids],
  );
  const byId = new Map(rows.map((row) => [String(row.doc_id), row]));
  return ids.map((id) => byId.get(String(id))).filter(Boolean);
}

/**
 * One page of the library for one reader. `q.tab` is `documents` (business
 * documents) or `mail` (mail attachments); `q.status` VERIFIED, PENDING or
 * ARCHIVED (archived rows show only when asked for); `q.area` and `q.doc_type`
 * narrow; `q.q` holds every word to the row's name, number, party, type or file.
 */
function libraryPage(client, reach, q = {}) {
  return withoutJit(client, () => pageOf(client, reach, q));
}

async function pageOf(client, reach, q) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const c = library.columns();
  const bind = (v, cast) => {
    params.push(v);
    return `$${params.length}::${cast}`;
  };
  const wh = [HAS_FILE, `${c.category} = ${bind(q.tab === "mail" ? "mail" : "business", "text")}`];
  wh.push(library.readable(reach, params, c));
  if (q.status) wh.push(`dv.status = ${bind(String(q.status).toUpperCase(), "text")}`);
  else wh.push("dv.status <> 'ARCHIVED'");
  if (q.area) wh.push(`${c.area} = ${bind(q.area, "text")}`);
  if (q.doc_type) wh.push(`dv.doc_type = ${bind(q.doc_type, "text")}`);
  if (q.entity_ref) wh.push(`dv.entity_ref = ${bind(q.entity_ref, "text")}`);
  if (q.dossier_id) wh.push(`dv.dossier_id = ${bind(q.dossier_id, "uuid")}`);
  if (q.client_id) wh.push(`dv.client_id = ${bind(q.client_id, "uuid")}`);
  const words = String(q.q || "").split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
  // The searchable text is built once per row, in its own LATERAL, after the
  // cheap conditions: written into each word's condition it was planned once
  // per word, and a two-word search spent a second planning.
  const hay = words.length
    ? `CROSS JOIN LATERAL (SELECT search_fold(concat_ws(' ', dv.original_name, dv.doc_type, ${c.type_label}, ${c.number}, ${c.party}, ${c.mail_subject})) AS text) h`
    : "";
  const matched = words.map((word) => `h.text LIKE search_fold(${bind(`%${word.replace(/[\\%_]/g, (m) => `\\${m}`)}%`, "text")})`);
  const { rows } = await client.query(
    `SELECT dv.doc_id, ${TOTAL_COL}
       FROM document_vault dv ${library.REF_JOIN} ${hay}
      WHERE ${wh.concat(matched).join(" AND ")}
      ORDER BY dv.created_at DESC, dv.doc_id DESC
      LIMIT $1 OFFSET $2`,
    params,
  );
  const { rows: ids, total } = splitTotal(rows);
  return { rows: await namedRows(client, ids.map((r) => r.doc_id)), total };
}

/** Whether this reader may read this document (any status, placeholder or not). */
function isReadable(client, reach, docId) {
  return withoutJit(client, () => readableOne(client, reach, docId));
}

async function readableOne(client, reach, docId) {
  const params = [docId];
  const cond = library.readable(reach, params);
  const { rows } = await client.query(
    `SELECT 1 FROM document_vault dv ${library.REF_JOIN} WHERE dv.doc_id = $1::uuid AND ${cond}`,
    params,
  );
  return rows.length > 0;
}

module.exports = { getByRef, insert, updateSync, get, list, listPaged, archive, libraryPage, libraryRows, isReadable };
