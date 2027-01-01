/**
 * ⌘K search provider — costings by number or by the file they price (MOD-46).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

/**
 * It is numbered at its approval: until then it is titled by who it is for, as
 * its alerts say it, "Draft costing for Acme" (D1, 31/12/2026).
 */
const WHO = "COALESCE(NULLIF(c.name, ''), NULLIF(rl.company_name, ''), NULLIF(rq.requester_company, ''), d.ref, rq.public_ref)";
const titled = (draft, link) => `COALESCE(k.doc_number, '${draft} ${link} ' || ${WHO}, '${draft}')`;

module.exports = recordProvider({
  type: "costing",
  module: "MOD-46",
  label: { en: "Costings", fr: "Chiffrages" },
  route: "/costing/costing",
  // ENG-04: a sheet priced for a request before any file is found by the
  // request's reference and its company, a prospect included.
  from: "costing k LEFT JOIN dossier_visible d ON d.dossier_id = k.dossier_id LEFT JOIN client_master c ON c.client_id = d.client_id " +
    "LEFT JOIN quote_request rq ON rq.quote_request_id = k.quote_request_id AND k.dossier_id IS NULL LEFT JOIN lead rl ON rl.lead_id = rq.lead_id",
  columns: ["k.doc_number", "d.ref", "rq.public_ref"],
  select: `k.costing_id AS id, k.doc_number AS ref, ${titled("Draft costing", "for")} AS title, ${titled("Chiffrage en brouillon", "pour")} AS title_fr, NULLIF(concat_ws(' · ', COALESCE(d.ref, rq.public_ref), COALESCE(c.name, rl.company_name)), '') AS sub, k.status AS status, k.total_ttc AS amount, k.currency AS currency`,
  order: "k.created_at DESC",
  url: (r) => `/costing/costing/${encodeURIComponent(r.id)}`,
});
