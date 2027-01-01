/** Supplier-invoice repository (MOD-61). All SI / SI-line SQL lives here. */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, figureCols, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { supplierOwedSql, billFrancsSql } = require("../../../shared/finance/invoice-owed.sql");
const { purchaseRuleJoin } = require("../../../shared/finance/purchase-rule.sql");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");
const { AppError } = require("../../../utils/errors");
const costings = require("../../costing/costing/costing.repo");

const insertSI = (client, data) => insertOne(client, "supplier_invoice", data);
const getSI = (client, id) => getById(client, "supplier_invoice", "supplier_invoice_id", id);
/** As its page and its form open it: with the names of its supplier, its company and its file. */
async function getNamed(client, id) {
  const { rows } = await client.query(
    `SELECT si.*, s.name AS supplier_name, ce.legal_name AS company_name, f.ref AS dossier_ref FROM supplier_invoice si
       LEFT JOIN supplier_master s ON s.supplier_id = si.supplier_id
       LEFT JOIN corporate_entity ce ON ce.entity_id = si.entity_id
       LEFT JOIN dossier_visible f ON f.dossier_id = si.dossier_id
      WHERE si.supplier_invoice_id = $1`, [id]);
  return rows[0] || null;
}
const insertLine = (client, data) => insertOne(client, "supplier_invoice_line", data);
/** A supplier by id, as a sentence names them. */
async function supplierNamed(client, supplierId) {
  const { rows } = await client.query("SELECT supplier_id, name FROM supplier_master WHERE supplier_id = $1", [supplierId]);
  return rows[0] || null;
}

async function deleteLines(client, id) { await client.query("DELETE FROM supplier_invoice_line WHERE supplier_invoice_id = $1", [id]); }
// The container type is joined so a carrier's invoice can be read line-by-line
// against the rate card it was priced from — the whole point of recording it.
// LEFT JOIN: most lines carry no equipment, and a type retired since the
// invoice was posted must still render its name. The account comes with its
// name and whether it is followed file by file, for the form that corrects a draft.
// `costing_line_id` a second time, so that it is the one read: a budget line its
// costing has since dropped reads as none (16651 gives it no foreign key).
const LINE_SELECT =
  "SELECT sl.*, (SELECT cl.costing_line_id FROM costing_line cl WHERE cl.costing_line_id = sl.costing_line_id) AS costing_line_id, dr.code AS container_type_code, dr.name_en AS container_type_en, " +
  "dr.name_fr AS container_type_fr, dr.extra AS container_type_extra, " +
  "coa.label_en AS account_label_en, coa.label_fr AS account_label_fr, coa.requires_analytic " +
  "FROM supplier_invoice_line sl LEFT JOIN dictionary_ref dr ON dr.ref_id = sl.container_type_ref_id " +
  "LEFT JOIN chart_of_accounts coa ON coa.code = sl.expense_account ";
async function listLines(client, id) {
  const { rows } = await client.query(LINE_SELECT + "WHERE sl.supplier_invoice_id = $1 ORDER BY sl.line_no, sl.supplier_invoice_line_id", [id]);
  return rows;
}
async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return getSI(client, id);
  return updateOne(client, "supplier_invoice", "supplier_invoice_id", id, fields, "*", null, { touch: "updated_at" });
}
/** The PO facts the match needs: its totals before VAT and with it, its currency and its originating PR. */
async function poFacts(client, poId) {
  const { rows } = await client.query(
    "SELECT total_ht, total_ttc, currency, pr_id FROM purchase_order WHERE po_id = $1",
    [poId],
  );
  return rows[0] || null;
}

/* ── The order a bill is entered on (BIL-06) ─────────────────────────────── */
/**
 * An order as the bill's form reads it, with the tax it withholds (% of what is
 * billed before VAT) and what its other bills come to before VAT: a posted one by its total, one that waits by its lines. $1 is the
 * bill being corrected, which is not another one.
 */
const ORDER_SELECT = `
  SELECT po.po_id, po.doc_number AS ref, po.status, po.entity_id, po.supplier_id, COALESCE(po.supplier_name, s.name) AS supplier_name,
         po.dossier_id, f.ref AS file_ref, po.currency, po.total_ht, po.total_vat, po.total_ttc, po.due_on,
         po.air_rate AS withheld_rate,
         po.created_at::date::text AS ordered_on,
         COALESCE((
           SELECT SUM(CASE WHEN bi.status IN ('DRAFT','MATCHED') THEN COALESCE((
                    SELECT SUM(ROUND(bl.qty * bl.unit_price, bc.decimals))
                      FROM supplier_invoice_line bl JOIN currency bc ON bc.code = bi.currency
                     WHERE bl.supplier_invoice_id = bi.supplier_invoice_id), 0) ELSE bi.amount_ht END)
             FROM supplier_invoice bi
            WHERE bi.po_id = po.po_id AND bi.status <> 'REVERSED' AND bi.supplier_invoice_id IS DISTINCT FROM $1::uuid), 0) AS billed_ht
    FROM purchase_order po
    LEFT JOIN supplier_master s ON s.supplier_id = po.supplier_id
    LEFT JOIN dossier_visible f ON f.dossier_id = po.dossier_id`;

async function orderFacts(client, poId, exceptBill = null) {
  const { rows } = await client.query(`${ORDER_SELECT} WHERE po.po_id = $2`, [exceptBill, poId]);
  return rows[0] || null;
}

/** The orders in one of `statuses`, those with something left to bill first. `q` reads the number, the supplier and the file. */
async function ordersToBill(client, { statuses, q = null, limit = 20, offset = 0 }) {
  const at = page({ limit: limit || 20, offset });
  const { rows } = await client.query(
    `SELECT * FROM (${ORDER_SELECT}
       WHERE po.status = ANY($2)
         AND ($3::text IS NULL OR strpos(search_fold(concat_ws(' ', po.doc_number, po.supplier_name, s.name, f.ref)), search_fold($3)) > 0)) o
      ORDER BY (o.billed_ht > 0 AND o.billed_ht >= COALESCE(o.total_ht, o.total_ttc, 0)), o.ordered_on DESC, o.ref DESC, o.po_id
      LIMIT $4 OFFSET $5`,
    [null, statuses, String(q || "").trim() || null, at.limit, at.offset],
  );
  return rows;
}

/** The lines of an order, as they were written. */
async function orderItems(client, poId) {
  const { rows } = await client.query(
    "SELECT dictionary_item_id, label, qty, unit_price, tax_code_id FROM purchase_order_item WHERE po_id = $1 ORDER BY line_no NULLS FIRST, po_item_id",
    [poId],
  );
  return rows;
}
async function grnCountForPO(client, poId) {
  const { rows } = await client.query("SELECT COUNT(*)::int AS n FROM goods_received_note WHERE po_id = $1", [poId]);
  return rows[0].n;
}
/** What was ordered and at what price, per dictionary item (for the quantity and price legs of the match). */
async function poLineQty(client, poId) {
  const { rows } = await client.query(
    "SELECT dictionary_item_id, label, qty, unit_price FROM purchase_order_item WHERE po_id = $1",
    [poId],
  );
  return rows;
}
/** The lines of an order's other bills, matched or in the books, each with its share of their VAT (INV-34). */
async function billedLines(client, { poId, exceptBill }) {
  const { rows } = await client.query(
    `SELECT si.supplier_invoice_id, si.vat_total, l.dictionary_item_id, l.label, l.qty, l.unit_price, l.vat_amount
       FROM supplier_invoice si JOIN supplier_invoice_line l ON l.supplier_invoice_id = si.supplier_invoice_id
      WHERE si.po_id = $1 AND si.supplier_invoice_id <> $2 AND si.status IN ('MATCHED','POSTED_LOCKED','PAID')
      ORDER BY si.supplier_invoice_id, l.line_no`,
    [poId, exceptBill],
  );
  return rows;
}
/** A supplier's number without its spaces and capitals: the same paper typed twice is seldom typed the same way. */
const plain = (ref) => `lower(regexp_replace(${ref}, '\\s', '', 'g'))`;
/** And without its dashes, slashes and dots: only its letters and figures. */
const bare = (ref) => `lower(regexp_replace(${ref}, '[^[:alnum:]]', '', 'g'))`;
const SAME_NUMBER = `${plain("supplier_ref")} = ${plain("$2")}`;
/** One dated by nobody is of any year. */
const SAME_YEAR = "(invoice_date IS NULL OR $3::date IS NULL OR date_part('year', invoice_date) = date_part('year', $3::date))";

/** Another bill of this supplier whose number answers `where`, one in the books first. `inBooks`: only those. */
async function billNumbered(client, { supplier_id: supplierId, supplier_ref: supplierRef, invoice_date: date, supplier_invoice_id: id = null }, where, inBooks = false) {
  const { rows } = await client.query(
    `SELECT supplier_invoice_id, doc_number, supplier_ref, status, invoice_date::text AS invoice_date, NOT ${SAME_YEAR} AS other_year
       FROM supplier_invoice
      WHERE supplier_id = $1 AND status <> 'REVERSED' AND supplier_invoice_id IS DISTINCT FROM $4::uuid
        AND (NOT $5::boolean OR status IN ('POSTED_LOCKED','PAID'))
        AND (${where})
      ORDER BY (status IN ('POSTED_LOCKED','PAID')) DESC, created_at LIMIT 1`,
    [supplierId, supplierRef, date || null, id, inBooks],
  );
  return rows[0] || null;
}
/** The bill that already has this number from this supplier in that year: refused (INV-34). */
const sameNumber = (client, bill, { inBooks = false } = {}) => billNumbered(client, bill, `${SAME_NUMBER} AND ${SAME_YEAR}`, inBooks);
/**
 * The bill this one looks like, for a person to say whether it is another one
 * (INV-57): the same number but for its dashes, slashes or dots in that year, or
 * either of the two in the year before or after. A supplier who starts again at 1
 * each January has honest ones; a date typed a year off has not.
 */
const numberAlike = (client, bill) => billNumbered(client, bill,
  `(${SAME_NUMBER} OR (${bare("$2")} <> '' AND ${bare("supplier_ref")} = ${bare("$2")}))
   AND NOT (${SAME_NUMBER} AND ${SAME_YEAR})
   AND (${SAME_YEAR} OR abs(date_part('year', invoice_date) - date_part('year', $3::date)) = 1)`);
/**
 * The same number, on a supplier's invoice already attached to a budget line as
 * the proof of what was paid for it (INV-61). `exceptFile`: one invoice may be
 * the proof of several lines of its own file.
 */
async function proofNumbered(client, { supplier_id: supplierId, supplier_ref: supplierRef, invoice_date: date }, { exceptFile = null } = {}) {
  const { rows } = await client.query(
    `SELECT p.supplier_ref, p.file_ref, p.line_label FROM (
       SELECT di.supplier_id, di.supplier_ref, di.invoice_date, d.uploaded_at, f.dossier_id, f.ref AS file_ref, cl.label AS line_label
         FROM dossier_reconciliation_document_invoice di
         JOIN dossier_reconciliation_document d ON d.recon_document_id = di.recon_document_id
         JOIN dossier_reconciliation_line rl ON rl.line_id = d.line_id
         JOIN dossier_reconciliation r ON r.reconciliation_id = rl.reconciliation_id
         JOIN dossier_visible f ON f.dossier_id = r.dossier_id
         LEFT JOIN costing_line cl ON cl.costing_line_id = rl.costing_line_id) p
      WHERE p.supplier_id = $1 AND ${SAME_NUMBER} AND ${SAME_YEAR} AND p.dossier_id IS DISTINCT FROM $4::uuid
      ORDER BY p.uploaded_at LIMIT 1`,
    [supplierId, supplierRef, date || null, exceptFile],
  );
  return rows[0] || null;
}

/**
 * The budget lines of a file, for a supplier's invoice to say which one it is for
 * (INV-61): what the approved costing allows on each with VAT, what payment
 * requests ask or paid of it, what other supplier's invoices took, and the
 * request that covers it. In the currency of the costing, with its rate. Empty
 * when the file has no approved costing.
 */
async function budgetLines(client, dossierId, { exceptBill = null } = {}) {
  const { rows } = await client.query(
    `SELECT cl.costing_line_id, cl.line_no, cl.label, cl.dictionary_item_id, cl.is_disbursement,
            di.label_en AS item_label_en, di.label_fr AS item_label_fr,
            dr.code AS container_type_code, dr.name_en AS container_type_en, dr.name_fr AS container_type_fr,
            c.currency, c.exchange_rate_to_xaf,
            ${costings.LINE_AMOUNTS.ttc} AS budget_ttc, claims.committed + claims.pending AS asked,
            COALESCE(ROUND(billed.francs / NULLIF(c.exchange_rate_to_xaf, 0), cur.decimals), 0) AS billed,
            asker.cash_request_id, asker.doc_number AS cash_request_ref, COALESCE(asker.paid, false) AS cash_given
       FROM costing_line cl
       JOIN costing c ON c.costing_id = cl.costing_id
       ${costings.currencyJoin("c")}
       LEFT JOIN tax_code tc ON tc.tax_code_id = cl.tax_code_id
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = cl.dictionary_item_id
       LEFT JOIN dictionary_ref dr ON dr.ref_id = cl.container_type_ref_id
       ${costings.claimsLateral({ committing: "$2", pending: "$3" })}
       LEFT JOIN LATERAL (
         SELECT SUM((l.qty * l.unit_price + COALESCE(l.vat_amount, 0)) * COALESCE(si.fx_rate, 1)) AS francs
           FROM supplier_invoice_line l JOIN supplier_invoice si ON si.supplier_invoice_id = l.supplier_invoice_id
          WHERE l.costing_line_id = cl.costing_line_id AND si.status <> 'REVERSED' AND si.supplier_invoice_id IS DISTINCT FROM $4::uuid
       ) billed ON TRUE
       LEFT JOIN LATERAL (
         SELECT cr.cash_request_id, cr.doc_number, cr.disbursed_amount > 0 AS paid
           FROM cash_request_line crl JOIN cash_request cr ON cr.cash_request_id = crl.cash_request_id
          WHERE crl.costing_line_id = cl.costing_line_id AND (cr.status = ANY($2::text[]) OR cr.status = ANY($3::text[]))
          ORDER BY (cr.disbursed_amount > 0) DESC, cr.created_at DESC LIMIT 1
       ) asker ON TRUE
      WHERE c.dossier_id = $1 AND c.status = 'APPROVED_LOCKED'
      ORDER BY cl.line_no, cl.costing_line_id`,
    [dossierId, costings.COMMITTING_STATUSES, costings.PENDING_STATUSES, exceptBill],
  );
  return rows;
}
/** Σ PR line totals (qty × unit_price) — the request's estimated value. */
async function prTotal(client, prId) {
  if (!prId) return null;
  const { rows } = await client.query(
    "SELECT COALESCE(SUM(qty * unit_price), 0) AS total FROM purchase_request_line WHERE pr_id = $1",
    [prId],
  );
  return rows[0] ? Number(rows[0].total) : null;
}

/* ── AP payments (10720) ─────────────────────────────────────────────────── */
const insertPayment = (client, data) => insertOne(client, "supplier_invoice_payment", data);
async function listPayments(client, id) {
  const { rows } = await client.query(
    "SELECT * FROM supplier_invoice_payment WHERE supplier_invoice_id = $1 ORDER BY paid_on, created_at",
    [id],
  );
  return rows;
}
/** Σ of the payment children — the source of truth for amount_paid. */
async function paymentsTotal(client, id) {
  const { rows } = await client.query(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM supplier_invoice_payment WHERE supplier_invoice_id = $1",
    [id],
  );
  return Number(rows[0].total);
}
/**
 * Recompute supplier_master.cached_payables / cached_overdue from the invoices
 * themselves — never incremented, so a reversed payment cannot drift the cache
 * (Landing A's rule). Payable = Σ(what each bill still owes them) over
 * posted/paid invoices, in francs, the tax withheld left out (supplierOwedSql); overdue is
 * the same sum restricted to invoices past their due date (the legacy's
 * cached_overdue, which the rebuild never wrote until 10721).
 */
async function refreshSupplierCache(client, supplierId) {
  if (!supplierId) return;
  const { rows } = await client.query(
    `UPDATE supplier_master
        SET cached_payables = COALESCE((
              SELECT SUM(${billFrancsSql(supplierOwedSql("si"))})
                FROM supplier_invoice si
               WHERE supplier_id = $1
                 AND status IN ('POSTED_LOCKED','PAID')
            ), 0),
            cached_overdue = COALESCE((
              SELECT SUM(${billFrancsSql(supplierOwedSql("si"))})
                FROM supplier_invoice si
               WHERE supplier_id = $1
                 AND status IN ('POSTED_LOCKED','PAID')
                 AND due_on IS NOT NULL AND due_on < (SELECT company_today())
            ), 0)
      WHERE supplier_id = $1`,
    [supplierId],
  );
  return rows[0] || null;
}

/** Those of `codes` that are followed file by file: the ledger refuses an entry on one that names no operations file. */
async function accountsNeedingFile(client, codes) {
  const { rows } = await client.query("SELECT code, label_fr, label_en FROM chart_of_accounts WHERE code = ANY($1) AND requires_analytic ORDER BY code", [codes]);
  return rows;
}

/**
 * How a charge is booked on a supplier's bill: the account of its purchase
 * rule (a service we resell has it on its own-cost line), whether that account is followed file by file, and the VAT it is bought
 * at when the rule names one. The day's version of the tax code is the one that
 * counts, as in posting.
 */
async function chargeBooking(client, dictionaryItemId) {
  const { rows } = await client.query(
    `SELECT di.dictionary_item_id, di.label_fr, di.label_en, di.is_disbursement,
            coa.code AS expense_account, coa.label_fr AS account_label_fr, coa.label_en AS account_label_en,
            coa.requires_analytic, vat.rate_percent AS vat_rate_percent
       FROM dictionary_item di
       ${purchaseRuleJoin("di.dictionary_item_id", "rule")}
       LEFT JOIN chart_of_accounts coa ON coa.code = rule.debit_account AND coa.is_postable
       LEFT JOIN tax_code named ON named.tax_code_id = rule.tax_code_id AND named.kind = 'VAT'
       LEFT JOIN LATERAL (
         SELECT tc.rate_percent FROM tax_code tc
          WHERE tc.jurisdiction_id = named.jurisdiction_id AND tc.code = named.code
            AND tc.effective_from <= (SELECT company_today()) AND (tc.effective_to IS NULL OR tc.effective_to >= (SELECT company_today()))
          ORDER BY tc.effective_from DESC LIMIT 1
       ) vat ON true
      WHERE di.dictionary_item_id = $1`,
    [dictionaryItemId],
  );
  return rows[0] || null;
}

/**
 * Where each of these bills stands with its approval: the request that waits,
 * else the last one refused. A step skipped is written in the same instant as
 * the one opened after it, so the one that waits is looked for first.
 */
async function approvalsOf(client, ids) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (at.entity_ref) split_part(at.entity_ref, ':', 2) AS supplier_invoice_id,
            at.status = 'PENDING' AS waiting, at.workflow_id IS NOT NULL AS in_chain, at.note
       FROM approval_task at
      WHERE at.entity_ref = ANY($1) AND at.status IN ('PENDING', 'REJECTED')
      ORDER BY at.entity_ref, (at.status = 'PENDING') DESC, at.created_at DESC`,
    [ids.map((id) => "supplier_invoice:" + id)],
  );
  return new Map(rows.map((r) => [r.supplier_invoice_id, r]));
}

/** Sent for approval and not answered yet: it stays a draft in its own column until it is posted. */
const ASKED = "EXISTS (SELECT 1 FROM approval_task at WHERE at.entity_ref = 'supplier_invoice:' || si.supplier_invoice_id AND at.status = 'PENDING')";
/** Where a bill can be, as the totals above the list show them and filter it by. */
const STATES = {
  DRAFT: `si.status IN ('DRAFT','MATCHED') AND NOT ${ASKED}`,
  WAITING: `si.status IN ('DRAFT','MATCHED') AND ${ASKED}`,
  UNPAID: "si.status = 'POSTED_LOCKED'",
  PAID: "si.status = 'PAID'",
};
const STATE = "CASE " + Object.entries(STATES).map(([state, sql]) => `WHEN ${sql} THEN '${state}'`).join(" ") + " END";
/** What the posted bills listed still owe. A draft is not a debt yet, a paid or reversed bill no more. */
const FIGURES = { owed: `SUM(${billFrancsSql(supplierOwedSql("si"))}) FILTER (WHERE si.status = 'POSTED_LOCKED')` };

const ORDER = sortable("supplier_invoice", "si", { invoice_date: "si.invoice_date", due_on: "si.due_on" });

/**
 * `owed` is what a POSTED bill still owes the supplier, and null before that:
 * its totals are written at posting. It is in the bill's own currency, and
 * `owed_xaf` in francs, for whatever adds several up. `draft_ttc` is what the
 * lines and the VAT of one not posted yet add up to, so the list does not show
 * it at 0. By the date on the supplier's paper, the newest first; one entered
 * without it stands at the day it was entered.
 */
async function listSI(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [];
  const wh = ["1=1"];
  if (q.status) { params.push(q.status); wh.push("si.status = $" + params.length); }
  if (q.supplier_id) { params.push(q.supplier_id); wh.push("si.supplier_id = $" + params.length); }
  // One bill, for its own page.
  if (q.supplier_invoice_id) { params.push(q.supplier_invoice_id); wh.push("si.supplier_invoice_id = $" + params.length); }
  // By our number, the supplier's own, the supplier or the order.
  const words = String(q.q || "").trim();
  if (words) {
    params.push(words);
    wh.push(`strpos(search_fold(concat_ws(' ', si.doc_number, si.supplier_ref,
              (SELECT s.name FROM supplier_master s WHERE s.supplier_id = si.supplier_id),
              (SELECT po.doc_number FROM purchase_order po WHERE po.po_id = si.po_id))), search_fold($${params.length})) > 0`);
  }
  // Before the state narrows it: each total stays true while another one is pressed.
  const counts = await countByStatus(client, { column: STATE, from: "supplier_invoice si", where: [...wh], params: [...params], statuses: Object.keys(STATES) });
  if (q.state) {
    if (!Object.hasOwn(STATES, q.state)) throw new AppError("VALIDATION_ERROR", "Unknown state: " + q.state, 422);
    wh.push(`(${STATES[q.state]})`);
  }
  const first = focusFirst(q, params, "si.supplier_invoice_id");
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT si.*, si.doc_number AS ref,
            (SELECT s.name FROM supplier_master s WHERE s.supplier_id = si.supplier_id) AS supplier_name,
            (SELECT po.doc_number FROM purchase_order po WHERE po.po_id = si.po_id) AS order_ref,
            CASE WHEN si.status IN ('POSTED_LOCKED','PAID') THEN ${supplierOwedSql("si")} END AS owed,
            CASE WHEN si.status IN ('POSTED_LOCKED','PAID') THEN ${billFrancsSql(supplierOwedSql("si"))} END AS owed_xaf,
            CASE WHEN si.status IN ('DRAFT','MATCHED') THEN COALESCE(si.vat_total, 0) + COALESCE((
              SELECT SUM(ROUND(l.qty * l.unit_price, cur.decimals)) FROM supplier_invoice_line l JOIN currency cur ON cur.code = si.currency
               WHERE l.supplier_invoice_id = si.supplier_invoice_id), 0) END AS draft_ttc,
            ${ORDER.changed}, ${TOTAL_COL}${figureCols(FIGURES)}
       FROM supplier_invoice si WHERE ${wh.join(" AND ")}
      ORDER BY ${first}${ORDER.by(q, "COALESCE(si.invoice_date, si.created_at::date) DESC, si.created_at DESC")}, si.supplier_invoice_id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const bills = listed(rows, { limit, offset }, FIGURES);
  return sameList(bills, bills, counts);
}
module.exports = { insertSI, getSI, getNamed, insertLine, deleteLines, listLines, update, poFacts, orderFacts, ordersToBill, orderItems, grnCountForPO, poLineQty, billedLines, sameNumber, numberAlike, supplierNamed, proofNumbered, budgetLines, prTotal, insertPayment, listPayments, paymentsTotal, refreshSupplierCache, accountsNeedingFile, chargeBooking, approvalsOf, listSI };
