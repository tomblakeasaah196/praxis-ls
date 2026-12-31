/**
 * What each operations file was billed, received and has left to pay (BIL-01),
 * in SQL. Every figure is one the rest of the app already says: billed is
 * `netBilledSql`, left is `owedSql`, received is `receivedSql` on the file's
 * invoices plus the deposits paid on the file and not given back (`keptSql`),
 * and the money of its receipts that a credit note freed (`FREED`, INV-54).
 *
 *   paid_ahead = received - billed + left_to_pay
 *
 * so a row always adds up: it is the deposits no invoice has taken yet, and what
 * was paid on an invoice that was credited since.
 *
 * Reads `dossier_visible`: a file somebody is still filling in is not one yet.
 */
"use strict";
const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { POSTED_SQL, netBilledSql, receivedSql, owedSql } = require("../../../shared/finance/invoice-owed.sql");
const { keptSql } = require("../../../shared/finance/deposits.sql");
const { requestPaidSql } = require("../../../shared/finance/entry-stands.sql");
const { restSql } = require("../../../shared/finance/receipts.sql");
const { sortable } = require("../../../shared/records/changed-at");

const ISSUED = `(i.type = 'FINAL' AND i.status IN ${POSTED_SQL})`;
const ACCEPTED = "q.status IN ('ACCEPTED', 'CONVERTED') AND q.superseded_at IS NULL";

/**
 * What was paid on the file's invoices, freed by a credit note since, and is
 * still on its receipts, less what a refund of those notes gave back. It is the
 * client's money ahead on this file until its next invoice uses it.
 */
const FREED = `
      SELECT f.dossier_id, GREATEST(SUM(LEAST(f.released, f.rest)) - COALESCE((
               SELECT SUM(${requestPaidSql("cr")}) FROM cash_request cr JOIN invoice cn ON cn.invoice_id = cr.source_id
                WHERE cr.source_kind = 'CLIENT_REFUND' AND cr.status <> 'REJECTED' AND cn.dossier_id = f.dossier_id AND cn.reverses_invoice_id IS NOT NULL), 0), 0) AS held
        FROM (SELECT i.dossier_id, r.receipt_id, SUM(pa.released) AS released, ${restSql("r")} AS rest
                FROM payment_allocation pa JOIN invoice i ON i.invoice_id = pa.invoice_id JOIN payment_receipt r ON r.receipt_id = pa.receipt_id
               WHERE pa.released > 0 AND i.dossier_id IS NOT NULL GROUP BY i.dossier_id, r.receipt_id) f
       GROUP BY f.dossier_id`;

/** One row for each file with money on it: quoted and accepted, billed, or paid. */
const FILES = `
  SELECT d.dossier_id, d.ref AS dossier_ref, d.status AS dossier_status, d.client_id, c.name AS client_name, d.created_at,
         COALESCE(inv.invoices, 0) AS invoices,
         COALESCE(inv.billed, 0) AS billed,
         COALESCE(inv.paid, 0) + COALESCE(dep.received, 0) + COALESCE(freed.held, 0) AS received,
         COALESCE(inv.owed, 0) AS left_to_pay,
         COALESCE(inv.paid, 0) + COALESCE(dep.received, 0) + COALESCE(freed.held, 0) - COALESCE(inv.billed, 0) + COALESCE(inv.owed, 0) AS paid_ahead
    FROM dossier_visible d
    LEFT JOIN client_master c ON c.client_id = d.client_id
    LEFT JOIN (
      SELECT i.dossier_id,
             (COUNT(*) FILTER (WHERE ${ISSUED}))::int AS invoices,
             ${netBilledSql("i", "total_ttc")} AS billed,
             COALESCE(SUM(${owedSql("i")}) FILTER (WHERE ${ISSUED}), 0) AS owed,
             COALESCE(SUM(${receivedSql("i")}) FILTER (WHERE ${ISSUED}), 0) AS paid
        FROM invoice i
       WHERE i.dossier_id IS NOT NULL AND i.type IN ('FINAL', 'CREDIT_NOTE') AND i.status IN ${POSTED_SQL}
       GROUP BY i.dossier_id
    ) inv ON inv.dossier_id = d.dossier_id
    LEFT JOIN (
      SELECT a.dossier_id, SUM(${keptSql("a")}) AS received FROM advance a WHERE a.dossier_id IS NOT NULL GROUP BY a.dossier_id
    ) dep ON dep.dossier_id = d.dossier_id
    LEFT JOIN (${FREED}
    ) freed ON freed.dossier_id = d.dossier_id
   WHERE inv.dossier_id IS NOT NULL OR dep.dossier_id IS NOT NULL
      OR EXISTS (SELECT 1 FROM quotation q WHERE q.dossier_id = d.dossier_id AND ${ACCEPTED})`;

/** What somebody is looking for. */
const SHOW = {
  left: "f.left_to_pay > 0",
  not_billed: "f.invoices = 0",
  paid_ahead: "f.paid_ahead > 0",
};

function narrowed(q, params) {
  const wh = [];
  if (q.dossier_id) { params.push(q.dossier_id); wh.push(`f.dossier_id = $${params.length}`); }
  if (q.client_id) { params.push(q.client_id); wh.push(`f.client_id = $${params.length}`); }
  if (q.show) wh.push(SHOW[q.show]);
  if (q.q) {
    params.push(`%${q.q}%`);
    wh.push(`(f.dossier_ref ILIKE $${params.length} OR f.client_name ILIKE $${params.length})`);
  }
  return wh.length ? `WHERE ${wh.join(" AND ")}` : "";
}

const ORDER = sortable("dossier", "f", { created_at: "f.created_at" });

/** One page of files, the newest first, and how many the filter keeps. */
async function listPaged(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const where = narrowed(q, params);
  const { rows } = await client.query(
    `SELECT f.*, ${ORDER.changed}, ${TOTAL_COL} FROM (${FILES}) f ${where} ORDER BY ${ORDER.by(q, "f.created_at DESC")}, f.dossier_id LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

/** The figures of every file the filter keeps. */
async function totals(client, q = {}) {
  const params = [];
  const where = narrowed(q, params);
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS files, COALESCE(SUM(f.billed), 0) AS billed, COALESCE(SUM(f.received), 0) AS received,
            COALESCE(SUM(f.left_to_pay), 0) AS left_to_pay, COALESCE(SUM(f.paid_ahead), 0) AS paid_ahead
       FROM (${FILES}) f ${where}`,
    params,
  );
  return rows[0];
}

/** The accepted quotations of these files. */
async function quotationsOf(client, dossierIds) {
  if (!dossierIds.length) return [];
  const { rows } = await client.query(
    `SELECT q.dossier_id, q.quotation_id, q.doc_number, q.currency, q.fx_rate, q.total_ttc FROM quotation q
      WHERE q.dossier_id = ANY($1::uuid[]) AND ${ACCEPTED} ORDER BY q.created_at, q.quotation_id`,
    [dossierIds],
  );
  return rows;
}

module.exports = { listPaged, totals, quotationsOf };
