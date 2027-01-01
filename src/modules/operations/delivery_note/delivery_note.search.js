/**
 * ⌘K search provider — delivery notes by number, consignee or file (MOD-32).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");
const unnumbered = require("../../../shared/records/unnumbered-paper");

module.exports = recordProvider({
  type: "delivery_note",
  module: "MOD-32",
  label: { en: "Delivery notes", fr: "Bons de livraison" },
  route: "/operations/delivery-notes",
  from: "delivery_note t LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id LEFT JOIN client_master c ON c.client_id = d.client_id",
  columns: ["t.doc_number", "t.consignee", "d.ref"],
  select:
    `t.delivery_note_id AS id, t.doc_number AS ref, COALESCE(t.doc_number, ${unnumbered.nameOf("delivery_note")}) AS title, ` +
    `COALESCE(t.doc_number, ${unnumbered.nameOf("delivery_note", "fr")}) AS title_fr, ` +
    "NULLIF(concat_ws(' · ', t.consignee, d.ref), '') AS sub, t.status AS status, t.delivery_date AS date",
  order: "t.created_at DESC",
  url: (r) => `/operations/delivery-notes/${encodeURIComponent(r.id)}`,
});
