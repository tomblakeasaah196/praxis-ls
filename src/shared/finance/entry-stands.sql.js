/**
 * WHAT REALLY MOVED: the money an entry recorded, unless that entry was
 * reversed since (INV-29, INV-53, INV-55).
 *
 * A deposit, a receipt and each payment of a request are rows that name the
 * entry which moved their money. The bank takes a cheque back, or a payment
 * returns: somebody reverses the entry, in Treasury or in Journals, and the row
 * itself does not change. So the row is never read alone.
 *
 * Written as expressions rather than a join, like invoice-owed.sql.js, so a
 * reader keeps its own FROM and its own row lock. `alias` is the row's.
 */
"use strict";

const IDENT = /^[a-z_][a-z0-9_]*$/i;

function ident(alias) {
  if (!IDENT.test(alias)) throw new Error("entry-stands: bad alias");
  return alias;
}

/** Its entry was never reversed: that money did move. */
const standsSql = (alias) =>
  "NOT EXISTS (SELECT 1 FROM journal_entry dep_rev "
  + `WHERE dep_rev.corrects_entry_id = ${ident(alias)}.entry_id AND dep_rev.status = 'validated')`;

/** What a payment request paid and came back since. `alias` is a cash_request. */
const cameBackSql = (alias) =>
  "COALESCE((SELECT SUM(back_p.amount) FROM cash_request_payment back_p "
  + `WHERE back_p.cash_request_id = ${ident(alias)}.cash_request_id AND NOT ${standsSql("back_p")}), 0)`;

/** What a request paid, less what came back. */
const requestPaidSql = (alias) => `(${ident(alias)}.disbursed_amount - ${cameBackSql(alias)})`;

/** The same, with what it asks for and has not paid yet. A request refused asks for nothing: the caller leaves it out. */
const requestAskedSql = (alias) =>
  `(CASE WHEN ${ident(alias)}.status = 'CLOSED_SHORT' THEN ${alias}.disbursed_amount ELSE ${alias}.amount END - ${cameBackSql(alias)})`;

module.exports = { standsSql, cameBackSql, requestPaidSql, requestAskedSql };
