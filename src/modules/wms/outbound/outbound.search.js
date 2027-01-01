/**
 * ⌘K search provider: outbound orders by number, client or file (MOD-36).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");
const unnumbered = require("../../../shared/records/unnumbered-paper");

module.exports = recordProvider({
  type: "outbound",
  module: "MOD-36",
  label: { en: "Outbound orders", fr: "Ordres de sortie" },
  route: "/wms/outbound",
  from: `outbound_order t
         LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id
         LEFT JOIN client_master c ON c.client_id = COALESCE(t.client_id, d.client_id)`,
  // The start of its id was its reference until 01/01/2027: whoever wrote one down still finds the order.
  columns: ["t.doc_number", "c.name", "d.ref", "t.outbound_order_id"],
  select:
    `t.outbound_order_id AS id, t.doc_number AS ref, COALESCE(t.doc_number, ${unnumbered.nameOf("outbound")}) AS title, ` +
    `COALESCE(t.doc_number, ${unnumbered.nameOf("outbound", "fr")}) AS title_fr, ` +
    "CASE WHEN t.doc_number IS NOT NULL THEN concat_ws(' · ', c.name, d.ref) END AS sub, t.status AS status",
  order: "t.created_at DESC",
  url: (r) => `/wms/outbound/${encodeURIComponent(r.id)}`,
});
