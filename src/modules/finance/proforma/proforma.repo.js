/**
 * Proforma / customer-advance repository (MOD-50). All `advance` SQL lives here.
 */
"use strict";
const { insertOne, getById, page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { POSTED_SQL, netBilledSql, paidSql, settledSql, owedSql, invoiceDateSql } = require("../../../shared/finance/invoice-owed.sql");
const { standsSql, refundedSql, refundAskedSql, leftSql, serviceLeftSql } = require("../../../shared/finance/deposits.sql");

const insertAdvance = (client, data) => insertOne(client, "advance", data);
const getAdvance = (client, id) => getById(client, "advance", "advance_id", id);

/** The operations file an advance is for: whose it is, and which company of the group runs it. */
async function fileFor(client, dossierId) {
  const { rows } = await client.query("SELECT dossier_id, ref, client_id, entity_id FROM dossier_visible WHERE dossier_id = $1", [dossierId]);
  return rows[0] || null;
}

/**
 * Hold the file while a deposit is asked for on it, or its deposits and invoices
 * are matched: a deposit recorded while an invoice is posted would otherwise see
 * no invoice, and the invoice no deposit. Not FOR UPDATE, which would wait for
 * every journal line another transaction writes on the file.
 */
const holdFile = (client, dossierId) => client.query("SELECT 1 FROM dossier_visible WHERE dossier_id = $1 FOR NO KEY UPDATE", [dossierId]);

/** Whether this company counts VAT on the deposits it receives (15975). */
async function countsDepositVat(client, entityId) {
  const { rows } = await client.query("SELECT deposit_vat FROM corporate_entity WHERE entity_id = $1", [entityId]);
  return rows.length > 0 && rows[0].deposit_vat === true;
}

/**
 * What the file's posted invoices charge, less what was credited since: its
 * disbursements, and its services with their VAT. One row for each invoice, with
 * the quotation it was made from and when it was written.
 */
async function billedOn(client, { dossierId, entityId }) {
  const { rows } = await client.query(
    `SELECT b.quotation_id, b.created_at AS at, ${netBilledSql("i", "disbursement_total")}::float AS disbursement,
            (${netBilledSql("i", "service_ht")} + ${netBilledSql("i", "vat_total")})::float AS service
       FROM invoice i JOIN invoice b ON b.invoice_id = COALESCE(i.reverses_invoice_id, i.invoice_id)
      WHERE i.dossier_id = $1 AND i.entity_id = $2 GROUP BY b.invoice_id`,
    [dossierId, entityId],
  );
  return rows;
}

/**
 * What is still held of each of the file's deposits (deposits.sql): the part that
 * pays for services, and the rest, with the quotation it was asked on.
 */
async function heldOn(client, { clientId, dossierId, entityId }) {
  const { rows } = await client.query(
    `SELECT di.quotation_id, a.created_at AS at, ${serviceLeftSql("a")}::float AS service, (${leftSql("a")} - ${serviceLeftSql("a")})::float AS rest
       FROM advance a LEFT JOIN journal_entry je ON je.entry_id = a.entry_id
       LEFT JOIN deposit_invoice di ON di.deposit_invoice_id = a.deposit_invoice_id
      WHERE a.client_id = $1 AND a.dossier_id = $2 AND COALESCE(je.entity_id, $3) = $3`,
    [clientId, dossierId, entityId],
  );
  return rows;
}

/** The VAT a deposit's own entry declared, by account and code. */
async function vatOnEntry(client, entryId) {
  const { rows } = await client.query(
    `SELECT account_code, tax_code_id, SUM(credit) AS amount FROM journal_line
      WHERE entry_id = $1 AND tax_code_id IS NOT NULL AND credit > 0 GROUP BY 1, 2 ORDER BY 1, 2`,
    [entryId],
  );
  return rows;
}

/** The deposit an entry recorded, whichever screen reverses it. `corrects` is the deposit whose reversal this entry is. */
async function advanceOfEntry(client, entryId) {
  const { rows } = await client.query(
    `SELECT a.*, je.entity_id, a.entry_id IS DISTINCT FROM $1 AS corrects FROM advance a JOIN journal_entry je ON je.entry_id = a.entry_id
      WHERE a.entry_id = $1 OR a.entry_id = (SELECT corrects_entry_id FROM journal_entry WHERE entry_id = $1)`, [entryId]);
  return rows[0] || null;
}

/** A deposit, held, with its number, its client, its company, and what became of it (deposits.sql). */
async function depositInFull(client, id, { forUpdate = false } = {}) {
  const { rows } = await client.query(
    `SELECT a.*, je.entity_id, COALESCE(di.doc_number, a.doc_number) AS number, COALESCE(c.trading_name, c.name, c.legal_name) AS client_name,
            ${standsSql("a")} AS stands, ${refundedSql("a")}::float AS refunded, ${refundAskedSql("a")}::float AS refund_asked
       FROM advance a JOIN journal_entry je ON je.entry_id = a.entry_id
       LEFT JOIN deposit_invoice di ON di.deposit_invoice_id = a.deposit_invoice_id
       LEFT JOIN client_master c ON c.client_id = a.client_id
      WHERE a.advance_id = $1${forUpdate ? " FOR UPDATE OF a" : ""}`, [id]);
  return rows[0] || null;
}

/** What each invoice has of each deposit today: what it took when it was posted, and every move since. */
const TAKEN = `SELECT m.invoice_id, m.advance_id, SUM(m.amount) AS amount, SUM(m.service_amount) AS service_amount FROM (
    SELECT invoice_id, advance_id, amount, service_amount FROM invoice_advance
    UNION ALL SELECT invoice_id, advance_id, amount, service_amount FROM invoice_advance_move) m
  GROUP BY 1, 2 HAVING SUM(m.amount) > 0`;

/**
 * The file's posted invoices, held, oldest first, with what each still owes and
 * how much of that is disbursements. Read after the lock, so what a receipt
 * recorded at the same moment paid is counted.
 */
async function invoicesOwing(client, { clientId, dossierId, entityId }) {
  const mine = `i.type = 'FINAL' AND i.status IN ${POSTED_SQL} AND i.client_id = $1 AND i.dossier_id = $2 AND i.entity_id = $3`;
  await client.query(`SELECT 1 FROM invoice i WHERE ${mine} ORDER BY i.payment_due_on ASC NULLS LAST, i.created_at ASC FOR NO KEY UPDATE`, [clientId, dossierId, entityId]);
  const { rows } = await client.query(
    `SELECT f.*, LEAST(GREATEST(f.disbursements - (f.paid - f.services_taken), 0), f.owed) AS disbursement_owed FROM (
       SELECT i.invoice_id, i.doc_number, i.client_id, i.dossier_id, i.entity_id, i.entry_id, ${invoiceDateSql("i")}::text AS issued_on, i.created_at,
              ${owedSql("i")} AS owed, ${paidSql("i")} AS paid,
              i.disbursement_total - COALESCE((SELECT SUM(cn.disbursement_total) FROM invoice cn WHERE cn.reverses_invoice_id = i.invoice_id AND cn.type = 'CREDIT_NOTE' AND cn.status IN ${POSTED_SQL}), 0) AS disbursements,
              COALESCE((SELECT SUM(t.service_amount) FROM (${TAKEN}) t WHERE t.invoice_id = i.invoice_id), 0) AS services_taken
         FROM invoice i WHERE ${mine}
     ) f WHERE f.owed > 0 ORDER BY f.issued_on, f.created_at, f.doc_number`,
    [clientId, dossierId, entityId],
  );
  return rows;
}

/** The deposits on one invoice, the last received first, or the invoices one deposit is on: each with the invoice's own facts. */
async function takenOn(client, { invoiceId = null, advanceId = null }) {
  const { rows } = await client.query(
    `SELECT t.*, i.doc_number, i.client_id, i.dossier_id, i.entity_id, i.entry_id, ${invoiceDateSql("i")}::text AS issued_on
       FROM (${TAKEN}) t JOIN invoice i ON i.invoice_id = t.invoice_id JOIN advance a ON a.advance_id = t.advance_id
      WHERE ($1::uuid IS NULL OR t.invoice_id = $1) AND ($2::uuid IS NULL OR t.advance_id = $2)
      ORDER BY a.received_on DESC, a.created_at DESC, i.created_at`,
    [invoiceId, advanceId],
  );
  return rows;
}

/** What an invoice was settled for beyond what it asks. */
async function settledBeyond(client, invoiceId) {
  const { rows } = await client.query(`SELECT GREATEST(${settledSql("i")} - i.total_ttc, 0) AS amount FROM invoice i WHERE i.invoice_id = $1`, [invoiceId]);
  return rows[0] ? Number(rows[0].amount) : 0;
}

/** These deposits, held, as they stand. */
async function advancesOf(client, ids) {
  const { rows } = await client.query("SELECT * FROM advance WHERE advance_id = ANY($1::uuid[]) ORDER BY advance_id FOR UPDATE", [ids]);
  return rows;
}

/** One move of a deposit on an invoice: off what is left of it when `amount` is above zero, back to it below. */
async function insertMove(client, move) {
  await client.query("UPDATE advance SET applied_amount = applied_amount + $2, service_applied = service_applied + $3 WHERE advance_id = $1", [move.advance_id, move.amount, move.service_amount]);
  await client.query("UPDATE invoice SET advance_since = advance_since + $2 WHERE invoice_id = $1", [move.invoice_id, move.amount]);
  return insertOne(client, "invoice_advance_move", move);
}

const refundServices = (client, id, amount) => client.query("UPDATE advance SET service_refunded = service_refunded + $2 WHERE advance_id = $1", [id, amount]);

/**
 * One page of advances, plus how many match the filter in total.
 *
 * `q` searches CLIENT NAME — the field the Finance hub's Proforma tab filters
 * on. It had no text search at all, so the hub filtered names in the browser
 * over a set `page()` had already clamped to 50.
 *
 * @returns {Promise<{rows: Array<object>, total: number}>}
 */
async function listAdvances(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.client_id) { params.push(q.client_id); wh.push("a.client_id = $" + params.length); }
  if (q.dossier_id) { params.push(q.dossier_id); wh.push("a.dossier_id = $" + params.length); }
  if (q.q) { params.push("%" + q.q + "%"); wh.push("c.name ILIKE $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    // What reached an account kept in another currency is said with that currency: its entry's own line has it.
    "SELECT a.*, CASE WHEN a.account_amount IS NOT NULL THEN (SELECT jl.currency FROM journal_line jl " +
      "WHERE jl.entry_id = a.entry_id AND jl.debit = a.account_amount AND jl.currency <> 'XAF' LIMIT 1) END AS account_currency, " +
      `${TOTAL_COL} FROM advance a ` +
      "LEFT JOIN client_master c ON c.client_id = a.client_id " +
      where + " ORDER BY a.created_at DESC LIMIT $1 OFFSET $2",
    params,
  );
  return splitTotal(rows);
}

/** One page of the proforma invoices themselves, newest first: what the Control Tower's tile counts. */
async function listProformas(client, q = {}) {
  const { limit, offset } = page(q);
  const { rows } = await client.query(
    "SELECT i.invoice_id, i.doc_number, i.status, i.currency, i.total_ttc, i.created_at, c.name AS client_name, " +
      `${TOTAL_COL} FROM invoice i LEFT JOIN client_master c ON c.client_id = i.client_id ` +
      "WHERE i.type = 'PROFORMA' ORDER BY i.created_at DESC LIMIT $1 OFFSET $2",
    [limit, offset],
  );
  return splitTotal(rows);
}

module.exports = {
  insertAdvance, getAdvance, fileFor, holdFile, countsDepositVat, billedOn, heldOn, vatOnEntry,
  advanceOfEntry, depositInFull, invoicesOwing, takenOn, settledBeyond, advancesOf, insertMove, refundServices,
  listAdvances, listProformas,
};
