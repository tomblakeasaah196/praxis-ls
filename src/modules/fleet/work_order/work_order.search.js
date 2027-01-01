/**
 * ⌘K search provider: work orders by number, vehicle or the work to be done (MOD-41).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "work_order",
  module: "MOD-41",
  label: { en: "Work orders", fr: "Ordres de réparation" },
  route: "/fleet/work-orders",
  from: "work_order wo LEFT JOIN vehicle v ON v.vehicle_id = wo.vehicle_id",
  columns: ["wo.doc_number", "v.registration", "wo.description"],
  select: "wo.work_order_id AS id, wo.doc_number AS ref, COALESCE(wo.description, wo.doc_number, v.registration) AS title, v.registration AS sub, wo.status AS status",
  order: "wo.created_at DESC",
  url: (r) => `/fleet/work-orders/${encodeURIComponent(r.id)}`,
});
