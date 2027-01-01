/**
 * Final-invoice repository (MOD-51). All invoice / invoice_line / advance SQL for
 * this module lives here (CONVENTIONS: the repo is the only place with SQL).
 */
"use strict";
const { clientHeadingJoin, CLIENT_HEADING_COLUMNS } = require("../../master/financial_dictionary/client-heading.sql");
const { insertOne, getById, page, TOTAL_COL, splitTotal, focusFirst, updateOne } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");
const { POSTED_SQL, PAYMENTS_SQL, owedSql, paidSql, creditedSql, invoiceDateSql, netBilledSql } = require("../../../shared/finance/invoice-owed.sql");
const { saleVatJoin, SALE_VAT_COLUMNS } = require("../../../shared/finance/sales-vat");
const { refundAskedSql, leftSql } = require("../../../shared/finance/deposits.sql");
const { netAmountSql } = require("../../../shared/finance/cost-entry-sql");
const { lineAmountSql } = require("../../../shared/finance/line-money.sql");
const { AppError } = require("../../../utils/errors");

const insertInvoice = (client, data) => insertOne(client, "invoice", data);
const getInvoice = (client, id) => getById(client, "invoice", "invoice_id", id);
/** As its form opens it: with its client's name, which no list of clients is sure to hold. */
async function getNamed(client, id) {
  const { rows } = await client.query(
    `SELECT i.*, c.name AS client_name FROM invoice i
       LEFT JOIN client_master c ON c.client_id = i.client_id WHERE i.invoice_id = $1`, [id]);
  return rows[0] || null;
}

async function updateInvoice(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return getInvoice(client, id);
  return updateOne(client, "invoice", "invoice_id", id, fields, "*", null, { touch: "updated_at" });
}

async function deleteLines(client, invoiceId) {
  await client.query("DELETE FROM invoice_line WHERE invoice_id = $1", [invoiceId]);
}
function insertLine(client, data) { return insertOne(client, "invoice_line", data); }
// The container type is joined so the printed invoice can say which box a
// charge was for, and `extra` rides along so a document totals its own TEU
// without a second round-trip. LEFT JOIN: most lines have no equipment, and a
// since-deactivated type must still render on a posted invoice.
const LINE_SELECT =
  "SELECT il.*, dr.code AS container_type_code, dr.name_en AS container_type_en, " +
  "dr.name_fr AS container_type_fr, dr.extra AS container_type_extra, " +
  // The charge's names in both languages: a screen shows the reader's.
  "di.label_en AS item_label_en, di.label_fr AS item_label_fr, " +
  // The VAT its charge is sold at: what a line starts with, and at 0 % there no reason is owed (15855).
  SALE_VAT_COLUMNS + ", " +
  // 14130: the catalogue's family beside the line's own override.
  CLIENT_HEADING_COLUMNS + " " +
  "FROM invoice_line il LEFT JOIN dictionary_ref dr ON dr.ref_id = il.container_type_ref_id " +
  "LEFT JOIN dictionary_item di ON di.dictionary_item_id = il.dictionary_item_id " +
  saleVatJoin("di") + " " + clientHeadingJoin("di") + " ";
async function listLines(client, invoiceId) {
  const { rows } = await client.query(LINE_SELECT + "WHERE il.invoice_id = $1 ORDER BY il.line_no", [invoiceId]);
  return rows;
}

/**
 * Where an invoice can be, as the totals above Billing › Invoices count them and
 * filter by them. Posted, it is paid once nothing is left to pay on it, by the
 * client's money or by a credit note.
 */
const STATES = {
  DRAFT: "i.status = 'DRAFT'",
  WAITING: "i.status IN ('SUBMITTED_FOR_VALIDATION', 'SUBMITTED_FOR_APPROVAL')",
  UNPAID: `i.status IN ${POSTED_SQL} AND ${owedSql("i")} > 0`,
  PAID: `i.status IN ${POSTED_SQL} AND ${owedSql("i")} = 0`,
};
const STATE = "CASE " + Object.entries(STATES).map(([state, sql]) => `WHEN ${sql} THEN '${state}'`).join(" ") + " END";

const ORDER = sortable("invoice", "i", { invoice_date: invoiceDateSql("i"), payment_due_on: "i.payment_due_on" });

/** What the reader narrowed the list to, on an invoice `i`, its client `c` and its file `d`. */
function narrowed(q, params) {
  const wh = [];
  if (q.status) { params.push(q.status); wh.push("i.status = $" + params.length); }
  if (q.posted) wh.push(`i.status IN ${POSTED_SQL}`);
  if (q.client_id) { params.push(q.client_id); wh.push("i.client_id = $" + params.length); }
  const words = String(q.q || "").trim();
  if (words) {
    params.push(words);
    wh.push(`strpos(search_fold(concat_ws(' ', i.doc_number, c.name, d.ref)), search_fold($${params.length})) > 0`);
  }
  return wh;
}

/** One of STATES, pressed above the list. */
function stateSql(state) {
  if (!Object.hasOwn(STATES, state)) throw new AppError("VALIDATION_ERROR", "Unknown state: " + state, 422);
  return `(${STATES[state]})`;
}

const CLIENT_AND_FILE = "LEFT JOIN client_master c ON c.client_id = i.client_id LEFT JOIN dossier d ON d.dossier_id = i.dossier_id ";

/**
 * What the listed invoices come to once their credit notes are taken off: the
 * amount By File, the Control Tower and the reports call billed (30/12/2026).
 *
 * Counted over the papers, not the rows: a credit note is no row of this list.
 * One that credits an invoice follows it through the filter, and one on no
 * invoice is found by its own client, file and number.
 */
async function billedBy(client, q) {
  const params = [];
  const wh = ["p.type IN ('FINAL', 'CREDIT_NOTE')", ...narrowed(q, params), ...(q.state ? [stateSql(q.state)] : [])];
  const { rows } = await client.query(
    `SELECT ${netBilledSql("p", "total_ttc")} AS billed FROM invoice p ` +
      "JOIN invoice i ON i.invoice_id = COALESCE(p.reverses_invoice_id, p.invoice_id) " +
      CLIENT_AND_FILE + "WHERE " + wh.join(" AND "),
    params,
  );
  return Number(rows[0].billed);
}

/**
 * One page of final invoices, plus how many match the filter in total.
 *
 * `q` searches doc_number, CLIENT NAME and DOSSIER REF — the same three fields
 * the Finance hub's search box targets. It used to match doc_number only, so
 * the hub did the other two client-side over whatever `page()` had already
 * truncated to 50 rows: searching a client name returned nothing unless that
 * client happened to appear in the 50 most recent invoices. The joins are
 * LEFT so an invoice with no client or no dossier is still returned.
 *
 * `posted=1` keeps those issued to a client, the only ones a credit note can
 * reverse. Each row says its own date (the day a draft was saved, until it is
 * posted) and, once posted, what it still owes.
 *
 * `state` is one of STATES, and `figures` how many invoices stand at each, the
 * same whichever is asked for.
 *
 * @returns {Promise<{rows: Array<object>, total: number, figures: {all: number, draft: number, waiting: number, unpaid: number, paid: number, billed: number}}>}
 */
async function listInvoices(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [];
  const wh = ["i.type = 'FINAL'", ...narrowed(q, params)];
  const counts = await countByStatus(client, { column: STATE, from: `invoice i ${CLIENT_AND_FILE}`, where: [...wh], params: [...params], statuses: Object.keys(STATES) });
  if (q.state) wh.push(stateSql(q.state));
  const first = focusFirst(q, params, "i.invoice_id");
  params.push(limit, offset);
  const { rows } = await client.query(
    // An invoice gets its totals when it is posted: until then the list shows what its lines add up to, before VAT.
    "SELECT i.*, CASE WHEN i.doc_number IS NULL THEN " +
      "(SELECT sum(il.line_ht) FROM invoice_line il WHERE il.invoice_id = i.invoice_id) END AS lines_ht, " +
      `${invoiceDateSql("i")} AS invoice_date, CASE WHEN i.status IN ${POSTED_SQL} THEN ${owedSql("i")} END AS owed, ` +
      `CASE WHEN i.status IN ${POSTED_SQL} THEN ${creditedSql("i")} END AS credited, ` +
      `c.name AS client_name, d.ref AS dossier_ref, ${ORDER.changed}, ` +
      `${TOTAL_COL} FROM invoice i ${CLIENT_AND_FILE}` +
      "WHERE " + wh.join(" AND ") +
      // By the date the row shows, newest first; the day it was saved only settles a tie.
      ` ORDER BY ${first}${ORDER.by(q, "invoice_date DESC, i.created_at DESC")}, i.invoice_id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { ...splitTotal(rows), figures: { ...counts, billed: await billedBy(client, q) } };
}

/* ── One invoice, for its own page (APP-51) ──────────────────────────────── */

/** What its row does not say: whose company, which file and offer, and where its money stands once it is posted. */
async function pageFacts(client, id) {
  const { rows } = await client.query(
    `SELECT ce.legal_name AS company_name, d.ref AS dossier_ref, qt.doc_number AS quotation_ref, ${invoiceDateSql("i")} AS invoice_date,
            CASE WHEN i.doc_number IS NULL THEN (SELECT sum(il.line_ht) FROM invoice_line il WHERE il.invoice_id = i.invoice_id) END AS lines_ht,
            CASE WHEN i.status IN ${POSTED_SQL} THEN ${owedSql("i")} END AS owed,
            CASE WHEN i.status IN ${POSTED_SQL} THEN ${paidSql("i")} END AS paid,
            CASE WHEN i.status IN ${POSTED_SQL} THEN ${creditedSql("i")} END AS credited
       FROM invoice i
       LEFT JOIN corporate_entity ce ON ce.entity_id = i.entity_id
       LEFT JOIN dossier_visible d ON d.dossier_id = i.dossier_id
       LEFT JOIN quotation qt ON qt.quotation_id = i.quotation_id
      WHERE i.invoice_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** The money that settled it, oldest first, each as its own line. */
async function paymentsOn(client, id) {
  const { rows } = await client.query(PAYMENTS_SQL, [id]);
  return rows;
}

/** The credit notes made against it, one still in draft included: that one takes nothing off yet. */
async function creditNotesOn(client, id) {
  const { rows } = await client.query(
    `SELECT cn.invoice_id, cn.doc_number, cn.status, cn.total_ttc, ${invoiceDateSql("cn")} AS invoice_date,
            CASE WHEN cn.doc_number IS NULL THEN (SELECT sum(il.line_ht) FROM invoice_line il WHERE il.invoice_id = cn.invoice_id) END AS lines_ht
       FROM invoice cn
      WHERE cn.reverses_invoice_id = $1 AND cn.type = 'CREDIT_NOTE' AND cn.status NOT IN ('CANCELLED', 'REVERSED')
      ORDER BY cn.created_at, cn.invoice_id`,
    [id],
  );
  return rows;
}

/**
 * The advances an invoice may deduct, oldest first: money this client paid this
 * company of the group for this very file, less what invoices used, what was
 * given back, and any the bank took back (shared/finance/deposits.sql). Another
 * company's would settle a debt with money it never received; one with no client
 * or no file is nobody's to deduct (E2E-79). Each comes with the entry that
 * recorded it: its account is the one the advance leaves (E2E-77), and its
 * company the one that holds the money.
 *
 * `forUpdate` holds the rows while an invoice is posted, so two invoices posted
 * at the same moment cannot both spend the same advance.
 */
async function openAdvances(client, { clientId, dossierId, entityId, forUpdate = false }) {
  if (!clientId || !dossierId || !entityId) return [];
  const { rows } = await client.query(
    "SELECT a.advance_id, COALESCE((SELECT di.doc_number FROM deposit_invoice di WHERE di.deposit_invoice_id = a.deposit_invoice_id), a.doc_number) AS doc_number, " +
      `a.received_on, a.amount, a.applied_amount, ${refundAskedSql("a")} AS refunded, a.entry_id, a.service_amount, a.service_applied, a.service_refunded, a.vat_amount FROM advance a ` +
      `WHERE ${leftSql("a")} > 0 AND a.client_id = $1 AND a.dossier_id = $2 ` +
      "AND COALESCE((SELECT je.entity_id FROM journal_entry je WHERE je.entry_id = a.entry_id), " +
      "(SELECT d.entity_id FROM dossier_visible d WHERE d.dossier_id = a.dossier_id)) = $3 " +
      "ORDER BY a.received_on ASC, a.created_at ASC, a.doc_number ASC" + (forUpdate ? " FOR UPDATE" : ""),
    [clientId, dossierId, entityId],
  );
  return rows;
}

/** Whether any of these accounts follows its operations file, so an entry on it names one (0640 assert_line_valid). */
async function needsOperationsFile(client, codes) {
  const { rows } = await client.query("SELECT 1 FROM chart_of_accounts WHERE code = ANY($1) AND requires_analytic LIMIT 1", [codes]);
  return rows.length > 0;
}

/**
 * The days this client has to pay: those of the quotation they accepted for the
 * file, else those on their own record. Null when neither says.
 */
async function paymentDays(client, { clientId, dossierId, quotationId = null }) {
  const quotation = await acceptedQuotationFor(client, { dossierId, quotationId });
  if (quotation && quotation.payment_terms_days !== null && quotation.payment_terms_days !== undefined) return Number(quotation.payment_terms_days);
  const { rows } = await client.query("SELECT payment_terms_days FROM client_master WHERE client_id = $1", [clientId || null]);
  const days = rows[0] ? rows[0].payment_terms_days : null;
  return days === null || days === undefined ? null : Number(days);
}
/**
 * What is known of the client's tax number (NIU), as the company that bills them
 * sees it. `waiting` is one typed already, that the approval chain of the
 * clients has not passed yet, so it is not on the client.
 */
async function clientTaxNumber(client, { clientId, entityId }) {
  if (!clientId || !entityId) return null;
  const { rows } = await client.query(
    `SELECT cm.client_id, COALESCE(NULLIF(btrim(cm.legal_name), ''), cm.name) AS client,
            NULLIF(btrim(cm.niu), '') AS niu, cm.no_niu AS declared_none,
            COALESCE(cm.tax_residency_country, cm.country_code)::text AS country,
            ce.country_code::text AS company_country,
            EXISTS (SELECT 1 FROM party_change_request pcr
                     WHERE pcr.party_kind = 'client' AND pcr.party_id = cm.client_id AND pcr.status = 'PENDING'
                       AND pcr.change_type = 'TAX_REGISTRATION' AND upper(pcr.payload->>'kind') = 'NIU') AS waiting
       FROM client_master cm
       JOIN corporate_entity ce ON ce.entity_id = $2
      WHERE cm.client_id = $1`,
    [clientId, entityId],
  );
  return rows[0] || null;
}
/** What an invoice takes of a deposit: off what is left of it, and kept beside the invoice, which lists it (BIL-02). */
async function takeAdvance(client, { invoiceId, advanceId, amount, service = 0, vat = 0 }) {
  await client.query("UPDATE advance SET applied_amount = applied_amount + $2, service_applied = service_applied + $3 WHERE advance_id = $1", [advanceId, amount, service]);
  await client.query("INSERT INTO invoice_advance (invoice_id, advance_id, amount, service_amount, vat_amount) VALUES ($1, $2, $3, $4, $5)", [invoiceId, advanceId, amount, service, vat]);
}
/**
 * What an invoice took off the day it was issued, as its paper lists it: its
 * deposits, each under the number of the deposit invoice it was paid on, and the
 * receipts whose invoice had been credited (`kind` RECEIPT, 16320: said on them
 * alone, since a signature covers the list as it was). None on one posted
 * before they were kept (15977).
 */
async function depositsOn(client, invoiceId) {
  const { rows } = await client.query(
    `SELECT t.kind, t.number, t.received_on, t.amount::float AS amount, t.vat::float AS vat FROM (
       SELECT NULL AS kind, COALESCE(di.doc_number, a.doc_number) AS number, a.received_on, a.created_at, ia.amount, ia.vat_amount AS vat
         FROM invoice_advance ia JOIN advance a ON a.advance_id = ia.advance_id
         LEFT JOIN deposit_invoice di ON di.deposit_invoice_id = a.deposit_invoice_id
        WHERE ia.invoice_id = $1
       UNION ALL
       SELECT 'RECEIPT', r.doc_number, r.received_on, r.created_at, pa.on_issue, 0
         FROM payment_allocation pa JOIN payment_receipt r ON r.receipt_id = pa.receipt_id
        WHERE pa.invoice_id = $1 AND pa.on_issue > 0
     ) t ORDER BY t.received_on, t.created_at, t.number`, [invoiceId]);
  return rows;
}

/**
 * §2.7 — the priced document behind an invoice: the quotation it was made
 * from, else its operations file's accepted one.
 *
 * ACCEPTED **or** CONVERTED: `accept({convert:true})` moves a quotation
 * straight on to CONVERTED (quotation.service.js), so restricting this to
 * ACCEPTED would make the guard blind on exactly the path that is supposed to
 * be the correct one. The last one the client accepted wins — a re-quote
 * supersedes. Not the last one touched: making an invoice from the older of two
 * updates it, and it would have answered for the newer one's invoices.
 */
async function acceptedQuotationFor(client, { dossierId = null, quotationId = null }) {
  if (!dossierId && !quotationId) return null;
  const { rows } = await client.query(
    `SELECT quotation_id, doc_number, status, currency, fx_rate, total_ht, total_ttc, payment_terms_days, family_order, family_units
       FROM quotation
      WHERE (quotation_id = $2 OR dossier_id = $1) AND status IN ('ACCEPTED','CONVERTED')
      ORDER BY (quotation_id = $2) DESC NULLS LAST, answered_at DESC NULLS LAST, updated_at DESC, created_at DESC
      LIMIT 1`,
    [dossierId, quotationId],
  );
  return rows[0] || null;
}

/** Every quotation the client accepted on a file, the last one first, as the reading above orders them. */
async function acceptedQuotations(client, dossierId) {
  const { rows } = await client.query(
    `SELECT quotation_id, doc_number, currency, fx_rate, answered_at FROM quotation
      WHERE dossier_id = $1 AND status IN ('ACCEPTED','CONVERTED')
      ORDER BY answered_at DESC NULLS LAST, updated_at DESC, created_at DESC`,
    [dossierId],
  );
  return rows;
}

/** The operations file a quotation is on, if any. */
async function quotationFile(client, quotationId) {
  const { rows } = await client.query("SELECT dossier_id FROM quotation WHERE quotation_id = $1", [quotationId]);
  return rows[0] ? rows[0].dossier_id : null;
}

async function quotationLinesFor(client, quotationId) {
  const { rows } = await client.query(
    `SELECT dictionary_item_id, label, qty, unit_price, supplier_vat_amount, is_disbursement, line_ht,
            tax_code_id, vat_reason, container_type_ref_id
       FROM quotation_line WHERE quotation_id = $1 ORDER BY line_no`,
    [quotationId],
  );
  return rows;
}

/**
 * What the file paid for each charge the client pays back, in francs, its
 * supplier's VAT included, and what the file's invoices already bill of it, one
 * still in draft included and less what was credited since. `vat` and
 * `billed_vat` are the supplier's VAT in each, as far as a supplier bill says.
 *
 * `itemIds` names the charges asked about; without it, every charge paid for
 * the client that the file has a cost for. `invoiceId` is the invoice being
 * written: what it bills is not "already".
 */
async function realCosts(client, { dossierId, itemIds = null, invoiceId = null }) {
  const billed = (amount) =>
    `COALESCE((SELECT SUM(CASE WHEN i.type = 'CREDIT_NOTE' THEN -${amount} ELSE ${amount} END)
                 FROM invoice_line il JOIN invoice i ON i.invoice_id = il.invoice_id
                WHERE i.dossier_id = $1 AND il.dictionary_item_id = charge.id AND i.invoice_id IS DISTINCT FROM $3
                  AND ((i.type = 'FINAL' AND i.status NOT IN ('CANCELLED', 'REVERSED')) OR (i.type = 'CREDIT_NOTE' AND i.status IN ${POSTED_SQL}))), 0)`;
  const { rows } = await client.query(
    `SELECT charge.id AS dictionary_item_id,
            COALESCE((SELECT ${netAmountSql("ce")} FROM cost_entry ce WHERE ce.dossier_id = $1 AND ce.dictionary_item_id = charge.id), 0) AS recorded,
            COALESCE((SELECT SUM(ROUND(sl.vat_amount * si.fx_rate, (SELECT decimals FROM currency WHERE code = 'XAF')))
                        FROM supplier_invoice_line sl JOIN supplier_invoice si ON si.supplier_invoice_id = sl.supplier_invoice_id
                       WHERE si.dossier_id = $1 AND sl.dictionary_item_id = charge.id AND si.status IN ('POSTED_LOCKED', 'PAID')), 0) AS vat,
            ${billed(lineAmountSql("il"))} AS billed, ${billed("COALESCE(il.supplier_vat_amount, 0)")} AS billed_vat
       FROM (SELECT unnest($2::uuid[]) AS id
             UNION
             SELECT di.dictionary_item_id FROM cost_entry ce JOIN dictionary_item di ON di.dictionary_item_id = ce.dictionary_item_id
              WHERE $2::uuid[] IS NULL AND ce.dossier_id = $1 AND di.is_disbursement) charge`,
    [dossierId, itemIds, invoiceId],
  );
  return rows;
}

/**
 * The other invoices that bill the same offer, with their lines (E2E-117): the
 * file's own and those made from the same quotation, one still in draft
 * included, oldest first; then the credit notes posted against them, each
 * naming in `bills` the invoice it corrects.
 *
 * Left out, because they answer to somebody else:
 *   - one that bills another accepted quotation of the file: the one it was
 *     made from, else the last one accepted before it was written;
 *   - one written after the invoice named here and saved with a reason: whoever
 *     wrote it was shown this one, and said why.
 */
async function otherInvoices(client, { dossierId = null, quotationId = null, invoiceId = null }) {
  if (!dossierId && !quotationId) return [];
  const { rows } = await client.query(
    `SELECT i.invoice_id, b.invoice_id AS bills, i.type = 'CREDIT_NOTE' AS credit, i.doc_number, i.status, ${invoiceDateSql("i")} AS day,
            il.dictionary_item_id, il.container_type_ref_id, il.label, il.qty, il.unit_price, il.supplier_vat_amount, il.is_disbursement, il.line_ht
       FROM invoice i
       JOIN invoice b ON b.invoice_id = COALESCE(i.reverses_invoice_id, i.invoice_id)
       JOIN invoice_line il ON il.invoice_id = i.invoice_id
       LEFT JOIN invoice mine ON mine.invoice_id = $3
      WHERE (b.dossier_id = $1 OR b.quotation_id = $2)
        AND b.invoice_id IS DISTINCT FROM $3
        AND b.status NOT IN ('CANCELLED', 'REVERSED')
        AND (i.type = 'FINAL' OR (i.type = 'CREDIT_NOTE' AND i.status IN ${POSTED_SQL}))
        AND (mine.invoice_id IS NULL OR b.created_at <= mine.created_at OR b.pricing_override_reason IS NULL)
        AND ($2::uuid IS NULL OR $2 = COALESCE(b.quotation_id, (
              SELECT q.quotation_id FROM quotation q
               WHERE q.dossier_id = b.dossier_id AND q.status IN ('ACCEPTED', 'CONVERTED') AND q.answered_at <= b.created_at
               ORDER BY q.answered_at DESC LIMIT 1), $2))
      ORDER BY (i.type = 'CREDIT_NOTE'), i.created_at, i.invoice_id, il.line_no`,
    [dossierId, quotationId, invoiceId],
  );
  const papers = new Map();
  for (const { invoice_id: id, bills, credit, doc_number: number, status, day, ...line } of rows) {
    if (!papers.has(id)) papers.set(id, { invoice_id: id, bills, credit, doc_number: number, status, day, lines: [] });
    papers.get(id).lines.push(line);
  }
  return [...papers.values()];
}

/**
 * Whether the reason an invoice was last saved with came from somebody who does
 * not approve invoices (E2E-117). The trail keeps who wrote it; the invoice
 * keeps the words.
 */
async function explainedByEditor(client, invoiceId) {
  const { rows } = await client.query(
    `SELECT after_json ->> 'approver' = 'false' AS by_editor FROM ledger_seen
      WHERE entity_ref = 'invoice:' || $1 AND action = 'final_invoice.pricing_override'
      ORDER BY ledger_id DESC LIMIT 1`,
    [invoiceId],
  );
  return rows.length > 0 && rows[0].by_editor === true;
}

module.exports = {
  insertInvoice, getInvoice, getNamed, pageFacts, paymentsOn, creditNotesOn, updateInvoice, deleteLines, insertLine, listLines, realCosts, otherInvoices,
  listInvoices, openAdvances, takeAdvance, depositsOn, needsOperationsFile, paymentDays,
  acceptedQuotationFor, acceptedQuotations, quotationFile, quotationLinesFor, clientTaxNumber, explainedByEditor,
};
