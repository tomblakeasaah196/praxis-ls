/**
 * ⌘K search provider — costings by number or by the file they price (MOD-46).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "costing",
  module: "MOD-46",
  label: { en: "Costings", fr: "Prix de revient" },
  route: "/costing/costing",
  // ENG-04: a sheet priced for a request before any file is found by the
  // request's reference and its company, a prospect included.
  from: "costing k LEFT JOIN dossier_visible d ON d.dossier_id = k.dossier_id LEFT JOIN client_master c ON c.client_id = d.client_id " +
    "LEFT JOIN quote_request rq ON rq.quote_request_id = k.quote_request_id AND k.dossier_id IS NULL LEFT JOIN lead rl ON rl.lead_id = rq.lead_id",
  columns: ["k.doc_number", "d.ref", "rq.public_ref"],
  select: "k.costing_id AS id, k.doc_number AS ref, COALESCE(k.doc_number, d.ref, rq.public_ref) AS title, NULLIF(concat_ws(' · ', COALESCE(d.ref, rq.public_ref), COALESCE(c.name, rl.company_name)), '') AS sub, k.status AS status, k.total_ttc AS amount, k.currency AS currency",
  order: "k.created_at DESC",
  url: (r) => `/costing/costing/${encodeURIComponent(r.id)}`,
});
