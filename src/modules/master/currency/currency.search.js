/**
 * ⌘K search provider: currencies by code or name (MOD-08, audit C-09).
 *
 * A result opens the Currencies screen on that currency (`?open=<CODE>`).
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "currency",
  module: "MOD-08",
  label: { en: "Currencies", fr: "Devises" },
  route: "/master/currencies",
  from: "currency c",
  columns: ["c.code", "c.name"],
  select:
    "c.code AS id, c.code AS ref, c.name AS title, c.symbol AS sub, " +
    "CASE WHEN c.is_base THEN 'base' WHEN NOT c.is_active THEN 'inactive' END AS status",
  order: "c.is_base DESC, c.code",
  url: (r) => `/master/currencies?open=${encodeURIComponent(r.id)}`,
});
