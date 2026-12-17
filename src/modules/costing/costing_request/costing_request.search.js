/**
 * ⌘K search provider: costing requests (ENG-04), by the request's reference,
 * its title and the company. A result opens the queue on that row.
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "costing_request",
  module: "MOD-46",
  label: { en: "Costing Requests", fr: "Demandes de prix de revient" },
  route: "/costing/requests",
  from: "costing_request cr JOIN quote_request qr ON qr.quote_request_id = cr.quote_request_id LEFT JOIN lead l ON l.lead_id = qr.lead_id",
  columns: ["qr.public_ref", "qr.title", "l.company_name"],
  select: "cr.costing_request_id AS id, qr.public_ref AS ref, COALESCE(NULLIF(l.company_name, ''), NULLIF(qr.title, ''), qr.public_ref) AS title, NULLIF(concat_ws(' · ', qr.public_ref, qr.title), '') AS sub, cr.status AS status, cr.due_at AS date",
  order: "cr.created_at DESC",
  url: (r) => `/costing/requests?focus=${encodeURIComponent(r.id)}`,
});
