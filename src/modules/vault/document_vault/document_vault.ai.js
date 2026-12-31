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
 * rest. `remove_document` sends one file to the Library Trash, the same
 * removal as the Library's Remove (Archive is gone, 10/12/2026). It asks for
 * `MOD-64 delete` and, for the same reason as above, runs FAIL CLOSED on
 * reach: the assistant removes only a document the caller uploaded or is
 * about. Nothing it removes is deleted; it waits 30 days in the Trash.
 * `create` is left out for a different reason: it takes a base64 data URL, and
 * an upload is a file picker's job, not a sentence's.
 */
"use strict";

const service = require("./document_vault.service");
const validator = require("./document_vault.validator");
const library = require("./document_vault.library");
const trash = require("./document_vault.trash");
const { AppError } = require("../../../utils/errors");
const { asks, idFrom, word, oneOf } = require("../../../services/ai/read-facts");

/** One file to the Trash for the assistant, refused unless the caller may read it without identity grants. */
async function removeForAssistant(c, p, actor) {
  const reach = library.ownOnly(actor);
  const out = await trash.removeFromLibrary(c, {
    ids: [p.document_vault_id],
    actor,
    allowed: (_kind, id) => service.mayRead(c, reach, id, actor),
  });
  if (!out.removed.length) {
    const why = out.refused[0];
    throw new AppError(why ? why.code : "FAILED", why ? why.message : "That document could not be removed.", why && why.code === "FORBIDDEN" ? 403 : 409);
  }
  return { removed: true, document_vault_id: p.document_vault_id, restorable_for_days: trash.TRASH_DAYS };
}

const MOD = "MOD-64";

module.exports = {
  entity: "document_vault",
  module_key: MOD,
  screens: [],

  reads: [
    {
      key: "list_documents",
      service: (c, p, actor) => service.listLibrary(c, library.ownOnly(actor), { ...p, tab: "documents" }),
      schema: asks({
        q: word("Words of its name, number, party or type").optional(),
        area: oneOf(library.AREA_KEYS, "One area of the Library").optional(),
        doc_type: word("One document type").optional(),
        dossier_id: idFrom("list_dossiers").optional(),
        client_id: idFrom("list_clients").optional(),
        entity_ref: word("The record it belongs to, as kind:id").optional(),
      }),
      permission: { module: MOD, action: "view" },
      describe: "List documents the caller may read, named from their record (type, number, party). Filter by q (words), area, doc_type, dossier_id, client_id or entity_ref. Returns metadata, never bytes, and never what is in the Library Trash.",
    },
  ],

  writes: [
    {
      key: "remove_document",
      service: (c, p, actor) => removeForAssistant(c, p, actor),
      schema: validator.schemas.aiRemove,
      permission: { module: MOD, action: "delete" },
      confirm: true,
      describe: "Remove a document from the Library to its Trash by id. It can be restored for 30 days, then it is deleted for good; a file an email still carries stays on the email. Only a document the caller uploaded or is about.",
    },
  ],
};
