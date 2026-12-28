"use strict";

/**
 * What a file needs before it is invoiced (owner, 28/12/2026): its
 * reconciliation settled, and what the client pays back proved or explained.
 *
 *   settled(c, dossierId)      the sheet, settled, with nothing on it
 *   explained(c, invoiceId)    a written reason for every charge paid back, so a
 *                              suite about something else can submit its invoice
 */
async function settled(c, dossierId) {
  await c.query(
    `INSERT INTO dossier_reconciliation (dossier_id, status, settled_at) VALUES ($1, 'SETTLED', now())
     ON CONFLICT (dossier_id) DO UPDATE SET status = 'SETTLED', settled_at = now()`,
    [dossierId],
  );
  return dossierId;
}

async function explained(c, invoiceId) {
  await c.query(
    `INSERT INTO invoice_bill_reason (invoice_id, dictionary_item_id, reason)
     SELECT DISTINCT il.invoice_id, il.dictionary_item_id, 'Paid at the counter, which gives no receipt.'
       FROM invoice_line il JOIN dictionary_item d ON d.dictionary_item_id = il.dictionary_item_id
      WHERE il.invoice_id = $1 AND (il.is_disbursement OR d.is_disbursement)
     ON CONFLICT DO NOTHING`,
    [invoiceId],
  );
  return invoiceId;
}

module.exports = { settled, explained };
