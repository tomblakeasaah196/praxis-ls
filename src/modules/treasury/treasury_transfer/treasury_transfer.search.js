/**
 * ⌘K search provider: treasury transfers (MOD-82), by number, purpose and
 * either account's name. A result opens Transfers on that row.
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "treasury_transfer",
  module: "MOD-82",
  label: { en: "Transfers", fr: "Virements internes" },
  route: "/treasury/transfers",
  from: "treasury_transfer t JOIN treasury_account s ON s.treasury_account_id = t.source_account_id JOIN treasury_account g ON g.treasury_account_id = t.target_account_id",
  columns: ["t.doc_number", "t.purpose", "s.label", "g.label"],
  select: "t.treasury_transfer_id AS id, t.doc_number AS ref, concat_ws(' → ', s.label, g.label) AS title, NULLIF(concat_ws(' · ', t.doc_number, t.purpose), '') AS sub, t.status AS status, COALESCE(t.received_on, t.sent_on, t.planned_on) AS date",
  order: "t.created_at DESC",
  url: (r) => `/treasury/transfers?focus=${encodeURIComponent(r.id)}`,
});
