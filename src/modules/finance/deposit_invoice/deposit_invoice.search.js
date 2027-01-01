/**
 * ⌘K search provider: deposit invoices, by number, client or file (MOD-50).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "deposit_invoice",
  module: "MOD-50",
  label: { en: "Deposit invoices", fr: "Factures d'acompte" },
  route: "/billing/proformas",
  from: "deposit_invoice di LEFT JOIN client_master c ON c.client_id = di.client_id LEFT JOIN dossier_visible d ON d.dossier_id = di.dossier_id",
  columns: ["di.doc_number", "c.name", "d.ref"],
  select: "di.deposit_invoice_id AS id, di.doc_number AS ref, di.doc_number AS title, concat_ws(' · ', c.name, d.ref) AS sub, di.amount AS amount, di.issued_on AS date",
  order: "di.created_at DESC",
  url: (r) => `/documents/DEPOSIT_INVOICE/${encodeURIComponent(r.id)}`,
});
