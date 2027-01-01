/**
 * Document vault repository (MOD-64). All SQL for document_vault lives here
 * (CONVENTIONS: the repo is the only place with SQL). Capture is create-once by
 * entity_ref, then update-in-sync (version_no bumps) — see BUILD_CONVENTIONS §3.
 */
"use strict";
const { insertOne, getById, page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const library = require("./document_vault.library");
const trash = require("./document_vault.trash");
const { atomically } = require("../../../shared/db/tx");
const { sortable } = require("../../../shared/records/changed-at");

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

/**
 * A page the platform draws, never a file somebody uploaded: those are named
 * `…/vault/doc_…` (document_vault.service createDocument). A scan of the signed
 * paper is kept under the paper's own reference. Once a correction had taken the
 * drawn page out of force it was the oldest file left, and the next version was
 * written over the client's signature.
 */
const DRAWN_HERE = "storage_path NOT LIKE '%/vault/doc\\_%'";

/** A record's own file: the one in force, never one a correction replaced (15950), nor one somebody uploaded. */
async function getByRef(client, entityRef) {
  const { rows } = await client.query(
    `SELECT * FROM document_vault WHERE entity_ref = $1 AND replaced_at IS NULL AND ${DRAWN_HERE} ORDER BY created_at ASC LIMIT 1`,
    [entityRef],
  );
  return rows[0] || null;
}

/** The signed file a correction took out of force last, or null: what this record's next file replaces. */
async function replacedByRef(client, entityRef) {
  const { rows } = await client.query(
    "SELECT doc_id FROM document_vault WHERE entity_ref = $1 AND replaced_at IS NOT NULL ORDER BY replaced_at DESC LIMIT 1",
    [entityRef],
  );
  return rows[0] ? rows[0].doc_id : null;
}

function insert(client, data) {
  return insertOne(client, "document_vault", data);
}

async function updateSync(client, docId, { storagePath, contentHash, docType, status, replaces = null }) {
  const { rows } = await client.query(
    "UPDATE document_vault SET storage_path = $2, content_hash = COALESCE($3, content_hash), " +
      "doc_type = COALESCE($4, doc_type), status = COALESCE($5, status), " +
      "replaces_doc_id = COALESCE(replaces_doc_id, $6), version_no = version_no + 1, updated_at = now() WHERE doc_id = $1 RETURNING *",
    [docId, storagePath, contentHash, docType, status, replaces],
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

/** The party a document in the Trash belonged to, from its snapshot (15180). */
const TRASH_PARTY = `CASE dv.trash_payload->>'kind'
    WHEN 'client' THEN (SELECT x.name FROM client_master x WHERE x.client_id = (dv.trash_payload->>'party_id')::uuid)
    WHEN 'supplier' THEN (SELECT x.name FROM supplier_master x WHERE x.supplier_id = (dv.trash_payload->>'party_id')::uuid)
    WHEN 'entity' THEN (SELECT x.legal_name FROM corporate_entity x WHERE x.entity_id = (dv.trash_payload->>'party_id')::uuid)
    WHEN 'employee' THEN (SELECT x.full_name FROM staff_seen x WHERE x.employee_id = (dv.trash_payload->>'party_id')::uuid)
  END`;

/**
 * Which kind of document a row is for Remove (document_vault.trash.js KINDS):
 * a paper on a client's, supplier's, entity's or employee's record, or a file
 * of the Library alone. The list offers Remove only on the rows a reader may
 * remove (Library audit X-03).
 */
const REMOVE_KIND = `CASE
    WHEN dv.trashed_at IS NOT NULL THEN dv.trash_payload->>'kind'
    ${Object.entries(trash.KINDS).map(([kind, k]) =>
    `WHEN EXISTS (SELECT 1 FROM ${k.table} x WHERE x.vault_id = dv.doc_id${k.archive ? " AND x.is_active" : ""}) THEN '${kind}'`).join("\n    ")}
    ELSE 'library' END`;

/** A row that holds a file: a placeholder captured before its bytes is not one. */
const HAS_FILE = "dv.storage_path NOT LIKE 'pending://%'";

/** The most words of a search, each held to the row. */
const MAX_WORDS = 8;

/** The library's own facts about the rows named, in the order asked. */
async function libraryRows(client, ids) {
  if (!ids.length) return [];
  return withoutJit(client, () => namedRows(client, ids));
}

const ORDER = sortable("document_vault", "dv", { created_at: "dv.created_at", trashed_at: "dv.trashed_at" });

async function namedRows(client, ids) {
  const c = library.columns();
  const { rows } = await client.query(
    `SELECT dv.doc_id, dv.doc_type, dv.entity_ref, dv.status, dv.version_no, dv.created_at, dv.updated_at,
            dv.original_name, dv.uploaded_by, dv.storage_path, dv.client_id, dv.dossier_id, dv.content_hash,
            dv.title, dv.tags, dv.expires_on, dv.replaces_doc_id, dv.doc_type_ref_id,
            dv.original_until, dv.original_bytes,
            ${library.SIGNED} AS signed, NOT ${library.CURRENT} AS replaced,
            ${c.type_label} AS type_label, ${c.type_label_fr} AS type_label_fr,
            -- A document in the Trash has lost its record (DOC-15): its number and
            -- party are read from the snapshot Restore will put back.
            COALESCE(${c.number}, dv.trash_payload->'row'->>'document_number', dv.trash_payload->'row'->>'title') AS number,
            ${REMOVE_KIND} AS remove_kind,
            COALESCE(${c.party}, ${TRASH_PARTY}) AS party, ${c.area} AS area,
            dv.trashed_at, dv.trash_payload->>'kind' AS trash_kind,
            (SELECT u.full_name FROM person_seen u WHERE u.user_id = dv.trashed_by) AS trashed_by_name,
            ${c.category} AS category, ${c.file_name} AS file_name, ${c.mail_subject} AS mail_subject,
            ${c.corporate_entity} AS corporate_entity_id,
            r.p AS ref_prefix, r.rid AS ref_id, ${c.client_ref} AS client_ref, ${c.supplier_ref} AS supplier_ref,
            ${c.subject_employee} AS subject_employee, ${c.expires} AS expires, ${ORDER.changed},
            (SELECT u.full_name FROM person_seen u WHERE u.user_id = dv.uploaded_by) AS uploaded_by_name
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

/** The library's filters, as SQL over `dv`, `r` and `h`, binding onto `params`. */
function filtersOf(reach, q, params, c) {
  const bind = (v, cast) => {
    params.push(v);
    return `$${params.length}::${cast}`;
  };
  const wh = [HAS_FILE, library.CURRENT, `${c.category} = ${bind(q.tab === "mail" ? "mail" : "business", "text")}`];
  wh.push(library.readable(reach, params, c));
  // The Trash (DOC-15) is its own list: what this reader could open AND may
  // remove (owner answer 5, 10/12/2026). Every other list leaves it out.
  if (truthy(q.trash)) {
    const may = reach.removable || { all: false, modules: [] };
    wh.push("dv.trashed_at IS NOT NULL");
    // Deleted for good but kept for the email or record still using it: gone
    // from the Trash too, never back in the Library.
    wh.push("(dv.trash_payload->>'deleted_for_good_at') IS NULL");
    // By the kind it was removed as, the same rule Restore applies: a reader
    // sees in the Trash what they could put back (Library audit D6).
    wh.push(`(dv.trash_payload->>'kind') = ANY(${bind(trash.kindsFor(reach.ceo ? { all: true } : may), "text[]")})`);
  } else wh.push("dv.trashed_at IS NULL");
  // Archived files are found with Status: Archived, and show their tag. The
  // everyday list leaves them out because the system archives its own
  // leftovers too (orphaned website pictures, unclaimed scans). The Trash
  // shows whatever was removed, archived or not.
  if (q.status) wh.push(`dv.status = ${bind(String(q.status).toUpperCase(), "text")}`);
  else if (!truthy(q.trash)) wh.push("dv.status <> 'ARCHIVED'");
  if (q.area) wh.push(`${c.area} = ${bind(q.area, "text")}`);
  if (q.doc_type) wh.push(`dv.doc_type = ${bind(q.doc_type, "text")}`);
  if (q.entity_ref) wh.push(`dv.entity_ref = ${bind(q.entity_ref, "text")}`);
  if (q.dossier_id) wh.push(`dv.dossier_id = ${bind(q.dossier_id, "uuid")}`);
  if (q.client_id) wh.push(`dv.client_id = ${bind(q.client_id, "uuid")}`);
  if (truthy(q.mine)) wh.push(`dv.uploaded_by = ${bind(reach.userId, "uuid")}`);
  if (q.from) wh.push(`dv.created_at >= ${bind(q.from, "date")}`);
  if (q.to) wh.push(`dv.created_at < ${bind(q.to, "date")} + 1`);
  if (q.format && library.FORMATS[q.format]) wh.push(library.FORMATS[q.format]);
  if (truthy(q.signed)) wh.push(library.SIGNED);
  if (q.expiry === "soon") wh.push(`${c.expires} BETWEEN (SELECT company_today()) AND (SELECT company_today()) + ${EXPIRING_DAYS}`);
  if (q.expiry === "expired") wh.push(`${c.expires} < (SELECT company_today())`);
  if (truthy(q.recent)) wh.push("seen.at IS NOT NULL");
  if (q.belongs_kind && q.belongs_id) {
    const id = bind(q.belongs_id, "uuid");
    const by = {
      client: `${c.client_ref} = ${id}`,
      supplier: `${c.supplier_ref} = ${id}`,
      entity: `${c.corporate_entity} = ${id}`,
      employee: `${c.subject_employee} = ${id}`,
      dossier: `(dv.dossier_id = ${id} OR (r.p = 'dossier' AND r.rid = ${id}))`,
    }[q.belongs_kind];
    if (by) wh.push(by);
  }
  const words = String(q.q || "").split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
  for (const word of words) {
    wh.push(`h.text LIKE search_fold(${bind(`%${word.replace(/[\\%_]/g, (m) => `\\${m}`)}%`, "text")})`);
  }
  return { wh, words };
}

/** Expiring Soon: within this many days. The first reminder goes out at it. */
const EXPIRING_DAYS = 60;

/** A query-string flag: `1`, `true` or a real true. */
const truthy = (v) => v === true || v === "1" || v === "true";

/**
 * The searchable text is built once per row, in its own LATERAL, after the
 * cheap conditions: written into each word's condition it was planned once
 * per word, and a two-word search spent a second planning.
 */
const hayOf = (c, words) =>
  words.length
    ? `CROSS JOIN LATERAL (SELECT search_fold(concat_ws(' ', dv.original_name, dv.title, array_to_string(dv.tags, ' '), dv.doc_type, ${c.type_label}, ${c.number}, ${c.party}, ${c.mail_subject})) AS text) h`
    : "";

async function pageOf(client, reach, q) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const c = library.columns();
  const recent = truthy(q.recent);
  const seen = recent ? seenBy(reach, params) : "";
  const { wh, words } = filtersOf(reach, q, params, c);
  // Search by reference (CFG-03, 10/12/2026): the Signatures tab's lookup moved
  // here, so a search that IS a document's number puts that document first,
  // and the screen opens it. One word only: a number has no spaces.
  let exact = "";
  if (words.length === 1) {
    params.push(words[0]);
    exact = `(search_fold(coalesce(${c.number}, '')) = search_fold($${params.length}::text)) DESC,`;
  }
  const opensBy = `${recent ? "seen.at DESC, " : ""}${truthy(q.trash) ? "dv.trashed_at DESC, " : ""}dv.created_at DESC`;
  const { rows } = await client.query(
    `SELECT dv.doc_id, ${ORDER.changed}, ${TOTAL_COL}
       FROM document_vault dv ${library.REF_JOIN} ${hayOf(c, words)} ${seen}
      WHERE ${wh.join(" AND ")}
      ORDER BY ${exact} ${ORDER.by(q, opensBy)}, dv.doc_id DESC
      LIMIT $1 OFFSET $2`,
    params,
  );
  const { rows: ids, total } = splitTotal(rows);
  return { rows: await namedRows(client, ids.map((r) => r.doc_id)), total };
}

/**
 * The four tiles over what this reader may see on the tab: every document,
 * those added this month, those waiting for review, those signed. Counted
 * before the other filters, so a tile reads the same whatever is narrowed.
 */
function libraryTiles(client, reach, q = {}) {
  return withoutJit(client, async () => {
    const params = [];
    const c = library.columns();
    const { wh } = filtersOf(reach, { tab: q.tab }, params, c);
    const { rows } = await client.query(
      `SELECT count(*)::int AS all,
              count(*) FILTER (WHERE dv.created_at >= date_trunc('month', now()))::int AS this_month,
              count(*) FILTER (WHERE dv.status = 'PENDING')::int AS pending,
              count(*) FILTER (WHERE ${library.SIGNED})::int AS signed,
              count(*) FILTER (WHERE ${c.expires} BETWEEN (SELECT company_today()) AND (SELECT company_today()) + ${EXPIRING_DAYS})::int AS expiring,
              count(*) FILTER (WHERE ${c.expires} < (SELECT company_today()))::int AS expired
         FROM document_vault dv ${library.REF_JOIN}
        WHERE ${wh.join(" AND ")}`,
      params,
    );
    return rows[0];
  });
}

/**
 * Every version of a file, newest first: the files it replaced and the files
 * that replaced it, followed both ways from the one asked.
 */
async function versionsOf(client, docId) {
  const { rows } = await client.query(
    `WITH RECURSIVE back AS (
       SELECT dv.doc_id, dv.replaces_doc_id, 0 AS depth FROM document_vault dv WHERE dv.doc_id = $1::uuid
       UNION ALL
       SELECT p.doc_id, p.replaces_doc_id, b.depth + 1 FROM document_vault p JOIN back b ON p.doc_id = b.replaces_doc_id
        WHERE b.depth < 50
     ), fwd AS (
       SELECT dv.doc_id, 0 AS depth FROM document_vault dv WHERE dv.doc_id = $1::uuid
       UNION ALL
       SELECT n.doc_id, f.depth + 1 FROM document_vault n JOIN fwd f ON n.replaces_doc_id = f.doc_id
        WHERE f.depth < 50
     )
     SELECT dv.doc_id, dv.version_no, dv.created_at, dv.original_name, dv.status,
            (SELECT u.full_name FROM person_seen u WHERE u.user_id = dv.uploaded_by) AS uploaded_by_name
       FROM document_vault dv
      WHERE dv.doc_id IN (SELECT doc_id FROM back UNION SELECT doc_id FROM fwd)
      ORDER BY dv.version_no DESC, dv.created_at DESC`,
    [docId],
  );
  return rows;
}

/** Title, area, tags, expiry and version of a file filed on the library. */
async function updateFiling(client, docId, patch) {
  const sets = [];
  const params = [docId];
  const cols = [["title", "text"], ["area", "text"], ["tags", "text[]"], ["expires_on", "date"], ["replaces_doc_id", "uuid"], ["version_no", "int"]];
  for (const [col, cast] of cols) {
    if (patch[col] === undefined) continue;
    params.push(patch[col]);
    sets.push(`${col} = $${params.length}::${cast}`);
  }
  if (!sets.length) return get(client, docId);
  const { rows } = await client.query(
    `UPDATE document_vault SET ${sets.join(", ")}, updated_at = now() WHERE doc_id = $1 RETURNING *`,
    params,
  );
  return rows[0];
}

/**
 * Recent: when this reader last opened or downloaded each file. Joined only
 * for the Recent view, whose filter keeps the files they have seen.
 */
function seenBy(reach, params) {
  params.push(reach.userId);
  return `LEFT JOIN LATERAL (
      SELECT max(a.created_at) AS at FROM document_activity a
       WHERE a.doc_id = dv.doc_id AND a.user_id = $${params.length}::uuid AND a.action IN ('OPENED', 'DOWNLOADED')
    ) seen ON true`;
}

/** What a person can do to a file, as the activity log records it. */
const ACTIONS = ["OPENED", "DOWNLOADED", "UPLOADED", "NEW_VERSION", "ARCHIVED"];

/** An open within this long of the same person's last open is not a new line. */
const OPEN_QUIET_MINUTES = 10;

/**
 * One line of a file's activity. An open (`OPENED`) is skipped when the same
 * person opened the same file in the last ten minutes, so paging a list does
 * not write a line per glance.
 */
async function logActivity(client, { docId, userId = null, action }) {
  if (!ACTIONS.includes(action)) throw new Error(`document activity: unknown action ${action}`);
  const { rowCount } = await client.query(
    // clock_timestamp, not now(): two lines written in one transaction (an
    // upload and its first open) keep the order they happened in.
    `INSERT INTO document_activity (doc_id, user_id, action, created_at)
     SELECT $1::uuid, $2::uuid, $3::text, clock_timestamp()
      WHERE $3::text <> 'OPENED' OR NOT EXISTS (
        SELECT 1 FROM document_activity a
         WHERE a.doc_id = $1::uuid AND a.user_id IS NOT DISTINCT FROM $2::uuid AND a.action = 'OPENED'
           AND a.created_at > now() - make_interval(mins => ${OPEN_QUIET_MINUTES})
      )`,
    [docId, userId, action],
  );
  return rowCount > 0;
}

/**
 * The Activity view: every line on a file this reader may read, newest first.
 * The rule that hides a payslip from the list hides who opened it too.
 * `q.action`, `q.user_id`, `q.doc_id`, `q.from`, `q.to` narrow.
 */
function activityPage(client, reach, q = {}) {
  return withoutJit(client, async () => {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const bind = (v, cast) => {
      params.push(v);
      return `$${params.length}::${cast}`;
    };
    const c = library.columns();
    const wh = [HAS_FILE, library.readable(reach, params, c)];
    const action = String(q.action || "").toUpperCase();
    if (ACTIONS.includes(action)) wh.push(`a.action = ${bind(action, "text")}`);
    if (q.user_id) wh.push(`a.user_id = ${bind(q.user_id, "uuid")}`);
    if (q.doc_id) wh.push(`a.doc_id = ${bind(q.doc_id, "uuid")}`);
    if (q.from) wh.push(`a.created_at >= ${bind(q.from, "date")}`);
    if (q.to) wh.push(`a.created_at < ${bind(q.to, "date")} + 1`);
    const { rows } = await client.query(
      `SELECT a.activity_id, a.doc_id, a.user_id, a.action, a.created_at,
              (SELECT u.full_name FROM person_seen u WHERE u.user_id = a.user_id) AS user_name, ${TOTAL_COL}
         FROM document_activity a
         JOIN document_vault dv ON dv.doc_id = a.doc_id ${library.REF_JOIN}
        WHERE ${wh.join(" AND ")}
        ORDER BY a.created_at DESC, a.activity_id DESC
        LIMIT $1 OFFSET $2`,
      params,
    );
    return splitTotal(rows);
  });
}

/** One file's activity, newest first. The route has checked who may read it. */
async function docActivity(client, docId, q = {}) {
  const { limit, offset } = page(q);
  const { rows } = await client.query(
    `SELECT a.activity_id, a.doc_id, a.user_id, a.action, a.created_at,
            (SELECT u.full_name FROM person_seen u WHERE u.user_id = a.user_id) AS user_name, ${TOTAL_COL}
       FROM document_activity a
      WHERE a.doc_id = $3::uuid
      ORDER BY a.created_at DESC, a.activity_id DESC
      LIMIT $1 OFFSET $2`,
    [limit, offset, docId],
  );
  return splitTotal(rows);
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

/** Which of these files state somebody's pay (library.STATES_PAY). */
async function statingPay(client, docIds) {
  const ids = (docIds || []).filter(Boolean);
  if (!ids.length) return new Set();
  const { rows } = await client.query(
    `SELECT dv.doc_id FROM document_vault dv ${library.REF_JOIN} WHERE dv.doc_id = ANY($1::uuid[]) AND ${library.STATES_PAY} IS NOT FALSE`,
    [ids],
  );
  return new Set(rows.map((r) => r.doc_id));
}

/** Whose each of these documents is, for a rule that asks only that. */
async function refsOf(client, docIds) {
  return (await client.query("SELECT doc_id, entity_ref FROM document_vault WHERE doc_id = ANY($1::uuid[])", [docIds])).rows;
}

/** Those of these documents this reader may open: the same rule, asked once for a whole list. */
function readableAmong(client, reach, docIds) {
  return withoutJit(client, async () => {
    const params = [docIds];
    const cond = library.readable(reach, params);
    const { rows } = await client.query(
      `SELECT dv.doc_id FROM document_vault dv ${library.REF_JOIN} WHERE dv.doc_id = ANY($1::uuid[]) AND ${cond}`,
      params,
    );
    return rows.map((r) => r.doc_id);
  });
}

/* What an upload says it belongs to (document_vault.filing.js). */

/**
 * The operations file a document is being attached to: its id and its client,
 * or null. A draft too: the new-file window attaches to the file it is still
 * filling in.
 */
async function fileToAttachTo(client, dossierId) {
  const { rows } = await client.query("SELECT dossier_id, client_id FROM dossier WHERE dossier_id = $1", [dossierId]);
  return rows[0] || null;
}

/** The papers of a file that have a record of their own, which a signed copy goes on. */
const FILE_PAPERS = {
  transit_order: "SELECT 1 FROM transit_order WHERE transit_order_id = $1 AND dossier_id = $2",
  delivery_note: "SELECT 1 FROM delivery_note WHERE delivery_note_id = $1 AND dossier_id = $2",
};
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Whether that record is a paper of that file. */
async function isPaperOfFile(client, { kind, id, dossierId }) {
  if (!Object.prototype.hasOwnProperty.call(FILE_PAPERS, kind) || !UUID.test(id)) return false;
  return (await client.query(FILE_PAPERS[kind], [id, dossierId])).rows.length > 0;
}

/** The code of one entry of the company's list of document types, or null. */
async function documentTypeCode(client, refId) {
  const { rows } = await client.query("SELECT code FROM dictionary_ref WHERE ref_id = $1 AND kind = 'DOCUMENT_TYPE'", [refId]);
  return rows[0] ? rows[0].code : null;
}

module.exports = {
  DRAWN_HERE, getByRef, replacedByRef, insert, updateSync, get, list, listPaged, archive,
  fileToAttachTo, isPaperOfFile, documentTypeCode,
  libraryPage, libraryRows, libraryTiles, versionsOf, updateFiling, isReadable, readableAmong, statingPay, refsOf,
  logActivity, activityPage, docActivity, ACTIONS, EXPIRING_DAYS,
};
