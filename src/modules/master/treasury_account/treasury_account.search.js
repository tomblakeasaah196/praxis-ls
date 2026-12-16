/**
 * ⌘K search provider — treasury accounts by label or bank (MOD-09).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 *
 * `view` alone is not enough to find one (owner decision D4, 15/12/2026): a
 * result opens the account's 360, which is open only to a reader with MOD-09
 * `edit` or Journals `view` (treasury_account.access.js). The pickers that
 * Operations and Sales use do not go through search.
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");
const access = require("./treasury_account.access");

module.exports = recordProvider({
  type: "treasury_account",
  module: "MOD-09",
  label: { en: "Treasury accounts", fr: "Comptes de trésorerie" },
  route: "/master/treasury-accounts",
  from: "treasury_account t",
  // Never the account number or IBAN: a search box is not where those are typed.
  columns: ["t.label", "t.bank_name"],
  select: "t.treasury_account_id AS id, t.coa_code AS ref, t.label AS title, NULLIF(concat_ws(' · ', t.bank_name, t.kind), '') AS sub, t.currency AS currency",
  prepare: (identityClient, user) => access.reachFor(identityClient, user),
  restrict: (reach) => (reach && reach.wide ? "true" : "false"),
  order: "t.label",
  url: (r) => `/master/treasury-accounts/${encodeURIComponent(r.id)}`,
});
