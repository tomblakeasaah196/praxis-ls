/**
 * Credit-note repository (MOD-51). Credit notes are invoice rows with
 * type='CREDIT_NOTE'; all SQL for this module lives here.
 */
"use strict";
const { insertOne, getById, page, updateOne, splitTotal } = require("../../../shared/db/query-helpers");
const { invoiceDateSql, creditedSql } = require("../../../shared/finance/invoice-owed.sql");
const { listLines } = require("../final_invoice/final_invoice.repo");

const insertInvoice = (client, data) => insertOne(client, "invoice", data);
const getInvoice = (client, id) => getById(client, "invoice", "invoice_id", id);

async function updateInvoice(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return getInvoice(client, id);
  return updateOne(client, "invoice", "invoice_id", id, fields, "*", null, { touch: "updated_at" });
}

async function deleteLines(client, invoiceId) {
  await client.query("DELETE FROM invoice_line WHERE invoice_id = $1", [invoiceId]);
}
const insertLine = (client, data) => insertOne(client, "invoice_line", data);
const updateLine = (client, lineId, fields) => updateOne(client, "invoice_line", "invoice_line_id", lineId, fields);

/**
 * What an invoice was issued for and what its posted credit notes took back.
 * `lock` holds it until the caller commits: two notes on one invoice posted at
 * the same moment would each read the other as not there yet.
 */
async function creditedOf(client, invoiceId, { lock = false } = {}) {
  const { rows } = await client.query(
    `SELECT i.invoice_id, i.doc_number, i.currency, i.total_ttc, ${creditedSql("i")} AS credited FROM invoice i WHERE i.invoice_id = $1${lock ? " FOR NO KEY UPDATE OF i" : ""}`,
    [invoiceId],
  );
  return rows[0] || null;
}

/** A credit note with what a person calls its client, its file and the invoice it credits: the row holds their ids. */
const NAMED =
  "SELECT i.*, CASE WHEN i.doc_number IS NULL THEN (SELECT sum(il.line_ht) FROM invoice_line il WHERE il.invoice_id = i.invoice_id) END AS lines_ht, " +
  `${invoiceDateSql("i")} AS invoice_date, c.name AS client_name, d.ref AS dossier_ref, orig.doc_number AS original_number, ` +
  `orig.total_ttc AS original_total, ${creditedSql("orig")} AS original_credited ` +
  "FROM invoice i LEFT JOIN client_master c ON c.client_id = i.client_id " +
  "LEFT JOIN dossier_visible d ON d.dossier_id = i.dossier_id " +
  "LEFT JOIN invoice orig ON orig.invoice_id = i.reverses_invoice_id WHERE i.type = 'CREDIT_NOTE'";

async function listCreditNotes(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.status) { params.push(q.status); wh.push("i.status = $" + params.length); }
  if (q.client_id) { params.push(q.client_id); wh.push("i.client_id = $" + params.length); }
  if (q.reverses_invoice_id) { params.push(q.reverses_invoice_id); wh.push("i.reverses_invoice_id = $" + params.length); }
  const { rows } = await client.query(
    NAMED + wh.map((w) => " AND " + w).join("") + " ORDER BY i.created_at DESC LIMIT $1 OFFSET $2", params);
  return splitTotal(rows).rows;
}

/** One credit note, named the same way. */
async function getCreditNote(client, id) {
  const { rows } = await client.query(NAMED + " AND i.invoice_id = $1", [id]);
  return rows[0] || null;
}

module.exports = { insertInvoice, getInvoice, updateInvoice, deleteLines, insertLine, updateLine, listLines, creditedOf, listCreditNotes, getCreditNote };
