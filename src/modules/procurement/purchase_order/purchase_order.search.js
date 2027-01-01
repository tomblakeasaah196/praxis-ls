/**
 * ⌘K search provider — purchase orders by number or supplier (MOD-60).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");
const unnumbered = require("../../../shared/records/unnumbered-paper");

module.exports = recordProvider({
  type: "purchase_order",
  module: "MOD-60",
  label: { en: "Purchase orders", fr: "Bons de commande" },
  route: "/procurement/purchase-orders",
  from: "purchase_order t LEFT JOIN supplier_master s ON s.supplier_id = t.supplier_id",
  columns: ["t.doc_number", "t.supplier_name", "s.name"],
  // One that waits has no number: it goes by its supplier (D1), said once.
  select:
    `t.po_id AS id, t.doc_number AS ref, COALESCE(t.doc_number, ${unnumbered.nameOf("purchase_order")}) AS title, ` +
    `COALESCE(t.doc_number, ${unnumbered.nameOf("purchase_order", "fr")}) AS title_fr, ` +
    "CASE WHEN t.doc_number IS NOT NULL THEN COALESCE(s.name, t.supplier_name) END AS sub, t.status AS status, t.total_ttc AS amount, t.currency AS currency",
  order: "t.created_at DESC",
  url: (r) => `/procurement/purchase-orders/${encodeURIComponent(r.id)}`,
});
