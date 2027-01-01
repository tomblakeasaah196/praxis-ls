/**
 * ⌘K search provider: deposits received, by client or file (MOD-50). One paid on
 * a deposit invoice is found by it (deposit_invoice.search.js), so this has
 * those recorded before there were any.
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "proforma",
  module: "MOD-50",
  label: { en: "Proformas & advances", fr: "Proformas et avances" },
  route: "/billing/proformas",
  from: "advance a LEFT JOIN client_master c ON c.client_id = a.client_id LEFT JOIN dossier_visible d ON d.dossier_id = a.dossier_id",
  columns: ["c.name", "d.ref"],
  where: "a.deposit_invoice_id IS NULL",
  select: "a.advance_id AS id, d.ref AS ref, COALESCE(c.name, d.ref) AS title, d.ref AS sub, a.amount AS amount, a.received_on AS date",
  order: "a.created_at DESC",
  url: (r) => `/documents/PROFORMA_ADVANCE/${encodeURIComponent(r.id)}`,
});
