/**
 * SQL of the supporting documents of a file (BIL-04): every place that keeps
 * the proof of a cost.
 *
 * Each source answers with the same columns, so a new one is one more SELECT:
 * the document, where it was put, the budget line or the charge it proves, and
 * what was written about it.
 */
"use strict";

const { BILL_REVERSAL_CATEGORY } = require("../../../shared/finance/cost-entry-sql");

/**
 * SHEET    attached to a line of the reconciliation.
 * REQUEST  on a line of a payment request that was paid: a paper on one nobody
 *          paid yet is a quote, not the proof of a cost.
 * ADVANCE  a receipt that justified a cash advance for this file.
 * COST     kept on a cost of the file. The row that takes a reversed bill back
 *          repeats its paper, so it is left out.
 * INVOICE  brought in on one of the file's invoices, for a charge.
 */
const PROOFS = `
  SELECT rd.doc_id, 'SHEET' AS source, 1 AS rank, rl.costing_line_id, NULL::uuid AS dictionary_item_id, rd.note, NULL::text AS paper,
         rd.uploaded_at AS added_at, rd.uploaded_by AS added_by
    FROM dossier_reconciliation r
    JOIN dossier_reconciliation_line rl ON rl.reconciliation_id = r.reconciliation_id
    JOIN dossier_reconciliation_document rd ON rd.line_id = rl.line_id
   WHERE r.dossier_id = $1
  UNION ALL
  SELECT crl.proof_vault_id, 'REQUEST', 2, crl.costing_line_id, crl.dictionary_item_id, NULL, cr.doc_number, NULL, NULL
    FROM cash_request cr
    JOIN cash_request_line crl ON crl.cash_request_id = cr.cash_request_id
   WHERE cr.dossier_id = $1 AND crl.proof_vault_id IS NOT NULL
     AND cr.status IN ('PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED_SHORT', 'JUSTIFIED')
  UNION ALL
  SELECT ce.proof_vault_id, 'COST', 3, ce.costing_line_id, ce.dictionary_item_id, NULL, ce.document_ref, NULL, NULL
    FROM cost_entry ce
   WHERE ce.dossier_id = $1 AND ce.proof_vault_id IS NOT NULL AND COALESCE(ce.category, '') <> '${BILL_REVERSAL_CATEGORY}'
  UNION ALL
  SELECT rr.proof_vault_id, 'ADVANCE', 4, NULL, NULL, rr.memo, ra.doc_number, rr.created_at, rr.created_by
    FROM regie_retirement rr
    JOIN regie_advance ra ON ra.regie_advance_id = rr.regie_advance_id
   WHERE rr.dossier_id = $1 AND rr.kind = 'RECEIPT' AND rr.proof_vault_id IS NOT NULL
  UNION ALL
  SELECT b.doc_id, 'INVOICE', 5, NULL, b.dictionary_item_id, b.note, i.doc_number, b.added_at, b.added_by
    FROM invoice i
    JOIN invoice_bill b ON b.invoice_id = i.invoice_id
   WHERE i.dossier_id = $1 AND i.status NOT IN ('CANCELLED', 'REVERSED')`;

/** A document that is still there: neither archived nor in the Trash. */
const KEPT = "v.status <> 'ARCHIVED' AND v.trashed_at IS NULL";

async function proofs(client, dossierId) {
  const { rows } = await client.query(
    `SELECT p.source, p.costing_line_id, p.dictionary_item_id, p.note, p.paper,
            cl.label AS line_label, cl.line_no, item.label_en AS charge_en, item.label_fr AS charge_fr,
            v.doc_id, v.doc_type, v.original_name, v.storage_path, kind.name_en AS doc_type_name_en, kind.name_fr AS doc_type_name_fr,
            COALESCE(p.added_at, v.created_at) AS added_at, u.full_name AS added_by_name
       FROM (${PROOFS}) p
       JOIN document_vault v ON v.doc_id = p.doc_id AND ${KEPT}
       LEFT JOIN costing_line cl ON cl.costing_line_id = p.costing_line_id
       LEFT JOIN dictionary_item item ON item.dictionary_item_id = p.dictionary_item_id
       LEFT JOIN dictionary_ref kind ON kind.ref_id = v.doc_type_ref_id
       LEFT JOIN person_seen u ON u.user_id = COALESCE(p.added_by, v.uploaded_by)
      ORDER BY p.rank, COALESCE(p.added_at, v.created_at), v.doc_id`,
    [dossierId],
  );
  return rows;
}

/** How many documents prove a cost of this file: the count on its tab. */
async function count(client, dossierId) {
  const { rows } = await client.query(
    `SELECT COUNT(DISTINCT v.doc_id)::int AS n FROM (${PROOFS}) p JOIN document_vault v ON v.doc_id = p.doc_id AND ${KEPT}`,
    [dossierId],
  );
  return rows[0].n;
}

/** The lines of the file's approved budget: a charge that is on one of them only belongs there. */
async function budgetLines(client, dossierId) {
  const { rows } = await client.query(
    `SELECT cl.dictionary_item_id, cl.label, cl.line_no
       FROM costing_line cl JOIN costing c ON c.costing_id = cl.costing_id
      WHERE c.dossier_id = $1 AND c.status = 'APPROVED_LOCKED' ORDER BY cl.line_no`,
    [dossierId],
  );
  return rows;
}

module.exports = { proofs, count, budgetLines };
