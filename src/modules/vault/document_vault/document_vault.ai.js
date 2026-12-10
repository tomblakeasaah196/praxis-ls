/**
 * AI action manifest (AI_ARCHITECTURE §2) for the document vault (MOD-64).
 *
 * ── WHY `get_document` IS NOT HERE, AND MUST NOT BE ADDED CASUALLY ──────────
 *
 * `document_vault.routes.js` records SEC-M3: `GET /:id` once required MOD-64
 * `view` and nothing else, which made that grant a skeleton key over contracts,
 * payslips and ID documents across every department. The fix was
 * `service.assertDocumentAccess(docClient, identityClient, docId, user, action)`
 * — authority follows the RECORD, and the check needs BOTH a tenant connection
 * and an IDENTITY connection to resolve the caller's grants.
 *
 * The AI write/read adapters hand a manifest exactly one client. There is no
 * identity connection to pass, so a `get_document` tool could not run that
 * check — it would be the pre-SEC-M3 endpoint again, reached through the
 * assistant. It is left out until the adapter can carry the second connection.
 *
 * `list_documents` reads the library the screen reads, under the same rule a
 * file is opened by (document_vault.library.js `readable`). Without an
 * identity connection the caller's module grants cannot be resolved, so it
 * runs FAIL CLOSED: the assistant lists only what the caller uploaded and,
 * for an employee, their own payslips and contracts; never a payslip or a mail
 * attachment of anyone else. The screen, which has both connections, shows the
 * rest. `archive` carries the same gate as its HTTP route (`MOD-64 delete`).
 * `create` is left out for a different reason: it takes a base64 data URL, and
 * an upload is a file picker's job, not a sentence's.
 */
"use strict";

const service = require("./document_vault.service");
const validator = require("./document_vault.validator");
const library = require("./document_vault.library");

const MOD = "MOD-64";

module.exports = {
  entity: "document_vault",
  module_key: MOD,
  screens: [],

  reads: [
    {
      key: "list_documents",
      service: (c, p, actor) => service.listLibrary(c, library.ownOnly(actor), { ...(p || {}), tab: "documents" }),
      permission: { module: MOD, action: "view" },
      describe: "List documents the caller may read, named from their record (type, number, party). Filter by q (words), area, doc_type, dossier_id, client_id or entity_ref. Returns metadata, never bytes, and never what is in the Library Trash.",
    },
  ],

  writes: [
    {
      key: "archive_document",
      service: (c, p, actor) => service.archiveDocument(c, { id: p.document_vault_id, actor }),
      schema: validator.schemas.aiArchive,
      permission: { module: MOD, action: "delete" },
      confirm: true,
      describe: "Archive (soft-delete) a vaulted document by id. The bytes and the audit trail survive; the document stops appearing in the vault.",
    },
  ],
};
