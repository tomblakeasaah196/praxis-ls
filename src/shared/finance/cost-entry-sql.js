"use strict";

/**
 * Shared SQL for reading `cost_entry` NET of what was taken back.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 *
 * A cost taken back is written as a row of its own with a POSITIVE `amount`:
 * chk_cost_entry_amount_nonneg (0497) forbids a negative. The category says it
 * is a credit. Three things write one:
 *
 *   reconciliation_reversal   Budget Reconciliation (MOD-76) settles a line
 *                             lower than what the file already carries
 *   procurement_reversal      a posted supplier bill is reversed (MOD-61)
 *   financing_reversal        a loan's interest or fee is taken back, or a file
 *                             used less of the loan than was said (MOD-53)
 *
 * Every read that means "net actual spend" therefore has to SUBTRACT those rows.
 * An unsigned `SUM(amount)` reads a correction DOWN as spend UP: a file whose
 * actual was corrected from 100k to 80k would report 120k. That is one rule, and
 * it lives here once rather than being re-typed into every `SUM(cost_entry.amount)`
 * in the tree (a file 360's actual_cost, a margin report, the master-ledger
 * matrix, a dictionary-item trend). A second copy is a copy that drifts.
 *
 * WHAT `amount` HOLDS: what the cost takes out of the company, in francs (KB
 * §6.7). A charge of our own is before VAT, which we deduct. A charge paid for
 * the client is with its supplier's VAT, which the client pays back with it.
 *
 * Usage, interpolated into a query, never with user input (there is none here):
 *
 *   const { netAmountSql } = require("../../../shared/finance/cost-entry-sql");
 *   `SELECT COALESCE(${netAmountSql("ce")}, 0) AS actual FROM cost_entry ce ...`
 *   `SELECT COALESCE(${netAmountSql()}, 0)   AS total  FROM cost_entry ...`   // no alias
 *   `SELECT ${signedAmountSql("ce")} AS amount FROM cost_entry ce ...`        // one row
 */

/** What `dossier_reconciliation.service.settle()` stamps on what a line still had to carry. */
const SETTLED_CATEGORY = "reconciliation";
/** What it stamps on a line settled lower. */
const REVERSAL_CATEGORY = "reconciliation_reversal";
/** What `supplier-invoice-reversed-cost-entry` stamps on a bill taken back. */
const BILL_REVERSAL_CATEGORY = "procurement_reversal";
/** The interest and the fees of a loan, on the files that used its money, and what takes them back (debt.costs.js). */
const FINANCING_CATEGORY = "financing";
const FINANCING_REVERSAL_CATEGORY = "financing_reversal";
const CREDITS_SQL = [REVERSAL_CATEGORY, BILL_REVERSAL_CATEGORY, FINANCING_REVERSAL_CATEGORY].map((c) => `'${c}'`).join(", ");

/**
 * One row's amount, below zero when it takes a cost back. `alias` is the table
 * alias in the query (`"ce"`); pass `""` (or omit) when the table is unaliased.
 * The output is a constant SQL fragment: `alias` is a code-supplied identifier,
 * not user input.
 */
function signedAmountSql(alias = "") {
  const p = alias ? `${alias}.` : "";
  return `CASE WHEN ${p}category IN (${CREDITS_SQL}) THEN -${p}amount ELSE ${p}amount END`;
}

/** `SUM(...)` of `signedAmountSql`: what was really spent. */
const netAmountSql = (alias = "") => `SUM(${signedAmountSql(alias)})`;

/**
 * What a cost is, in the reader's words rather than in ids: its charge in both
 * languages, the supplier bill it comes from (or that was taken back) and who
 * sent it. For a query that reads the cost as `ce`; `COST_ORIGIN_COLUMNS` in its
 * SELECT, `COST_ORIGIN_JOIN` in its FROM.
 */
const COST_ORIGIN_COLUMNS =
  "charge.code AS item_code, charge.label_en AS item_label_en, charge.label_fr AS item_label_fr, " +
  "bill.supplier_invoice_id, COALESCE(bill.doc_number, bill.supplier_ref) AS bill_number, supplier.name AS supplier_name";
const COST_ORIGIN_JOIN =
  "LEFT JOIN dictionary_item charge ON charge.dictionary_item_id = ce.dictionary_item_id " +
  "LEFT JOIN journal_entry origin ON origin.entry_id = ce.entry_id " +
  // A bill taken back is linked by the entry that reverses it.
  "LEFT JOIN supplier_invoice bill ON bill.entry_id = COALESCE(origin.corrects_entry_id, origin.entry_id) " +
  "LEFT JOIN supplier_master supplier ON supplier.supplier_id = bill.supplier_id";

/** True when a paper is attached to a budget line on its file's reconciliation. */
const paperOnSheetSql = (costingLineId) =>
  "EXISTS (SELECT 1 FROM dossier_reconciliation_line sheet " +
  "JOIN dossier_reconciliation_document paper ON paper.line_id = sheet.line_id " +
  `WHERE sheet.costing_line_id = ${costingLineId})`;

/**
 * True for a cost that still needs its paper: none on the cost itself (a supplier
 * bill is its own), none on its line of the file's reconciliation. What takes a
 * cost back is not a cost to prove, nor is a file's part of a loan's interest:
 * its paper is the loan's.
 */
const costNeedsPaperSql = (alias) =>
  `(${alias}.proof_vault_id IS NULL AND COALESCE(${alias}.category, '') NOT IN (${CREDITS_SQL}, '${FINANCING_CATEGORY}') ` +
  `AND NOT ${paperOnSheetSql(`${alias}.costing_line_id`)})`;

module.exports = {
  signedAmountSql, netAmountSql, SETTLED_CATEGORY, REVERSAL_CATEGORY, BILL_REVERSAL_CATEGORY,
  FINANCING_CATEGORY, FINANCING_REVERSAL_CATEGORY,
  paperOnSheetSql, costNeedsPaperSql,
  COST_ORIGIN_COLUMNS, COST_ORIGIN_JOIN,
};
