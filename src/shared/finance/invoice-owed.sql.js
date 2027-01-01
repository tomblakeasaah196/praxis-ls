/**
 * WHAT AN INVOICE STILL OWES: one definition, read by every screen and paper
 * that says it (E2E-77).
 *
 * Three things settle an invoice, and the client's own account in the ledger
 * records all three:
 *
 *   1. the money received against it (`payment_allocation`), unless the receipt
 *      was reversed since: that money never came (INV-53);
 *   2. the client's deposits: what was deducted when it was posted
 *      (`advance_applied`, 15770), and what was used on it or taken off it since
 *      (`advance_since`, 16300);
 *   3. the credit notes posted against it (`reverses_invoice_id`).
 *
 * About ten readers each took the total less the money received. With an
 * advance deducted or a credit note posted, the ledger said settled while the
 * ageing, the reminders, the client's page and the portal went on asking for
 * the full amount.
 *
 * Written as expressions rather than a join, so a reader keeps its own FROM and
 * its own row lock. Each reads two indexed lookups per invoice. The names are
 * unqualified on purpose: the caller's search_path says TEST or LIVE.
 */
"use strict";

const { standsSql } = require("./entry-stands.sql");

const IDENT = /^[a-z_][a-z0-9_]*$/i;

/** Issued to the client and no longer editable: the statuses that are real money. */
const POSTED_STATUSES = ["POSTED_LOCKED", "APPROVED_LOCKED", "ISSUED_LOCKED"];
const POSTED_SQL = `(${POSTED_STATUSES.map((s) => `'${s}'`).join(",")})`;

function ident(alias) {
  if (!IDENT.test(alias)) throw new Error("invoice-owed: bad alias");
  return alias;
}

/** The money received against it. The advance is not in it: that came in on the file, before the invoice. */
const receivedSql = (alias = "i") =>
  "COALESCE((SELECT SUM(owed_pa.amount) FROM payment_allocation owed_pa JOIN payment_receipt owed_pr ON owed_pr.receipt_id = owed_pa.receipt_id "
  + `WHERE owed_pa.invoice_id = ${ident(alias)}.invoice_id AND ${standsSql("owed_pr")}), 0)`;

/** What the client paid towards it: the money received against it, and their deposits, those used on it since it was posted included. */
const paidSql = (alias = "i") => `(${receivedSql(alias)} + COALESCE(${alias}.advance_applied, 0) + COALESCE(${alias}.advance_since, 0))`;

/**
 * `paidSql` line by line, for the invoice `$1`: each deposit with what it stands
 * for on this invoice today (what was taken when it was posted, and moved on it
 * or off it since), and each receipt that was not reversed.
 */
const PAYMENTS_SQL =
  "SELECT kind, id, number, received_on, amount::float AS amount FROM ("
  + "SELECT 'DEPOSIT' AS kind, a.advance_id AS id, COALESCE(di.doc_number, a.doc_number) AS number, a.received_on, a.created_at, SUM(t.amount) AS amount "
  + "FROM (SELECT advance_id, amount FROM invoice_advance WHERE invoice_id = $1 "
  + "UNION ALL SELECT advance_id, amount FROM invoice_advance_move WHERE invoice_id = $1) t "
  + "JOIN advance a ON a.advance_id = t.advance_id LEFT JOIN deposit_invoice di ON di.deposit_invoice_id = a.deposit_invoice_id "
  + "GROUP BY a.advance_id, di.doc_number "
  + "UNION ALL SELECT 'RECEIPT', r.receipt_id, r.doc_number, r.received_on, r.created_at, SUM(pa.amount) "
  + `FROM payment_allocation pa JOIN payment_receipt r ON r.receipt_id = pa.receipt_id WHERE pa.invoice_id = $1 AND ${standsSql("r")} GROUP BY r.receipt_id`
  + ") money WHERE amount <> 0 ORDER BY received_on, created_at, number";

/** What was credited against it since. */
const creditedSql = (alias = "i") =>
  "COALESCE((SELECT SUM(owed_cn.total_ttc) FROM invoice owed_cn "
  + `WHERE owed_cn.reverses_invoice_id = ${ident(alias)}.invoice_id AND owed_cn.type = 'CREDIT_NOTE' AND owed_cn.status IN ${POSTED_SQL}), 0)`;

/** Everything that settled it: paid and credited. */
const settledSql = (alias = "i") => `(${paidSql(alias)} + ${creditedSql(alias)})`;

/**
 * What it still owes, never below zero: an invoice credited after it was paid
 * leaves the client a credit, which is not a negative debt on that invoice.
 */
const owedSql = (alias = "i") => `GREATEST(${ident(alias)}.total_ttc - ${settledSql(alias)}, 0)`;

/**
 * WHAT A SUPPLIER'S BILL COMES TO before it is posted: its totals are written
 * at posting, so until then `amount_ttc` holds 0 and only its lines and VAT
 * say it. Read by Approvals and the search; the bills' own list counts it the
 * same way (`draft_ttc`, supplier_invoice.repo).
 */
const draftBillSql = (alias = "si") =>
  `(COALESCE(${ident(alias)}.vat_total, 0) + COALESCE((SELECT SUM(ROUND(bill_l.qty * bill_l.unit_price, bill_c.decimals)) `
  + `FROM supplier_invoice_line bill_l JOIN currency bill_c ON bill_c.code = ${alias}.currency `
  + `WHERE bill_l.supplier_invoice_id = ${alias}.supplier_invoice_id), 0))`;

/** The same whatever its state, and nothing rather than 0 for a bill with no line yet. */
const billTotalSql = (alias = "si") =>
  `CASE WHEN ${ident(alias)}.status IN ('DRAFT','MATCHED') THEN NULLIF(${draftBillSql(alias)}, 0) ELSE ${alias}.amount_ttc END`;

/**
 * WHAT WAS BILLED of one of an invoice's amounts, over the rows of the calling
 * query: the final invoices less the credit notes posted since. A credit note
 * holds positive amounts, so its type says which way it counts. Read by the
 * file's page, the margin report and the service type's figures (INV-07).
 */
const netBilledSql = (alias, column) =>
  `COALESCE(SUM(CASE WHEN ${ident(alias)}.type = 'CREDIT_NOTE' THEN -${alias}.${ident(column)} ELSE ${alias}.${column} END) `
  + `FILTER (WHERE ${alias}.type IN ('FINAL','CREDIT_NOTE') AND ${alias}.status IN ${POSTED_SQL}), 0)`;

/**
 * The part of it that is the company's to set against what the file cost (KB
 * §6.7): the services before our VAT, and what was paid for the client as they
 * pay it back. Our own VAT is collected for the State and earns nothing.
 */
const netBilledBeforeVatSql = (alias) => `(${netBilledSql(alias, "service_ht")} + ${netBilledSql(alias, "disbursement_total")})`;

/**
 * The day it was issued: `issued_on` (15770), else the date of its journal entry
 * for one posted before that column, else the day a draft was first saved.
 */
const invoiceDateSql = (alias = "i") =>
  `COALESCE(${ident(alias)}.issued_on, (SELECT owed_je.entry_date FROM journal_entry owed_je WHERE owed_je.entry_id = ${alias}.entry_id), company_today(${alias}.created_at))`;

/**
 * THE OTHER SIDE: what a supplier is paid for their bill. Its total less the tax
 * withheld from it, which is owed to the tax authority and sits on its own
 * account (KB §8.5), the "net payable" of a purchase order. The bill credits the
 * supplier with exactly this, so paying the full total paid the withheld tax a
 * second time and their account never closed.
 */
const supplierNetSql = (alias = "si") => `(${ident(alias)}.amount_ttc - COALESCE(${alias}.wht_total, 0))`;

/** What a supplier's bill still owes them. */
const supplierOwedSql = (alias = "si") => `GREATEST(${supplierNetSql(alias)} - COALESCE(${alias}.amount_paid, 0), 0)`;

/**
 * An amount of a bill in francs, at the rate the bill was booked at: both of the
 * above are in its own currency, and a total adds bills in several (E2E-95). To
 * the whole franc on each bill, as its entry is.
 */
const billFrancsSql = (sql, alias = "si") =>
  `(CASE WHEN ${ident(alias)}.fx_rate = 1 THEN ${sql} ELSE ROUND(${sql} * ${alias}.fx_rate, COALESCE((SELECT decimals FROM currency WHERE code = 'XAF'), 0)) END)`;

module.exports = {
  billTotalSql,
  POSTED_STATUSES, POSTED_SQL, PAYMENTS_SQL, receivedSql, paidSql, creditedSql, settledSql, owedSql, invoiceDateSql,
  netBilledSql, netBilledBeforeVatSql,
  supplierNetSql, supplierOwedSql, billFrancsSql,
};
