"use strict";

const service = require("./document_signature.service");
const { asks, word } = require("../../../services/ai/read-facts");

/**
 * AI catalogue (doc/AI_ARCHITECTURE.md): reads are free, writes are confirmed.
 *
 * Signing stays `confirm: true` and always will. An assistant that could put a
 * person's name on a contract without that person pressing a button would make
 * every signature in the tenant arguable — which is the opposite of what this
 * module exists for.
 */
module.exports = {
  entity: "document_signature",
  module_key: "MOD-64",
  screens: [],
  reads: [
    {
      key: "list_signatures",
      service: (c, p) => service.listByRef(c, p.entity_ref),
      schema: asks({ entity_ref: word("The document, as kind:id, such as contract:<its id>") }),
      permission: { module: "MOD-64", action: "view" },
      describe: "List signatures on a document, each with its live status (VALID / AMENDED / REVOKED / REPLACED by a corrected version).",
    },
    {
      key: "signature_menu",
      service: (c, p) => service.menu(c, { docType: p.doc_type }),
      schema: asks({ doc_type: word("The document type", { from: "list_document_templates" }) }),
      permission: { module: "MOD-64", action: "view" },
      describe: "The signature methods available for a document type.",
    },
    {
      key: "verification_portal",
      /* No `args`: there is nothing to look up. The answer is a property of the
         tenant, and the service resolves the host itself (portalUrl). */
      service: (client) => service.portalUrl(client),
      permission: { module: "MOD-64", action: "view" },
      describe:
        "The public web address where anyone holding a signed document can authenticate it by typing the code printed beneath its QR.",
    },
  ],
  /*
   * No writes. Signing needs the signer's fingerprint or face (or an emailed
   * code) on their own device (signing-proof.service) — an assistant cannot
   * supply either, and a catalogue entry it could never complete would
   * advertise a capability the runtime refuses. The 5-minute signing window
   * (meeting 6, F6) changes nothing here: it belongs to the signed-in browser
   * session that opened it, and an assistant's call has no session to match
   * (signing-proof.service fromRequest / settle).
   */
  writes: [
  ],
};
