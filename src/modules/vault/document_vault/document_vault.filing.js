/**
 * Whose right attaches a document: the one on the RECORD it goes to (E2E-105).
 *
 * Attaching asked for the vault's own right (MOD-64 `create`) whatever the
 * document was. Whoever records a file's costs was refused the receipt that
 * proves them, and whoever works on a file could not add its bill of lading,
 * unless they were given the run of the whole vault. A document that belongs to
 * a file now also passes on the right to work on that part of the file:
 *
 *   "cost"   the proof of a file's cost   MOD-76 `edit`, as on the line it proves
 *   "file"   a paper of the file itself   MOD-29 `edit`, as on the file
 *   "vault"  everything else              MOD-64 `create`, as before
 *
 * MOD-64 `create` still attaches anything. The other two are answered only for
 * a request that says nothing beyond that file: the file's own client, a paper
 * of that very file, a kind of document no other module issues. Whatever does
 * not fit is the vault's, so a doubt never opens a door.
 */
"use strict";

const repo = require("./document_vault.repo");
const { DOC_TYPES } = require("./document_vault.types");

const COST_PROOF = "COST_PROOF";

/** What only the Library says about a document. Several of them decide who reads it. */
const LIBRARY_ONLY = ["replaces_doc_id", "area", "folder_ref", "file_context", "title", "tags", "expires_on"];

const given = (v) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length);
const same = (a, b) => given(a) && String(a).toLowerCase() === String(b).toLowerCase();

/** Whether `ref` ("dossier:…", "transit_order:…") is that file, or a paper of it. No ref is the file itself. */
async function isOnFile(client, ref, dossierId) {
  if (!given(ref)) return true;
  const at = String(ref).indexOf(":");
  const [kind, id] = [String(ref).slice(0, at), String(ref).slice(at + 1)];
  return kind === "dossier" ? same(id, dossierId) : repo.isPaperOfFile(client, { kind, id, dossierId });
}

/** "cost", "file" or "vault" for one upload, read from what it says and from the file it names. */
async function filedUnder(client, body = {}) {
  if (!given(body.dossier_id) || LIBRARY_ONLY.some((key) => given(body[key]))) return "vault";
  const file = await repo.fileToAttachTo(client, body.dossier_id);
  if (!file || (given(body.client_id) && !same(file.client_id, body.client_id))) return "vault";
  if (!(await isOnFile(client, body.entity_ref, file.dossier_id))) return "vault";

  // An entry of the company's own list decides the kind, exactly as it does
  // when the document is stored.
  const kind = (given(body.doc_type_ref_id) && (await repo.documentTypeCode(client, body.doc_type_ref_id))) || body.doc_type;
  if (kind === COST_PROOF) return "cost";
  return given(kind) && Object.prototype.hasOwnProperty.call(DOC_TYPES, kind) ? "vault" : "file";
}

module.exports = { filedUnder };
