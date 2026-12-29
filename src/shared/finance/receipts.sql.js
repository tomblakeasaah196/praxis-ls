/**
 * WHAT A CLIENT'S RECEIPT IS WORTH TODAY: one definition, read by every screen
 * that says it (INV-53).
 *
 * A receipt is posted once and its row says so for good. Reversed, in Treasury
 * or in Journals, its money never came: it pays no invoice, it has nothing left,
 * and it counts in no total.
 */
"use strict";

const { standsSql } = require("./entry-stands.sql");

/** It is in the books, and its money really came. */
const receivedMoneySql = (alias = "r") => `(${alias}.status = 'POSTED_LOCKED' AND ${standsSql(alias)})`;

/** Its status as a person reads it. */
const receiptStatusSql = (alias = "r") => `(CASE WHEN ${alias}.status = 'POSTED_LOCKED' AND NOT ${standsSql(alias)} THEN 'REVERSED' ELSE ${alias}.status END)`;

/** What no invoice took of it. What was given back to the client since is not in it (smart_receivables.repo). */
const restSql = (alias = "r") =>
  `(CASE WHEN ${receivedMoneySql(alias)} THEN ${alias}.amount - COALESCE((SELECT SUM(rest_pa.amount) FROM payment_allocation rest_pa WHERE rest_pa.receipt_id = ${alias}.receipt_id), 0) ELSE 0 END)`;

module.exports = { receivedMoneySql, receiptStatusSql, restSql };
