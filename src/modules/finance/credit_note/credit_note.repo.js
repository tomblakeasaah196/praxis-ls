/**
 * Credit-note repository (MOD-51). Credit notes are invoice rows with
 * type='CREDIT_NOTE'; all SQL for this module lives here.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");
const { POSTED_SQL, invoiceDateSql, creditedSql, settledSql } = require("../../../shared/finance/invoice-owed.sql");
const { requestAskedSql } = require("../../../shared/finance/entry-stands.sql");
const { restSql } = require("../../../shared/finance/receipts.sql");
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

/**
 * A credit note with what a person calls its client, its company, its file and
 * the invoice it credits: the row holds their ids. `more` is what a list counts
 * beside them.
 */
const NAMED_FROM =
  "invoice i LEFT JOIN client_master c ON c.client_id = i.client_id " +
  "LEFT JOIN corporate_entity ce ON ce.entity_id = i.entity_id " +
  "LEFT JOIN dossier_visible d ON d.dossier_id = i.dossier_id " +
  "LEFT JOIN invoice orig ON orig.invoice_id = i.reverses_invoice_id";
const named = (more = "") =>
  "SELECT i.*, CASE WHEN i.doc_number IS NULL THEN (SELECT sum(il.line_ht) FROM invoice_line il WHERE il.invoice_id = i.invoice_id) END AS lines_ht, " +
  `${invoiceDateSql("i")} AS invoice_date, c.name AS client_name, ce.legal_name AS company_name, d.ref AS dossier_ref, orig.doc_number AS original_number, ` +
  `orig.total_ttc AS original_total, ${creditedSql("orig")} AS original_credited${more} ` +
  `FROM ${NAMED_FROM} WHERE i.type = 'CREDIT_NOTE'`;

/**
 * What each of these posted notes can still give back in cash:
 *   { asked, left, to_deposits }, by note.
 *
 * A credit note is not money. It lowers what the client owes, and only what they
 * paid beyond their invoices can leave: what its own invoice was paid beyond
 * what it now asks, then what is left on their receipts, less what the other
 * refunds of the same client already ask for (one whose payment came back asks
 * for nothing, INV-55). What the note gave back to a
 * deposit is refunded from that deposit (`to_deposits`, DEPOSIT_REFUND), so the
 * same money never leaves twice. A note on no invoice is money we owe as it is.
 */
async function refundableOn(client, noteIds) {
  const { rows } = await client.query(
    `WITH note AS (
       SELECT cn.invoice_id, cn.client_id, cn.entity_id, cn.reverses_invoice_id, cn.total_ttc AS noted,
              COALESCE((SELECT -SUM(m.amount) FROM invoice_advance_move m WHERE m.credit_note_id = cn.invoice_id), 0) AS to_deposits
         FROM invoice cn WHERE cn.invoice_id = ANY($1::uuid[]) AND cn.type = 'CREDIT_NOTE' AND cn.status IN ${POSTED_SQL}
     ), asked AS (
       SELECT cn.invoice_id, cn.client_id, cn.entity_id, cn.reverses_invoice_id,
              SUM(${requestAskedSql("cr")}) AS amount
         FROM cash_request cr JOIN invoice cn ON cn.invoice_id = cr.source_id
        WHERE cr.source_kind = 'CLIENT_REFUND' AND cr.status <> 'REJECTED' AND cn.client_id IN (SELECT client_id FROM note)
        GROUP BY 1
     ), credited AS (
       SELECT i.invoice_id, i.client_id, i.entity_id, GREATEST(${settledSql("i")} - i.total_ttc, 0) AS beyond,
              COALESCE((SELECT SUM(asked.amount) FROM asked WHERE asked.reverses_invoice_id = i.invoice_id), 0) AS asked
         FROM invoice i WHERE i.invoice_id IN (SELECT reverses_invoice_id FROM note UNION SELECT reverses_invoice_id FROM asked)
     ), receipts AS (
       SELECT r.client_id, je.entity_id, SUM(${restSql("r")}) AS amount
         FROM payment_receipt r JOIN journal_entry je ON je.entry_id = r.entry_id
        WHERE r.client_id IN (SELECT client_id FROM note)
        GROUP BY 1, 2
     )
     SELECT n.invoice_id, n.to_deposits::float AS to_deposits, COALESCE(mine.amount, 0)::float AS asked,
            GREATEST(LEAST(n.noted - n.to_deposits - COALESCE(mine.amount, 0), CASE WHEN n.reverses_invoice_id IS NULL THEN n.noted ELSE
              GREATEST(c.beyond - c.asked, 0) + GREATEST(
                COALESCE((SELECT r.amount FROM receipts r WHERE r.client_id = n.client_id AND r.entity_id = n.entity_id), 0)
                - (SELECT SUM(GREATEST(o.asked - o.beyond, 0)) FROM credited o WHERE o.client_id = n.client_id AND o.entity_id = n.entity_id), 0)
            END), 0)::float AS left
       FROM note n LEFT JOIN asked mine ON mine.invoice_id = n.invoice_id LEFT JOIN credited c ON c.invoice_id = n.reverses_invoice_id`,
    [noteIds],
  );
  return new Map(rows.map(({ invoice_id: id, ...of }) => [id, of]));
}

/** Each note with what it can still give back; nothing on a draft. */
async function withRefundable(client, rows) {
  const of = rows.length ? await refundableOn(client, rows.map((r) => r.invoice_id)) : new Map();
  return rows.map((r) => ({ ...r, refundable: (of.get(r.invoice_id) || { left: 0 }).left }));
}

/** Where one can be, as the totals above Billing › Credit Notes count them and filter by them. */
const STATUSES = ["DRAFT", "SUBMITTED_FOR_APPROVAL", "POSTED_LOCKED"];

const ORDER = sortable("invoice", "i", { invoice_date: invoiceDateSql("i") });

async function listCreditNotes(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [];
  const wh = [];
  if (q.client_id) { params.push(q.client_id); wh.push("i.client_id = $" + params.length); }
  if (q.reverses_invoice_id) { params.push(q.reverses_invoice_id); wh.push("i.reverses_invoice_id = $" + params.length); }
  // By its number, its client, its file or the invoice it credits.
  const words = String(q.q || "").trim();
  if (words) {
    params.push(words);
    wh.push(`strpos(search_fold(concat_ws(' ', i.doc_number, c.name, d.ref, orig.doc_number)), search_fold($${params.length})) > 0`);
  }
  // Before the status narrows it: each total stays true while another one is pressed.
  const counts = await countByStatus(client, { column: "i.status", from: NAMED_FROM, where: ["i.type = 'CREDIT_NOTE'", ...wh], params: [...params], statuses: STATUSES });
  if (q.status) { params.push(q.status); wh.push("i.status = $" + params.length); }
  const first = focusFirst(q, params, "i.invoice_id");
  params.push(limit, offset);
  const { rows } = await client.query(
    named(`, ${ORDER.changed}, ${TOTAL_COL}`) + wh.map((w) => " AND " + w).join("") +
      // By the date the row shows, newest first; the day it was saved only settles a tie.
      ` ORDER BY ${first}${ORDER.by(q, "invoice_date DESC, i.created_at DESC")}, i.invoice_id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  const notes = listed(rows, { limit, offset });
  return sameList(notes, await withRefundable(client, notes), counts);
}

/** One credit note, named the same way. */
async function getCreditNote(client, id) {
  const { rows } = await client.query(named() + " AND i.invoice_id = $1", [id]);
  return (await withRefundable(client, rows))[0] || null;
}

module.exports = { insertInvoice, getInvoice, updateInvoice, deleteLines, insertLine, updateLine, listLines, creditedOf, refundableOn, listCreditNotes, getCreditNote };
