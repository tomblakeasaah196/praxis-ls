/**
 * ⌘K search provider: stock counts by number or place (MOD-38).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "cycle_count_sheet",
  module: "MOD-38",
  label: { en: "Stock counts", fr: "Comptages de stock" },
  route: "/wms/cycle-counts",
  from: "cycle_count cc LEFT JOIN warehouse_location wl ON wl.location_id = cc.location_id",
  columns: ["cc.doc_number", "concat_ws(' ', wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard)"],
  select: "cc.cycle_count_id AS id, cc.doc_number AS ref, COALESCE(cc.doc_number, concat_ws(' · ', wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard)) AS title, concat_ws(' · ', wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard) AS sub, cc.created_at AS date",
  order: "cc.created_at DESC",
  // No page of its own yet: its list, this record first and ringed.
  url: (r) => `/wms/cycle-counts?focus=${encodeURIComponent(r.id)}`,
});
