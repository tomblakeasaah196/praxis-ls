/**
 * ⌘K search provider: cash advances by number, holder or payment request (MOD-49).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "cash_advance",
  module: "MOD-49",
  label: { en: "Cash advances", fr: "Avances à justifier" },
  route: "/payments/advances",
  from: `regie_advance ra
    LEFT JOIN person_seen holder ON holder.user_id = ra.holder_user_id
    LEFT JOIN cash_request cr ON cr.cash_request_id = (SELECT p.cash_request_id FROM cash_request_payment p WHERE p.regie_advance_id = ra.regie_advance_id LIMIT 1)`,
  columns: ["ra.doc_number", "holder.full_name", "cr.doc_number"],
  select: "ra.regie_advance_id AS id, ra.doc_number AS ref, COALESCE(ra.doc_number, 'Cash advance') AS title, NULLIF(concat_ws(' · ', holder.full_name, cr.doc_number), '') AS sub, ra.state AS status, ra.amount AS amount, ra.currency AS currency",
  order: "ra.issued_on DESC",
  url: (r) => `/payments/advances/${encodeURIComponent(r.id)}`,
});
