/**
 * Lock a document row before it takes a number (audit DN-05, 15/12/2026).
 *
 * Every poster read the row, checked it was a DRAFT, then opened its
 * transaction. Two posts of the same draft at once both passed the check, both
 * took a number and booked an entry, and the second update overwrote the
 * first: a gap in a legal series and two journal entries for one document.
 *
 * Called as the first statement inside the transaction. FOR UPDATE makes the
 * second post wait for the first to commit, and READ COMMITTED then hands it
 * the committed row, so the status it re-checks is the real one.
 */
"use strict";

const { AppError } = require("../../utils/errors");

// Identifiers are interpolated, so only these may be named.
const TABLES = {
  invoice: "invoice_id",
  payment_receipt: "receipt_id",
  reconciliation: "reconciliation_id",
  cash_count: "cash_count_id",
  supplier_invoice: "supplier_invoice_id",
};

async function lockDocument(client, table, id) {
  const pk = TABLES[table];
  if (!pk) throw new Error("lockDocument: unknown table " + table);
  const { rows } = await client.query(`SELECT * FROM ${table} WHERE ${pk} = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw new AppError("NOT_FOUND", "Document not found", 404);
  return rows[0];
}

/** Lock, then refuse unless the row is still in one of `statuses`. */
async function lockForPost(client, table, id, statuses, message) {
  const row = await lockDocument(client, table, id);
  if (!statuses.includes(row.status)) {
    throw new AppError("ALREADY_POSTED", message || "This document has already been posted (it is " + row.status + ").", 409);
  }
  return row;
}

module.exports = { lockDocument, lockForPost, TABLES };
