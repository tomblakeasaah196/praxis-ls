/**
 * SQL of the supporting bills of an invoice (16041).
 *
 * Every read that offers a document goes through the invoice's OWN file and its
 * OWN client: that is what keeps another client's document out, whatever a
 * request names.
 */
"use strict";

const { insertOne, updateOne } = require("../../../shared/db/query-helpers");
const { clientHeadingJoin, CLIENT_HEADING_COLUMNS } = require("../../master/financial_dictionary/client-heading.sql");

/** What every list of documents says of one. */
const DOC = `v.doc_id, v.doc_type, v.original_name, v.storage_path, v.content_hash, v.status, v.trashed_at, v.client_id AS doc_client_id,
             v.dossier_id AS doc_dossier_id, v.entity_ref AS doc_entity_ref`;
const ITEM = "di.label_en AS item_label_en, di.label_fr AS item_label_fr";

async function invoice(client, invoiceId, { lock = false } = {}) {
  const { rows } = await client.query(
    `SELECT i.invoice_id, i.doc_number, i.entity_id, i.client_id, i.dossier_id, i.status, i.type, i.currency, i.total_ttc, i.issued_on, i.payment_due_on,
            i.family_order,
            d.ref AS dossier_ref, COALESCE(cm.name, cm.legal_name) AS client_name
       FROM invoice i
       LEFT JOIN dossier_visible d ON d.dossier_id = i.dossier_id
       LEFT JOIN client_master cm ON cm.client_id = i.client_id
      WHERE i.invoice_id = $1 AND i.type = 'FINAL' ${lock ? "FOR UPDATE OF i" : ""}`,
    [invoiceId],
  );
  return rows[0] || null;
}

async function lines(client, invoiceId) {
  const { rows } = await client.query(
    `SELECT il.line_no, il.dictionary_item_id, il.label, il.is_disbursement, il.line_ht, il.client_heading, ${ITEM}, ${CLIENT_HEADING_COLUMNS}
       FROM invoice_line il LEFT JOIN dictionary_item di ON di.dictionary_item_id = il.dictionary_item_id
       ${clientHeadingJoin("di")}
      WHERE il.invoice_id = $1 ORDER BY il.line_no`,
    [invoiceId],
  );
  return rows;
}

/** The names a client's paper groups charges under. */
async function headings(client) {
  const { rows } = await client.query("SELECT code, name_fr AS fr, name_en AS en, sort_order AS sort FROM dictionary_ref WHERE kind = 'CLIENT_HEADING'");
  return rows;
}

/** The documents of the file's reconciliation, a document once per line it is on, in the order of the budget. */
async function sheetDocuments(client, dossierId) {
  const { rows } = await client.query(
    `SELECT ${DOC}, rd.note, rd.amount, rd.uploaded_at, u.full_name AS uploaded_by_name,
            rl.costing_line_id, rl.actual_ttc, cl.line_no, cl.label, cl.dictionary_item_id, ${ITEM},
            r.exchange_rate_to_xaf
       FROM dossier_reconciliation r
       JOIN dossier_reconciliation_line rl ON rl.reconciliation_id = r.reconciliation_id
       JOIN dossier_reconciliation_document rd ON rd.line_id = rl.line_id
       JOIN document_vault v ON v.doc_id = rd.doc_id
       LEFT JOIN costing_line cl ON cl.costing_line_id = rl.costing_line_id
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = cl.dictionary_item_id
       LEFT JOIN person_seen u ON u.user_id = rd.uploaded_by
      WHERE r.dossier_id = $1
      ORDER BY cl.line_no NULLS LAST, rd.uploaded_at, rd.recon_document_id`,
    [dossierId],
  );
  return rows;
}

/** The paper kept on a cost of the file itself, when no line of the sheet has one. */
async function costDocuments(client, dossierId) {
  const { rows } = await client.query(
    `SELECT ${DOC}, ce.dictionary_item_id, di.label_en AS label, ${ITEM}, SUM(ce.amount) AS amount, MIN(ce.created_at) AS uploaded_at
       FROM cost_entry ce
       JOIN document_vault v ON v.doc_id = ce.proof_vault_id
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = ce.dictionary_item_id
      WHERE ce.dossier_id = $1
      GROUP BY v.doc_id, ce.dictionary_item_id, di.label_en, di.label_fr
      ORDER BY MIN(ce.created_at), v.doc_id`,
    [dossierId],
  );
  return rows;
}

/** What was decided on this invoice, in the order it was added. */
async function stored(client, invoiceId) {
  const { rows } = await client.query(
    `SELECT ${DOC}, b.dictionary_item_id, b.amount, b.note, b.included, b.source, b.added_at AS uploaded_at, u.full_name AS uploaded_by_name,
            di.label_en AS label, ${ITEM}
       FROM invoice_bill b
       JOIN document_vault v ON v.doc_id = b.doc_id
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = b.dictionary_item_id
       LEFT JOIN person_seen u ON u.user_id = b.added_by
      WHERE b.invoice_id = $1 ORDER BY b.added_at, b.invoice_bill_id`,
    [invoiceId],
  );
  return rows;
}

async function reasons(client, invoiceId) {
  const { rows } = await client.query(
    `SELECT r.dictionary_item_id, r.reason, r.given_at, u.full_name AS given_by_name
       FROM invoice_bill_reason r LEFT JOIN person_seen u ON u.user_id = r.given_by WHERE r.invoice_id = $1`,
    [invoiceId],
  );
  return rows;
}

/** What the file's other live invoices claim of the same documents, for the same charges. */
async function usedElsewhere(client, { invoiceId, dossierId }) {
  const { rows } = await client.query(
    `SELECT b.dictionary_item_id, b.doc_id, SUM(b.amount) AS amount
       FROM invoice_bill b JOIN invoice i ON i.invoice_id = b.invoice_id
      WHERE i.dossier_id = $2 AND i.invoice_id <> $1 AND b.included AND i.type = 'FINAL' AND i.status NOT IN ('CANCELLED', 'REVERSED')
      GROUP BY b.dictionary_item_id, b.doc_id`,
    [invoiceId, dossierId],
  );
  return rows;
}

/**
 * Whether a document may stand on this invoice, by whose it is: of the file, or
 * brought in for this very invoice, and of no other client.
 */
const THEIRS = `((v.dossier_id IS NOT NULL AND v.dossier_id = $2) OR v.entity_ref = 'invoice_package:' || $1::text
                 OR EXISTS (SELECT 1 FROM dossier_reconciliation r
                              JOIN dossier_reconciliation_line rl ON rl.reconciliation_id = r.reconciliation_id
                              JOIN dossier_reconciliation_document rd ON rd.line_id = rl.line_id
                             WHERE r.dossier_id = $2 AND rd.doc_id = v.doc_id)
                 OR EXISTS (SELECT 1 FROM cost_entry ce WHERE ce.dossier_id = $2 AND ce.proof_vault_id = v.doc_id))
                AND (v.dossier_id IS NULL OR v.dossier_id IS NOT DISTINCT FROM $2)
                AND (v.client_id IS NULL OR v.client_id IS NOT DISTINCT FROM $3)`;

/** The documents of the file somebody may choose from, newest first. */
async function documentsOfFile(client, { invoiceId, dossierId, clientId }) {
  const { rows } = await client.query(
    `SELECT ${DOC}, v.created_at AS uploaded_at, COALESCE(NULLIF(v.title, ''), v.original_name) AS name, u.full_name AS uploaded_by_name,
            kind.name_en AS kind_en, kind.name_fr AS kind_fr
       FROM document_vault v
       LEFT JOIN person_seen u ON u.user_id = v.uploaded_by
       LEFT JOIN dictionary_ref kind ON kind.ref_id = v.doc_type_ref_id
      WHERE ${THEIRS} AND v.status <> 'ARCHIVED' AND v.trashed_at IS NULL AND v.replaced_at IS NULL
      ORDER BY v.created_at DESC, v.doc_id LIMIT 200`,
    [invoiceId, dossierId, clientId],
  );
  return rows;
}

async function documentFor(client, { invoiceId, dossierId, clientId, docId }) {
  const { rows } = await client.query(
    `SELECT ${DOC} FROM document_vault v WHERE ${THEIRS} AND v.doc_id = $4`,
    [invoiceId, dossierId, clientId, docId],
  );
  return rows[0] || null;
}

async function putBill(client, { invoiceId, itemId, docId, amount, note, included, source, by }) {
  const { rows } = await client.query(
    `INSERT INTO invoice_bill (invoice_id, dictionary_item_id, doc_id, amount, note, included, source, added_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (invoice_id, dictionary_item_id, doc_id) DO UPDATE
        SET amount = EXCLUDED.amount, note = EXCLUDED.note, included = EXCLUDED.included, updated_by = EXCLUDED.added_by, updated_at = now()
     RETURNING *`,
    [invoiceId, itemId, docId, amount, note, included, source, by],
  );
  return rows[0];
}

async function dropBill(client, { invoiceId, itemId, docId }) {
  const { rowCount } = await client.query(
    "DELETE FROM invoice_bill WHERE invoice_id = $1 AND dictionary_item_id = $2 AND doc_id = $3", [invoiceId, itemId, docId]);
  return rowCount > 0;
}

async function putReason(client, { invoiceId, itemId, reason, by }) {
  if (!reason) {
    await client.query("DELETE FROM invoice_bill_reason WHERE invoice_id = $1 AND dictionary_item_id = $2", [invoiceId, itemId]);
    return;
  }
  await client.query(
    `INSERT INTO invoice_bill_reason (invoice_id, dictionary_item_id, reason, given_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (invoice_id, dictionary_item_id) DO UPDATE SET reason = EXCLUDED.reason, given_by = EXCLUDED.given_by, given_at = now()`,
    [invoiceId, itemId, reason, by],
  );
}

async function standing(client, invoiceId, { lock = false } = {}) {
  const { rows } = await client.query(`SELECT * FROM invoice_package WHERE invoice_id = $1 ${lock ? "FOR UPDATE" : ""}`, [invoiceId]);
  return rows[0] || null;
}

async function setStanding(client, invoiceId, fields) {
  await client.query("INSERT INTO invoice_package (invoice_id) VALUES ($1) ON CONFLICT (invoice_id) DO NOTHING", [invoiceId]);
  return updateOne(client, "invoice_package", "invoice_id", invoiceId, fields, "*", null, { touch: "updated_at" });
}

/** Why the chain refused, from the task that did. */
async function refusalNote(client, entityRef) {
  const { rows } = await client.query(
    "SELECT note FROM approval_task WHERE entity_ref = $1 AND status = 'REJECTED' ORDER BY acted_at DESC NULLS LAST, created_at DESC LIMIT 1", [entityRef]);
  return rows[0] && rows[0].note ? String(rows[0].note).slice(0, 2000) : null;
}

const recordSend = (client, row) => insertOne(client, "invoice_package_send", { ...row, documents: JSON.stringify(row.documents) });

async function sends(client, invoiceId) {
  const { rows } = await client.query(
    `SELECT s.*, u.full_name AS sent_by_name FROM invoice_package_send s LEFT JOIN person_seen u ON u.user_id = s.sent_by
      WHERE s.invoice_id = $1 ORDER BY s.sent_at DESC, s.invoice_package_send_id LIMIT 100`,
    [invoiceId],
  );
  return rows;
}

async function send(client, { invoiceId, sendId }) {
  const { rows } = await client.query("SELECT * FROM invoice_package_send WHERE invoice_id = $1 AND invoice_package_send_id = $2", [invoiceId, sendId]);
  return rows[0] || null;
}

/** Whether this company has its client portal, and a large file can leave as a private link. */
async function switches(client) {
  const { rows } = await client.query("SELECT feature_key FROM feature_state WHERE state = 'on' AND feature_key IN ('portal.client', 'mail.secure_links')");
  const on = new Set(rows.map((r) => r.feature_key));
  return { portal: on.has("portal.client"), links: on.has("mail.secure_links") };
}

module.exports = {
  invoice, lines, headings, sheetDocuments, costDocuments, stored, reasons, usedElsewhere, documentsOfFile, documentFor,
  putBill, dropBill, putReason, standing, setStanding, refusalNote, recordSend, sends, send, switches,
};
