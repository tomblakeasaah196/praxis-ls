/**
 * What the client of one file was billed, paid and still owes, invoice by
 * invoice (OPS-14). The Outstanding figure of the file was right and its tab
 * showed nothing that explained it: no receipt, no credit note, no deposit.
 *
 * Every figure is the one the rest of the app says (shared/finance), so the
 * lines add up to the tile: billed less paid less credited is what is left.
 */
"use strict";
const { POSTED_SQL, paidSql, receivedSql, creditedSql, owedSql, invoiceDateSql } = require("../../../shared/finance/invoice-owed.sql");
const { standsSql, refundedSql, refundAskedSql, leftSql } = require("../../../shared/finance/deposits.sql");
const byFile = require("../../finance/final_invoice/final_invoice.by-file.repo");

const numbers = (row, keys) => ({ ...row, ...Object.fromEntries(keys.map((k) => [k, Number(row[k] || 0)])) });

/** The invoices issued on the file, the newest first. A draft bills nothing yet. */
async function invoicesOf(client, dossierId) {
  const { rows } = await client.query(
    `SELECT i.invoice_id, i.doc_number AS ref, ${invoiceDateSql("i")} AS issued_on, i.payment_due_on AS due_on,
            i.total_ttc AS billed, ${paidSql("i")} AS received, ${paidSql("i")} - ${receivedSql("i")} AS from_deposits,
            ${creditedSql("i")} AS credited, ${owedSql("i")} AS left_to_pay
       FROM invoice i
      WHERE i.dossier_id = $1 AND i.type = 'FINAL' AND i.status IN ${POSTED_SQL}
      ORDER BY issued_on DESC, i.created_at DESC`,
    [dossierId],
  );
  return rows.map((r) => numbers(r, ["billed", "received", "from_deposits", "credited", "left_to_pay"]));
}

/**
 * The client's money no invoice of the file has used, Paid Ahead in Billing by
 * file, said by what it is: a deposit an invoice can still deduct, a deposit
 * somebody asked to give back, and what was paid on an invoice credited since.
 *
 * @returns {Promise<{ invoices: object[], unused_deposits: number, refund_waiting: number, paid_too_much: number }>}
 */
async function receivablesOf(client, dossierId) {
  const invoices = await invoicesOf(client, dossierId);
  const { rows: [deposits] } = await client.query(
    `SELECT COALESCE(SUM(${leftSql("a")}), 0) AS unused,
            COALESCE(SUM(${refundAskedSql("a")} - ${refundedSql("a")}) FILTER (WHERE ${standsSql("a")}), 0) AS going_back
       FROM advance a WHERE a.dossier_id = $1`,
    [dossierId],
  );
  const { rows: [file] } = await byFile.listPaged(client, { dossier_id: dossierId, limit: 1 });
  const unused = Number(deposits.unused);
  const goingBack = Number(deposits.going_back);
  const ahead = Number((file && file.paid_ahead) || 0);
  return { invoices, unused_deposits: unused, refund_waiting: goingBack, paid_too_much: Math.max(ahead - unused - goingBack, 0) };
}

module.exports = { receivablesOf };
