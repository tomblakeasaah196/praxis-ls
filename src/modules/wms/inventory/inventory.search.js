/**
 * ⌘K search provider: stock items by code or name (MOD-35).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "inventory",
  module: "MOD-35",
  label: { en: "Stock items", fr: "Articles en stock" },
  route: "/wms/inventory",
  from: "inventory_item i LEFT JOIN client_master c ON c.client_id = i.owner_client_id",
  columns: ["i.sku", "i.description"],
  select: "i.inventory_item_id AS id, i.sku AS ref, i.description AS title, c.name AS sub, i.state AS status",
  order: "i.created_at DESC",
  url: (r) => `/wms/inventory/${encodeURIComponent(r.id)}`,
});
