/**
 * WHAT IS LEFT OF A CLIENT'S DEPOSIT: one definition, read by every screen,
 * paper and posting that says it (INV-29).
 *
 * A deposit is a row of `advance`. Three things lower it:
 *
 *   1. its entry was reversed, in Treasury or in Journals: the money never
 *      came, so nothing of it counts;
 *   2. an invoice deducted it (`applied_amount`);
 *   3. it was given back to the client, by a payment request (DEPOSIT_REFUND).
 *      One still waiting to be paid holds its amount, so no invoice spends it.
 *
 * Written as expressions rather than a join, like invoice-owed.sql.js, so a
 * reader keeps its own FROM and its own row lock.
 */
"use strict";

const IDENT = /^[a-z_][a-z0-9_]*$/i;

function ident(alias) {
  if (!IDENT.test(alias)) throw new Error("deposits: bad alias");
  return alias;
}

/** Its entry was never reversed: the client really paid it. */
const standsSql = (alias = "a") =>
  "NOT EXISTS (SELECT 1 FROM journal_entry dep_rev "
  + `WHERE dep_rev.corrects_entry_id = ${ident(alias)}.entry_id AND dep_rev.status = 'validated')`;

const refundsSql = (alias, of) =>
  `COALESCE((SELECT SUM(${of}) FROM cash_request dep_cr `
  + `WHERE dep_cr.source_kind = 'DEPOSIT_REFUND' AND dep_cr.source_id = ${ident(alias)}.advance_id AND dep_cr.status <> 'REJECTED'), 0)`;

/** What was paid back to the client. */
const refundedSql = (alias = "a") => refundsSql(alias, "dep_cr.disbursed_amount");

/** The same, with what a request asks for and has not paid yet. */
const refundAskedSql = (alias = "a") => refundsSql(alias, "CASE WHEN dep_cr.status = 'CLOSED_SHORT' THEN dep_cr.disbursed_amount ELSE dep_cr.amount END");

/** What the client really paid and did not get back. */
const keptSql = (alias = "a") => `(CASE WHEN ${standsSql(alias)} THEN ${alias}.amount - ${refundedSql(alias)} ELSE 0 END)`;

/** What the next invoice can deduct, or the client can be given back. */
const leftSql = (alias = "a") =>
  `(CASE WHEN ${standsSql(alias)} THEN GREATEST(${alias}.amount - ${alias}.applied_amount - ${refundAskedSql(alias)}, 0) ELSE 0 END)`;

/** The part of it that pays for services, their VAT included. */
const serviceLeftSql = (alias = "a") =>
  `LEAST(GREATEST(${ident(alias)}.service_amount - ${alias}.service_applied - ${alias}.service_refunded, 0), ${leftSql(alias)})`;

module.exports = { standsSql, refundedSql, refundAskedSql, keptSql, leftSql, serviceLeftSql };
