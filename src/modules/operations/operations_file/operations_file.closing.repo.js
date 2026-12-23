"use strict";
/** What is still open on an operations file (MOD-29), read when somebody closes it. */

const read = (client, dossierId, sql) => client.query(sql, [dossierId]).then((r) => r.rows);

/** Transit orders that carry no declaration yet, and delivery notes nobody signed. */
const papers = (client, dossierId) => read(client, dossierId,
  "SELECT 'transit_order' AS paper, transit_order_id AS id, ot_number AS ref, status, approval_state, created_at FROM transit_order " +
    " WHERE dossier_id = $1 AND status IN ('DRAFT', 'ISSUED', 'SIGNED') " +
  "UNION ALL " +
  "SELECT 'delivery_note', delivery_note_id, doc_number, status, approval_state, created_at FROM delivery_note " +
    " WHERE dossier_id = $1 AND status IN ('DRAFT', 'ISSUED') " +
  "ORDER BY 1 DESC, created_at");

/** Is there any delivery note on the file, whatever became of it? */
const hasDeliveryNote = async (client, dossierId) =>
  (await read(client, dossierId, "SELECT EXISTS (SELECT 1 FROM delivery_note WHERE dossier_id = $1 AND status <> 'CANCELLED') AS found"))[0].found;

/** The file's final invoices, with what is still to be paid on each. The same
 *  balance as the file's own `outstanding` (operations_file.repo.overview). */
const invoices = (client, dossierId) => read(client, dossierId,
  "SELECT i.invoice_id AS id, i.doc_number AS ref, i.status, i.currency, i.total_ttc AS total, " +
    "     i.total_ttc - COALESCE(a.paid, 0) AS balance " +
    "FROM invoice i LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM payment_allocation GROUP BY invoice_id) a ON a.invoice_id = i.invoice_id " +
    "WHERE i.dossier_id = $1 AND i.type = 'FINAL' AND i.status NOT IN ('CANCELLED', 'REVERSED') ORDER BY i.created_at");

/** Money the client paid in advance that no invoice has used. */
const advances = (client, dossierId) => read(client, dossierId,
  "SELECT advance_id AS id, doc_number AS ref, NULL::text AS currency, amount - COALESCE(applied_amount, 0) AS amount " +
    "FROM advance WHERE dossier_id = $1 AND amount - COALESCE(applied_amount, 0) > 0 ORDER BY created_at");

/** Cash asked for on the file: not paid out yet, or paid and not justified. */
const cashRequests = (client, dossierId) => read(client, dossierId,
  "SELECT cash_request_id AS id, doc_number AS ref, status, currency, amount, disbursed_amount " +
    "FROM cash_request WHERE dossier_id = $1 AND status NOT IN ('JUSTIFIED', 'REJECTED') ORDER BY created_at");

/** Suppliers still to be paid. What is withheld for tax is not owed to them. */
const supplierInvoices = (client, dossierId) => read(client, dossierId,
  "SELECT supplier_invoice_id AS id, COALESCE(doc_number, supplier_ref) AS ref, status, currency, " +
    "     amount_ttc - COALESCE(wht_total, 0) - COALESCE(amount_paid, 0) AS amount " +
    "FROM supplier_invoice WHERE dossier_id = $1 AND status NOT IN ('PAID', 'REVERSED') " +
    "  AND amount_ttc - COALESCE(wht_total, 0) - COALESCE(amount_paid, 0) > 0 ORDER BY created_at");

/** Orders given to a supplier that are neither finished nor cancelled. */
const purchaseOrders = (client, dossierId) => read(client, dossierId,
  "SELECT po_id AS id, doc_number AS ref, status, currency, total_ttc AS amount FROM purchase_order " +
    "WHERE dossier_id = $1 AND status IN ('ISSUED_LOCKED', 'APPROVED_LOCKED', 'RECEIVED', 'UNLOCK_REQUESTED', 'PARTIAL') ORDER BY created_at");

/** A file with an approved costing owes a comparison of what it really cost. */
const costsToReconcile = async (client, dossierId) => (await read(client, dossierId,
  "SELECT EXISTS (SELECT 1 FROM costing WHERE dossier_id = $1 AND status = 'APPROVED_LOCKED') " +
    " AND NOT EXISTS (SELECT 1 FROM dossier_reconciliation WHERE dossier_id = $1 AND status = 'SETTLED') AS due"))[0].due;

/** Questions of the client nobody has closed. */
const openQueries = async (client, dossierId) => (await read(client, dossierId,
  "SELECT count(*)::int AS n FROM q_ticket WHERE dossier_id = $1 AND status <> 'RESOLVED'"))[0].n;

module.exports = {
  papers, hasDeliveryNote, invoices, advances, cashRequests, supplierInvoices, purchaseOrders, costsToReconcile, openQueries,
};
