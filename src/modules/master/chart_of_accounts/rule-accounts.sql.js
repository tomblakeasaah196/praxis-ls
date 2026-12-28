"use strict";

/**
 * Which accounts a RULE may name: a dictionary line's posting, or a tax code.
 *
 * A rule is written once and used for every document, so it names the client's
 * and the supplier's side by the general account, 4111 and 4011; the entry then
 * carries the document's own party (determination.compute). Those two become
 * headings with their first client or supplier, so they are allowed whatever
 * their flag (E2E-65: typing 4011 offered one supplier's own account and
 * nothing else). One party's own account is never offered: a rule on it would
 * post every supplier's invoice to that supplier.
 */

/** Every account that belongs to ONE client, supplier, lender or borrower (party-accounting, debt.accounts). */
const PARTY_OWN_ACCOUNTS = `SELECT unnest(ARRAY[coa_aux_account, coa_advance_account]) AS code FROM client_master
       UNION SELECT unnest(ARRAY[coa_aux_account, coa_advance_account, coa_wht_account]) FROM supplier_master
       UNION SELECT coa_code FROM debt_party_account`;

/** `coa` is one party's own account. A statutory account never is, even when an
 *  old party row names 4191 itself as its advances account. */
const partyOwnSql = (coa) =>
  `(${coa}.is_system IS DISTINCT FROM true AND ${coa}.code IN (SELECT own.code FROM (${PARTY_OWN_ACCOUNTS}) own WHERE own.code IS NOT NULL))`;

/** `coa` may be named by a rule; `control` is the parameter holding 4111 and 4011. */
const ruleAccountSql = (coa, control) =>
  `(${coa}.code = ANY(${control}::text[]) OR (${coa}.is_postable = true AND NOT ${partyOwnSql(coa)}))`;

/** `coa` may add up accounts of its own, as a loan's heading does: any open account but one party's. */
const headingAccountSql = (coa) => `(NOT ${partyOwnSql(coa)})`;

module.exports = { partyOwnSql, ruleAccountSql, headingAccountSql };
