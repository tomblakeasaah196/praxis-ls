/**
 * ⌘K search provider: fixed assets by name or tag (MOD-54). A result opens the
 * asset on its own page.
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "asset",
  module: "MOD-54",
  label: { en: "Assets", fr: "Immobilisations" },
  route: "/accounting/assets",
  from: "asset a",
  columns: ["a.label", "a.tag"],
  select: "a.asset_id AS id, a.tag AS ref, a.label AS title, a.tag AS sub, a.status AS status, a.acquisition_cost AS amount, a.acquired_on AS date",
  order: "a.acquired_on DESC, a.created_at DESC",
  url: (r) => `/accounting/assets/${encodeURIComponent(r.id)}`,
});
