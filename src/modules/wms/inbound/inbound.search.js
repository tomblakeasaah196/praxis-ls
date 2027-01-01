/**
 * ⌘K search provider: goods received by number, client or file (MOD-33).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "grn",
  module: "MOD-33",
  label: { en: "Goods received at the warehouse", fr: "Réceptions en entrepôt" },
  route: "/wms/inbound",
  from: `grn_inbound g
         LEFT JOIN dossier_visible d ON d.dossier_id = g.dossier_id
         LEFT JOIN client_master c ON c.client_id = d.client_id`,
  columns: ["g.doc_number", "d.ref", "c.name"],
  select: "g.grn_inbound_id AS id, g.doc_number AS ref, COALESCE(g.doc_number, d.ref) AS title, concat_ws(' · ', c.name, d.ref) AS sub, g.qa_status AS status",
  order: "g.created_at DESC",
  // No page of its own yet: its list, this record first and ringed.
  url: (r) => `/wms/inbound?focus=${encodeURIComponent(r.id)}`,
});
