/**
 * Smart-receivables repository (MOD-52). Receipts, allocations, and the
 * outstanding/ageing reads. All SQL for this module lives here.
 */
"use strict";
const { insertOne, updateOne, getById, page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { POSTED_SQL, settledSql, owedSql } = require("../../../shared/finance/invoice-owed.sql");

const insertReceipt = (client, data) => insertOne(client, "payment_receipt", data);
const getReceipt = (client, id) => getById(client, "payment_receipt", "receipt_id", id);
const insertAllocation = (client, data) => insertOne(client, "payment_allocation", data);

const updateReceipt = (client, id, fields) => {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and writable allow-list in query-helpers.
  if (!Object.keys(fields).length) return getReceipt(client, id);
  return updateOne(client, "payment_receipt", "receipt_id", id, fields, "*", null);
};

/** Treasury account -> its GL cash account (521/571/538x). */
async function treasuryCoa(client, treasuryAccountId) {
  const { rows } = await client.query("SELECT coa_code FROM treasury_account WHERE treasury_account_id = $1", [treasuryAccountId]);
  return rows[0] ? rows[0].coa_code : null;
}

/**
 * Open FINAL invoices, oldest first, each with what it still owes
 * (invoice-owed.sql): its total less the money received, the advance deducted
 * and the credit notes, which is `allocated` here. `entry_id` is its posting,
 * whose account the money received is credited to (E2E-77).
 *
 * `forUpdate` locks the invoice rows for the caller's transaction (DATA 5.3).
 * Without it two concurrent receipts for the same client both saw the same open
 * invoices, both FIFO-allocated against them, and both committed — allocating an
 * invoice beyond its value. That makes `outstanding` negative, and because this
 * very query filters `outstanding > 0`, the over-allocated invoice then
 * DISAPPEARS from ageing and dunning. The error hides itself.
 *
 * FOR UPDATE cannot be used with the LEFT JOIN aggregate in one statement
 * (Postgres: "FOR UPDATE cannot be applied to the nullable side of an outer
 * join"), so the lock is taken on `invoice` explicitly first, in the same order
 * the allocation walks them — oldest due date first — which also gives a
 * consistent lock order and avoids deadlock between two concurrent receipts.
 */
async function openInvoices(client, { clientId = null, forUpdate = false }) {
  if (forUpdate) {
    await client.query(
      "SELECT i.invoice_id FROM invoice i " +
        `WHERE i.type = 'FINAL' AND i.status IN ${POSTED_SQL} ` +
        "  AND ($1::uuid IS NULL OR i.client_id = $1) " +
        "ORDER BY i.payment_due_on ASC NULLS LAST, i.created_at ASC " +
        "FOR UPDATE",
      [clientId],
    );
  }

  const { rows } = await client.query(
    "SELECT i.invoice_id, i.doc_number, i.client_id, i.entry_id, i.total_ttc, i.payment_due_on, " +
      `  ${settledSql("i")} AS allocated, ${owedSql("i")} AS outstanding ` +
      "FROM invoice i " +
      `WHERE i.type = 'FINAL' AND i.status IN ${POSTED_SQL} ` +
      `  AND ${owedSql("i")} > 0 ` +
      "  AND ($1::uuid IS NULL OR i.client_id = $1) " +
      "ORDER BY i.payment_due_on ASC NULLS LAST, i.created_at ASC",
    [clientId],
  );
  return rows;
}

/**
 * One page of receipts, plus how many match the filter in total.
 *
 * `q` searches CLIENT NAME, the field the Finance hub's Receipts tab filters
 * on — previously done in the browser over a truncated set.
 *
 * limit/offset now go through `page()` rather than being taken raw: the caller
 * passed `q.limit` straight from the query string, so a non-numeric or
 * unbounded value reached the SQL unclamped.
 *
 * `month=current` keeps the receipts of this month that reached the books: what
 * the Control Tower's tile adds up.
 *
 * @returns {Promise<{rows: Array<object>, total: number}>}
 */
async function listReceipts(client, { clientId = null, limit, offset, q: text = null, month = null } = {}) {
  const { limit: lim, offset: off } = page({ limit, offset });
  const params = [lim, off];
  const wh = ["1=1"];
  if (clientId) { params.push(clientId); wh.push("r.client_id = $" + params.length); }
  if (text) { params.push("%" + text + "%"); wh.push("c.name ILIKE $" + params.length); }
  if (month === "current") wh.push("r.status = 'POSTED_LOCKED' AND r.received_on >= date_trunc('month', CURRENT_DATE)::date");
  const { rows } = await client.query(
    `SELECT r.*, c.name AS client_name, ${TOTAL_COL} FROM payment_receipt r ` +
      "LEFT JOIN client_master c ON c.client_id = r.client_id " +
      "WHERE " + wh.join(" AND ") +
      " ORDER BY r.received_on DESC, r.created_at DESC LIMIT $1 OFFSET $2",
    params,
  );
  return splitTotal(rows);
}

async function allocationsForReceipt(client, receiptId) {
  const { rows } = await client.query("SELECT * FROM payment_allocation WHERE receipt_id = $1", [receiptId]);
  return rows;
}

module.exports = { insertReceipt, getReceipt, updateReceipt, insertAllocation, treasuryCoa, openInvoices, listReceipts, allocationsForReceipt };
