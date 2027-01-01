/**
 * ⌘K search provider — costings by number or by the file they price (MOD-46).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");
const { askedJoins, costedFor } = require("../../../shared/records/costed-for");

/**
 * It is numbered at its approval: until then it is titled by who it is for, as
 * its alerts say it, "Draft costing for Acme" (D1, 31/12/2026).
 */
const WHO = costedFor();
const titled = (draft, link) => `COALESCE(k.doc_number, '${draft} ${link} ' || COALESCE(${WHO}, d.ref, q.public_ref), '${draft}')`;

module.exports = recordProvider({
  type: "costing",
  module: "MOD-46",
  label: { en: "Costings", fr: "Chiffrages" },
  route: "/costing/costing",
  // ENG-04: a sheet priced for a request before any file is found by the
  // request's reference and its company, a prospect included. Without a number
  // it goes by whom it is for, so that name finds it, as it finds an invoice.
  from: "costing k LEFT JOIN dossier_visible d ON d.dossier_id = k.dossier_id LEFT JOIN client_master c ON c.client_id = d.client_id " +
    askedJoins("k.quote_request_id"),
  columns: ["k.doc_number", "d.ref", "CASE WHEN k.dossier_id IS NULL THEN q.public_ref END", WHO],
  select: `k.costing_id AS id, k.doc_number AS ref, ${titled("Draft costing", "for")} AS title, ${titled("Chiffrage en brouillon", "pour")} AS title_fr, NULLIF(concat_ws(' · ', COALESCE(d.ref, CASE WHEN k.dossier_id IS NULL THEN q.public_ref END), ${WHO}), '') AS sub, k.status AS status, k.total_ttc AS amount, k.currency AS currency`,
  order: "k.created_at DESC",
  url: (r) => `/costing/costing/${encodeURIComponent(r.id)}`,
});
