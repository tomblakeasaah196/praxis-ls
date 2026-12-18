/**
 * ⌘K search provider: Account Opening Form applications by company, reference
 * or signatory (MOD-03, 15590). Opens the application on the Clients page.
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = [
  recordProvider({
    type: "client_application",
    module: "MOD-03",
    label: { en: "Account opening applications", fr: "Demandes d'ouverture de compte" },
    route: "/master/clients",
    from: "client_application a",
    columns: ["a.company_name", "a.ref", "a.signatory_name"],
    select: "a.client_application_id AS id, a.ref AS ref, a.company_name AS title, a.signatory_name AS sub, a.status AS status",
    order: "a.created_at DESC",
    url: (r) => `/master/clients?application=${encodeURIComponent(r.id)}`,
  }),
];
