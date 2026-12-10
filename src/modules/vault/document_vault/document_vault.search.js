/**
 * ⌘K search provider: business documents by name, type, number or the party
 * they belong to (MOD-64 opens the screen).
 *
 * The screen's `view` grant is not enough to see a file: a document is found
 * only by whoever may read it there (document_vault.library.js `readable`),
 * so a payslip is found by Payroll and by the employee it is about, never by
 * the rest. Mail attachments, placeholders, website pictures and archived
 * evidence are not documents to look up. The search service runs it on the
 * request's LIVE or TEST connection and bounds it
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");
const library = require("./document_vault.library");

const c = library.columns();

module.exports = recordProvider({
  type: "document",
  module: "MOD-64",
  label: { en: "Documents", fr: "Documents" },
  route: "/library/documents",
  from: `document_vault dv ${library.REF_JOIN}`,
  columns: ["dv.original_name", `(${c.type_label})`, `(${c.number})`, `(${c.party})`],
  select: `dv.doc_id AS id, ${c.number} AS ref,
           CASE WHEN ${c.number} IS NOT NULL OR ${c.party} IS NOT NULL
                THEN concat_ws(' · ', concat_ws(' ', ${c.type_label}, ${c.number}), ${c.party})
                ELSE COALESCE(${c.file_name}, ${c.type_label}) END AS title,
           ${c.type_label} AS sub, dv.status AS status, dv.created_at AS date`,
  where: `dv.storage_path NOT LIKE 'pending://%' AND dv.status <> 'ARCHIVED' AND dv.trashed_at IS NULL AND ${c.category} = 'business'`,
  prepare: (identityClient, user) => library.reachFor(identityClient, user),
  restrict: (reach, params) => library.readable(reach, params, c),
  order: "dv.created_at DESC",
  url: (r) => `/library/documents?focus=${encodeURIComponent(r.id)}`,
});
