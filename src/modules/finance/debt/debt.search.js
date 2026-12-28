/**
 * ⌘K search provider: loans and bank credits (MOD-53), by number, who lends or
 * borrows, the bank's own reference and what it is for. A result opens the loan.
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "debt_engagement",
  module: "MOD-53",
  label: { en: "Loans and Bank Credits", fr: "Prêts et crédits bancaires" },
  route: "/treasury/financing",
  from: "debt_engagement e LEFT JOIN debt_party p ON p.debt_party_id = e.party_id",
  columns: ["e.doc_number", "p.name", "e.lender_name", "e.bank_reference", "e.purpose"],
  select: "e.debt_engagement_id AS id, e.doc_number AS ref, COALESCE(p.name, e.lender_name) AS title, NULLIF(concat_ws(' · ', e.doc_number, e.purpose), '') AS sub, e.status AS status, COALESCE(e.received_on, e.started_on) AS date",
  order: "e.created_at DESC",
  url: (r) => `/treasury/financing/${encodeURIComponent(r.id)}`,
});
