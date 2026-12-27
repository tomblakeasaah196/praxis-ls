/**
 * The files a purge takes (step 5 of plan.js): what is filed under a record,
 * what a record points at, and every earlier version of each.
 *
 * WHOSE FILE IS IT. A Library row belongs to the record its reference names.
 * A purged row may also point at a file that is not its own (a payment request
 * showing the supplier's invoice, an email carrying a Library document), so a
 * file found by a pointer goes only when it is filed under nothing that stays
 * and nothing else points at it. A document of an operation file that belongs
 * to a paper the admin unticked stays with that paper.
 *
 * EMAILS THAT STAY KEEP THEIR FILES. What somebody SENT US is the email's own
 * file, wherever the Library filed it: it stays, and only stops naming the
 * record. The paper's own PDF, attached to an email we sent, goes with the
 * paper: the email stays, with its attachment's name and without its file.
 *
 * EARLIER VERSIONS. Printing a paper again replaces the path on its Library
 * row, and the old path is then only in the audit trail. Without reading it
 * there, a purged paper's old PDFs would stay in the storage for good.
 */
"use strict";

const crypto = require("crypto");
const catalogue = require("./catalogue");
const links = require("./links");
const { REF_ID } = require("./traces");

/** A column that holds a Library document, or a list of them, though no foreign key says so. */
const FILE_COLUMN = /(vault|doc)_ids?$/;
/** Rows that merely carry a file: they never stop it from going. */
const CARRIERS = new Set(["email_attachment", "email_send_log", "media_attachment", "document_activity", "document_vault", "secure_link"]);
/** A party's own papers are what somebody sent us as often as what we made. */
const PARTY_REFS = new Set(["client", "supplier", "lead"]);
/** A record whose file may be filed under what it belongs to instead of under it: a client's document, an applicant's CV. */
const PARTY_PAPER = { client_document: "client_id", supplier_document: "supplier_id", entity_document: "entity_id", job_applicant: "vacancy_id" };

/**
 * A person's CV or paper is theirs wherever it was filed. The same CV serves
 * every job they were put forward for, and the Library filed it under the first
 * one: while any of these still holds it, it stays, filed under that person.
 */
const PEOPLE_REFS = new Set(["vacancy", "applicant", "job_applicant"]);
const HOLDS_PAPERS = [
  ["job_applicant", "cv_vault_id", (r) => `applicant:${r.applicant_id}`],
  ["candidate_document", "vault_doc_id", (r) => `applicant:${r.applicant_id}`],
  ["employee_document", "vault_id", (r) => `employee:${r.employee_id}`],
  ["talent_pool", "cv_vault_id", () => "careers:talent-pool"],
];

function fileRules(c, h, { mailChoice, party }) {
  const pointers = []; // [table, column, is it a list]
  for (const fk of h.cat.referencing("document_vault")) pointers.push([fk.child_table, fk.child_col, false]);
  for (const [table, cols] of h.cat.undeclared()) {
    for (const l of cols) if (["uuid", "uuids"].includes(l.kind) && FILE_COLUMN.test(l.col)) pointers.push([table, l.col, l.kind === "uuids"]);
  }
  const columnsOf = new Map();
  for (const [t, col] of pointers) columnsOf.set(t, [...(columnsOf.get(t) || []), col]);

  /** true: it names a record that stays; false: it names nothing, or something gone; null: nobody can say. */
  async function filedElsewhere(ref) {
    const id = links.idIn(ref);
    if (!id || h.gone(id)) return false;
    const word = String(ref).split(":")[0];
    const known = require("../../../modules/vault/document_vault/document_vault.library").RECORDS;
    const spec = known[word] && known[word].same ? known[known[word].same] : known[word];
    const table = spec && spec.from ? spec.from.split(" ")[0] : word;
    const pk = /^[a-z_][a-z0-9_]*$/.test(table) ? h.cat.pkOf(table) : null;
    if (!pk || Array.isArray(pk)) return null;
    const { rowCount } = await c.query(`SELECT 1 FROM ${catalogue.ident(table)} WHERE ${catalogue.ident(pk)} = $1`, [id]);
    return rowCount > 0;
  }

  /** Does an email that stays carry this file as its own? */
  async function keepsMail(table, row) {
    if (table !== "document_vault" || !h.cat.pkOf("email_attachment")) return false;
    // "Delete their emails too": every email that carries a party's file goes.
    if (party && mailChoice === "delete") return false;
    const { rows } = await c.query("SELECT direction, email_message_id FROM email_attachment WHERE vault_id = $1 AND email_message_id IS NOT NULL", [row.doc_id]);
    const stay = rows.filter((a) => !h.taken(h.key("email_message", a.email_message_id)));
    if (!stay.length) return false;
    if (stay.some((a) => a.direction === "IN")) return true;
    const ownPaper = h.gone(links.idIn(row.entity_ref)) && !PARTY_REFS.has(String(row.entity_ref).split(":")[0]);
    return !ownPaper && mailChoice === "unlink";
  }

  /** The table of a row that stays and points at this file, or null. */
  async function usedBy(docId, except = new Set([...CARRIERS].filter((t) => t !== "email_attachment"))) {
    for (const [table, col, list] of pointers) {
      if (except.has(table)) continue;
      const pk = h.cat.pkOf(table);
      if (!pk) continue;
      const { rows } = await c.query(`SELECT * FROM ${catalogue.ident(table)} WHERE ${list ? `$1 = ANY(${catalogue.ident(col)})` : `${catalogue.ident(col)} = $1`} LIMIT 50`, [docId]);
      if (rows.some((r) => !h.taken(h.key(table, catalogue.idOf(pk, r))))) return table;
    }
    return null;
  }
  const pointedAt = async (docId) => (await usedBy(docId, CARRIERS)) !== null;

  /** The person a paper goes on belonging to: what it is filed under from now on, or null. */
  async function stillTheirs(f) {
    if (!PEOPLE_REFS.has(String(f.entity_ref).split(":")[0])) return null;
    for (const [table, col, refOf] of HOLDS_PAPERS) {
      const pk = h.cat.pkOf(table);
      if (!pk) continue;
      const { rows } = await c.query(`SELECT * FROM ${catalogue.ident(table)} WHERE ${catalogue.ident(col)} = $1 ORDER BY created_at LIMIT 50`, [f.doc_id]);
      const holder = rows.find((r) => !h.taken(h.key(table, r[pk])));
      if (holder) return refOf(holder);
    }
    return null;
  }

  /** Is it the file of this client's (supplier's, company's) document, filed under the client itself? */
  function ofItsPaper(f, k) {
    const n = h.nodes.get(k);
    const link = n && PARTY_PAPER[n.table];
    return !!link && links.idIn(f.entity_ref) === n.row[link];
  }

  /** The Library rows of these records, added to the plan. */
  async function add(fresh) {
    const owners = fresh.filter((n) => n.table !== "document_vault");
    if (!owners.length) return;
    const pointed = new Map(); // doc id -> the row that points at it
    for (const n of owners) {
      for (const col of columnsOf.get(n.table) || []) for (const id of [n.row[col]].flat()) if (id && !pointed.has(id)) pointed.set(id, n.key);
    }
    const { rows } = await c.query(
      `SELECT * FROM document_vault
        WHERE ${REF_ID("entity_ref")} = ANY($1::text[]) OR dossier_id = ANY($2::uuid[]) OR doc_id = ANY($3::uuid[])
        ORDER BY created_at`,
      [owners.map((n) => n.id).filter(links.isUuid), owners.filter((n) => n.table === "dossier").map((n) => n.id), [...pointed.keys()]],
    );
    for (const f of rows) {
      if (h.taken(h.key("document_vault", f.doc_id))) continue;
      const named = links.idIn(f.entity_ref);
      const own = named && h.gone(named);
      const parent = own ? h.ownerOf(named) : pointed.get(f.doc_id) || h.ownerOf(f.dossier_id);
      if (await keepsMail("document_vault", f)) {
        // The email keeps its attachment; only the attachment's link to what goes is cleared.
        if (own) h.addUnlink("document_vault", "doc_id", f, "entity_ref", parent);
        continue;
      }
      const theirs = own ? await stillTheirs(f) : null;
      if (theirs) {
        h.addUnlink("document_vault", "doc_id", f, "entity_ref", parent, { set: theirs });
        continue;
      }
      if (!own) {
        const elsewhere = ofItsPaper(f, pointed.get(f.doc_id)) ? false : await filedElsewhere(f.entity_ref);
        if (elsewhere === true) continue;
        const ofTheFile = f.dossier_id && h.gone(f.dossier_id);
        if (!ofTheFile && (elsewhere === null || (await pointedAt(f.doc_id)))) continue;
      }
      h.addNode("document_vault", "doc_id", f, { via: "file", phase: "file", parent });
    }
  }

  return { add, keepsMail, filedElsewhere, usedBy };
}

/** A stable id for a file that has no Library row of its own any more. */
function versionId(docId, path) {
  const x = crypto.createHash("sha256").update(`${docId}|${path}`).digest("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-8${x.slice(17, 20)}-${x.slice(20, 32)}`;
}

const pending = (path) => String(path || "").startsWith("pending://");

/**
 * Files kept by a row of their own, outside the Library: chat photos and
 * recordings, a call's recording, a group's picture. Each: where its place in
 * the storage is written, and what it is called.
 */
const STORED = {
  comms_media: { path: (r) => r.storage_path, name: (r) => r.original_name || (r.is_voice_note ? "Voice note" : "Chat photo or recording") },
  // Destroyed on its own date by the app: nothing is left to keep.
  comms_call_recording: { path: (r) => (r.purged_at ? null : r.vault_ref), name: () => "Call recording" },
  // Kept as the address the app shows it at; its place is what follows /media/.
  comms_group: { path: (r) => (/tenant_.*/.exec(r.avatar_ref || "") || [null])[0], name: () => "Chat group picture" },
};
/** Those files, for the rows of the plan that have one. */
function ownFiles(nodes) {
  const out = [];
  for (const n of nodes) {
    const spec = STORED[n.table];
    const path = spec && spec.path(n.row);
    if (path) out.push({ key: n.key, doc_id: n.id, name: spec.name(n.row), storage_path: path, pending: pending(path) });
  }
  return out;
}

/**
 * The files to move to quarantine: each Library row's, and its earlier
 * versions. A path a Library row that stays still uses is left where it is.
 */
async function storedFiles(c, vaultNodes) {
  if (!vaultNodes.length) return [];
  const nameOf = (r) => r.original_name || r.title || r.doc_type || "File";
  const out = vaultNodes.map((n) => ({ key: n.key, doc_id: n.id, name: nameOf(n.row), storage_path: n.row.storage_path, pending: pending(n.row.storage_path) }));
  const { rows } = await c.query(
    `SELECT entity_ref, before_json->>'storage_path' AS path, min(created_at) AS at
       FROM immutable_ledger
      WHERE entity_ref = ANY($1::text[]) AND before_json->>'storage_path' IS NOT NULL
      GROUP BY 1, 2 ORDER BY 3`,
    [vaultNodes.map((n) => `document_vault:${n.id}`)],
  );
  const byRef = new Map(vaultNodes.map((n) => [`document_vault:${n.id}`, n]));
  const have = new Set(out.map((f) => f.storage_path));
  const nth = new Map();
  for (const r of rows) {
    if (pending(r.path) || have.has(r.path)) continue;
    have.add(r.path);
    const n = byRef.get(r.entity_ref);
    nth.set(n.id, (nth.get(n.id) || 0) + 1);
    out.push({ key: n.key, doc_id: versionId(n.id, r.path), version_of: n.id, name: `${nameOf(n.row)} (earlier version ${nth.get(n.id)})`, storage_path: r.path, pending: false });
  }
  const paths = out.filter((f) => f.storage_path && !f.pending).map((f) => f.storage_path);
  if (paths.length) {
    const { rows: shared } = await c.query(
      "SELECT storage_path FROM document_vault WHERE storage_path = ANY($1::text[]) AND NOT doc_id = ANY($2::uuid[])",
      [paths, vaultNodes.map((n) => n.id)],
    );
    const used = new Set(shared.map((r) => r.storage_path));
    if (used.size) return out.filter((f) => !f.version_of || !used.has(f.storage_path)).map((f) => (used.has(f.storage_path) ? { ...f, pending: true, shared: true } : f));
  }
  return out;
}

module.exports = { fileRules, storedFiles, ownFiles, versionId };
