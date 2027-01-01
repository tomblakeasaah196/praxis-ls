/**
 * ⌘K search provider: outbound orders by client or file (MOD-36). An order has no number of its own.
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "outbound",
  module: "MOD-36",
  label: { en: "Outbound orders", fr: "Ordres de sortie" },
  route: "/wms/outbound",
  from: `outbound_order o
         LEFT JOIN dossier_visible d ON d.dossier_id = o.dossier_id
         LEFT JOIN client_master c ON c.client_id = COALESCE(o.client_id, d.client_id)`,
  columns: ["o.outbound_order_id", "c.name", "d.ref"],
  // Its reference is the start of its id, as its list writes it.
  select: "o.outbound_order_id AS id, '#' || left(o.outbound_order_id::text, 8) AS ref, c.name AS title, d.ref AS sub, o.status AS status",
  order: "o.created_at DESC",
  url: (r) => `/wms/outbound/${encodeURIComponent(r.id)}`,
});
