/** Cash-request repository (MOD-49). Header, lines, payments. All SQL lives here. */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, listed, focusFirst, likeText } = require("../../../shared/db/query-helpers");
const { cameBackSql } = require("../../../shared/finance/entry-stands.sql");
const { supplierOwedSql } = require("../../../shared/finance/invoice-owed.sql");
const { requestDueSql } = require("../../../shared/finance/request-due.sql");
const { STAGES } = require("./cash_request.rules");
const { sortable } = require("../../../shared/records/changed-at");
const { paperOnSheetSql } = require("../../../shared/finance/cost-entry-sql");
const { acrossTheWall } = require("../../../shared/db/viewer");

const insertCR = (client, data) => insertOne(client, "cash_request", data);
const getCR = (client, id) => getById(client, "cash_request", "cash_request_id", id);

/**
 * The request row, locked for the duration of the transaction.
 *
 * `disburse` recomputes `disbursed_amount` from the payment children and writes
 * a status derived from it. Without the lock two concurrent instalments both
 * read the same total, both compute PARTIALLY_DISBURSED, and the request ends
 * up with two advances and a cache that understates the cash actually issued.
 * Same rule as regie.repo.getForUpdate (10717).
 */
async function getCRForUpdate(client, id) {
  const { rows } = await client.query(
    "SELECT * FROM cash_request WHERE cash_request_id = $1 FOR UPDATE",
    [id],
  );
  return rows[0] || null;
}

/**
 * One person at a time asks for the money of one source, until their
 * transaction ends (INV-59). A lock of its own, not its row's: a payment being
 * recorded on that row at the same moment waits for nobody.
 */
const holdSource = (client, { kind, id }) =>
  client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`payment_request:${kind}:${id}`]);

/**
 * The company of what asked for the money, by kind. Read here and not from the
 * source's `describe`, which refuses to describe what is paid already. What is
 * recorded after the fact has none: its account says whose money left.
 */
const LOAN_COMPANY = "SELECT entity_id FROM debt_engagement WHERE debt_engagement_id = $1";
const SOURCE_COMPANY = Object.freeze({
  SUPPLIER_INVOICE: "SELECT entity_id FROM supplier_invoice WHERE supplier_invoice_id = $1",
  PURCHASE_ORDER: "SELECT entity_id FROM purchase_order WHERE po_id = $1",
  PAYROLL: "SELECT entity_id FROM payroll_run WHERE payroll_run_id = $1",
  SALARY_ADVANCE: "SELECT COALESCE(a.entity_id, (SELECT e.entity_id FROM employee e WHERE e.employee_id = a.employee_id)) AS entity_id FROM salary_advance a WHERE a.salary_advance_id = $1",
  LOAN_REPAYMENT: LOAN_COMPANY,
  LOAN_ADVANCE: LOAN_COMPANY,
  LOAN_FEE: LOAN_COMPANY,
  TAX: "SELECT entity_id FROM tax_declaration WHERE tax_declaration_id = $1",
  CLIENT_REFUND: "SELECT entity_id FROM invoice WHERE invoice_id = $1",
  DEPOSIT_REFUND: "SELECT COALESCE(je.entity_id, d.entity_id) AS entity_id FROM advance a LEFT JOIN dossier_visible d ON d.dossier_id = a.dossier_id LEFT JOIN journal_entry je ON je.entry_id = a.entry_id WHERE a.advance_id = $1",
  ASSET_PURCHASE: "SELECT entity_id FROM asset WHERE asset_id = $1",
});

/**
 * The companies a request can be numbered in: its file's, that of what asked for
 * the money, that of the account it is paid from, and its requester's. Read
 * across the company wall: the approver may be kept to another company, and only
 * the number is made of it.
 */
const companiesOf = acrossTheWall(async (client, cr) => {
  const { rows: [own] } = await client.query(
    `SELECT (SELECT entity_id FROM dossier_visible WHERE dossier_id = $1) AS file,
            (SELECT entity_id FROM treasury_account WHERE treasury_account_id = $2) AS account,
            (SELECT entity_id FROM employee WHERE employee_id = (SELECT employee_id FROM app_user WHERE user_id = $3)) AS requester`,
    [cr.dossier_id || null, cr.treasury_account_id || null, cr.requested_by || null],
  );
  const asked = cr.source_id && Object.hasOwn(SOURCE_COMPANY, cr.source_kind) ? SOURCE_COMPANY[cr.source_kind] : null;
  return { ...own, source: asked ? ((await client.query(asked, [cr.source_id])).rows[0] || {}).entity_id || null : null };
});

/** Σ of the payment children — the source of truth for disbursed_amount. */
async function paymentsTotal(client, id) {
  const { rows } = await client.query(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM cash_request_payment WHERE cash_request_id = $1",
    [id],
  );
  return Number(rows[0].total);
}
const insertLine = (client, data) => insertOne(client, "cash_request_line", data);
const insertPayment = (client, data) => insertOne(client, "cash_request_payment", data);
const updateLine = (client, lineId, fields) =>
  updateOne(client, "cash_request_line", "cash_request_line_id", lineId, fields);

/**
 * Just the identity of each line — what the in-place upsert needs to decide
 * whether a payload line is an edit or an insert (12771), and the account it
 * was given with its charge, which no screen sends back (E2E-120).
 *
 * `listLines` is `SELECT *` and runs on every read of the request; this runs on
 * every SAVE of a draft and needs a few columns.
 */
async function lineIdentities(client, id) {
  const { rows } = await client.query(
    "SELECT cash_request_line_id, costing_line_id, line_no, dictionary_item_id, settle_account, justification_required FROM cash_request_line " +
      "WHERE cash_request_id = $1 ORDER BY line_no, cash_request_line_id",
    [id],
  );
  return rows;
}

/** The lines of a request whose paper is already on their file's reconciliation. */
async function linesWithPaperOnSheet(client, id) {
  const { rows } = await client.query(
    `SELECT cash_request_line_id FROM cash_request_line crl WHERE cash_request_id = $1 AND ${paperOnSheetSql("crl.costing_line_id")}`,
    [id],
  );
  return rows.map((r) => r.cash_request_line_id);
}

/** What the chart of accounts says of these codes: whether an entry can go on one, and what it asks for. */
async function chartAccounts(client, codes) {
  const { rows } = await client.query(
    "SELECT code, class, is_postable, requires_analytic, is_active FROM chart_of_accounts WHERE code = ANY($1::text[])",
    [codes],
  );
  return rows;
}

/**
 * What suppliers invoiced in Payables on these budget lines, with its VAT, in the
 * costing's own currency, and one of those invoices to name. Only what is in the
 * books: a draft and a reversed one owe nothing.
 */
async function billedOn(client, lineIds) {
  const { rows } = await client.query(
    `SELECT l.costing_line_id,
            ROUND(SUM((l.qty * l.unit_price + COALESCE(l.vat_amount, 0)) * COALESCE(si.fx_rate, 1)) / COALESCE(NULLIF(MAX(c.exchange_rate_to_xaf), 0), 1), 2)::float8 AS billed,
            (array_agg(si.doc_number ORDER BY si.created_at))[1] AS bill, (array_agg(si.supplier_invoice_id ORDER BY si.created_at))[1] AS bill_id
       FROM supplier_invoice_line l
       JOIN supplier_invoice si ON si.supplier_invoice_id = l.supplier_invoice_id AND si.status <> ALL('{DRAFT,MATCHED,REVERSED}')
       JOIN costing_line cl ON cl.costing_line_id = l.costing_line_id
       JOIN costing c ON c.costing_id = cl.costing_id
      WHERE l.costing_line_id = ANY($1::uuid[])
      GROUP BY l.costing_line_id`,
    [lineIds],
  );
  return new Map(rows.map((r) => [r.costing_line_id, r]));
}

/** Drop the lines a save did not keep. `keepIds` may be empty (all go). */
async function deleteLinesExcept(client, id, keepIds = []) {
  await client.query(
    "DELETE FROM cash_request_line WHERE cash_request_id = $1 " +
      "AND NOT (cash_request_line_id = ANY($2::uuid[]))",
    [id, keepIds],
  );
}

/**
 * Who the money of a payment `p` was handed to: the holder of its advance or,
 * where there is no advance, whoever asked for it. In the app, only they may say
 * it was received.
 */
const RECEIVER = {
  columns: "receiver.user_id AS receiver_user_id, receiver.full_name AS receiver_name",
  from: `LEFT JOIN cash_request asked ON asked.cash_request_id = p.cash_request_id
         LEFT JOIN regie_advance held ON held.regie_advance_id = p.regie_advance_id
         LEFT JOIN person_seen receiver ON receiver.user_id = COALESCE(held.holder_user_id, asked.requested_by)`,
};

/** One payment row, for the receipt acknowledgement. */
async function getPayment(client, paymentId) {
  const { rows } = await client.query(
    `SELECT p.*, ${RECEIVER.columns}
       FROM cash_request_payment p ${RECEIVER.from}
      WHERE p.cash_request_payment_id = $1`,
    [paymentId],
  );
  return rows[0] || null;
}

const updatePayment = (client, paymentId, fields) =>
  updateOne(client, "cash_request_payment", "cash_request_payment_id", paymentId, fields);

async function listLines(client, id) {
  /*
   * `line_no` FIRST — the order the requester put the lines in.
   *
   * This read was `ORDER BY cash_request_line_id`, which is a uuid: stable, and
   * meaningless. 12771 added `line_no` and taught `lineIdentities` to use it,
   * and this reader was left behind — so the worksheet, the voucher and the
   * justification screen all rendered the lines in an arbitrary order that
   * matched neither the order they were typed nor the order the costing prints.
   *
   * It is not only cosmetic. `applySpend` falls back to matching BY POSITION
   * when a caller sends no line ids (an AI action, an integration), and its own
   * comment says the order is `line_no` — so under the old ordering spend could
   * be recorded against the wrong line, silently, in the one workflow where the
   * numbers are the point.
   *
   * The uuid stays as the tie-break, so pre-12771 rows with a NULL `line_no`
   * (which Postgres sorts last) keep the stable order they have always had.
   */
  const { rows } = await client.query(
    "SELECT * FROM cash_request_line WHERE cash_request_id = $1 ORDER BY line_no, cash_request_line_id",
    [id],
  );
  return rows;
}
async function listPayments(client, id) {
  /*
   * In the order they were recorded within a day, because this order is not
   * only a display: the payment receipt is NUMBERED from it (DF-2026-0007 / R2),
   * and its running balance is derived from everything ordered before it.
   * `paid_on` is a DATE, so two instalments released on one day would order
   * arbitrarily, and the second could take the number and the balance of a
   * receipt already handed over. The id only settles rows written together.
   * The receipt projection and the request's page sort by the same three for
   * the same reason; they must not drift.
   */
  const { rows } = await client.query(
    `SELECT p.*, ta.label AS account_label, ta.currency AS account_currency, ${RECEIVER.columns}
       FROM cash_request_payment p
       LEFT JOIN treasury_account ta ON ta.treasury_account_id = p.treasury_account_id
       ${RECEIVER.from}
      WHERE p.cash_request_id = $1 ORDER BY p.paid_on, p.created_at, p.cash_request_payment_id`,
    [id],
  );
  return rows;
}
async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return getCR(client, id);
  return updateOne(client, "cash_request", "cash_request_id", id, fields, "*", null, { touch: "updated_at" });
}
/**
 * The WHERE clause list and KPIs share (TRX-37), so a KPI strip always counts
 * the rows the page shows. `stage` is one of rules.STAGES: the Finance queue's
 * tabs, each a set of statuses (and, for advances, the cash-advance flag).
 */
function filterSql(q = {}, params = [], alias = "") {
  const col = (c) => (alias ? alias + "." : "") + c;
  const wh = [];
  const add = (sql, v) => { params.push(v); wh.push(sql.replaceAll("?", "$" + params.length)); };
  // By number, beneficiary, file, or what an overhead request is for: what a row
  // shows is what finds it. Named in full, because the file's own query inside
  // has a `dossier_id` too.
  if (q.q && String(q.q).trim()) {
    const own = (c) => `${alias || "cash_request"}.${c}`;
    add(`(${own("doc_number")} ILIKE ? OR ${own("beneficiary")} ILIKE ? OR ${own("overhead_justification")} ILIKE ?
      OR EXISTS (SELECT 1 FROM dossier_visible f WHERE f.dossier_id = ${own("dossier_id")} AND f.ref ILIKE ?))`, likeText(q.q));
  }
  if (q.status) add(col("status") + " = ?", q.status);
  // My Requests (TRX-71): the session's own requests. Set by the /mine
  // service from the token, never read from a query string there.
  if (q.requested_by) add(col("requested_by") + " = ?", q.requested_by);
  if (q.dossier_id) add(col("dossier_id") + " = ?", q.dossier_id);
  if (q.costing_id) add(col("costing_id") + " = ?", q.costing_id);
  if (q.source_kind) add(col("source_kind") + " = ?", String(q.source_kind).toUpperCase());
  if (q.source_id) add(col("source_id") + " = ?", q.source_id);
  if (q.is_cash_advance === "true" || q.is_cash_advance === true) wh.push(col("is_cash_advance") + " = true");
  if (q.is_cash_advance === "false" || q.is_cash_advance === false) wh.push(col("is_cash_advance") + " = false");
  if (q.stage && STAGES[q.stage]) {
    add(col("status") + " = ANY(?::text[])", STAGES[q.stage].statuses);
    if (STAGES[q.stage].cashAdvance) wh.push(col("is_cash_advance") + " = true");
    if (STAGES[q.stage].submitted) wh.push(col("justification_submitted_at") + " IS NOT NULL");
  }
  return wh;
}

const ORDER = sortable("cash_request", "cr", { created_at: "cr.created_at", due_on: requestDueSql("cr") });

/** The reference of the request's file, as this reader may see it. */
const fileRef = async (client, dossierId) =>
  (dossierId ? ((await client.query("SELECT ref FROM dossier_visible WHERE dossier_id = $1", [dossierId])).rows[0] || {}).ref || null : null);

/** The reference of the file a request is for: what it is named by until it has its number. */
const FILE_REF = "(SELECT d.ref FROM dossier_visible d WHERE d.dossier_id = cr.dossier_id) AS dossier_ref";

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = filterSql(q, params, "cr");
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "cr.cash_request_id");
  /*
   * `total_budget` — the sum of this request's lines.
   *
   * The list screen has rendered a "Budget" column bound to `total_budget`
   * since it was written (features/costing/pages.tsx), but nothing ever sent
   * the field: the budget lives on `cash_request_line.budget_amount` and this
   * query was a bare `SELECT *` off the head table. So the column has been
   * blank on every row, for every tenant, and no test noticed — an optional
   * field that is always `undefined` type-checks perfectly. That is the exact
   * failure `scripts/check-response-contract.js` exists to catch, and this is
   * it catching one.
   *
   * A correlated subquery rather than a JOIN + GROUP BY: the head columns are
   * `SELECT *`, so grouping would mean naming every one of them and re-naming
   * them again whenever the table grows. COALESCE so a request with no lines
   * yet reports 0 rather than null — "no lines" is a budget of nothing, and the
   * column is money.
   */
  const { rows } = await client.query(
    `SELECT cr.*,
            COALESCE((SELECT SUM(l.budget_amount)
                        FROM cash_request_line l
                       WHERE l.cash_request_id = cr.cash_request_id), 0) AS total_budget,
            ${requestDueSql("cr")} AS due_on, ${FILE_REF}, ${ORDER.changed}, ${TOTAL_COL}
       FROM cash_request cr ${where}
      ORDER BY ${first}${ORDER.by(q, "cr.created_at DESC")}, cr.cash_request_id
      LIMIT $1 OFFSET $2`,
    params,
  );
  return listed(rows, { limit, offset });
}
/**
 * The KPI strip, aggregated over the SAME filter the page used (12771).
 *
 * The list screen counted statuses in the browser, over whichever page it had
 * loaded — so "Approved: 3" meant three on this page, and the number was simply
 * wrong past the first fifty rows. Its own endpoint rather than a `meta` block,
 * matching `costing.repo.kpis`: the registry re-pages far more often than the
 * totals move.
 *
 * `outstanding` is what Finance actually wants to see — approved money not yet
 * paid — and it is the one figure that cannot be derived from a count.
 */
async function kpis(client, q = {}) {
  const params = [];
  const wh = filterSql(q, params);
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS total, " +
      "COUNT(*) FILTER (WHERE status = 'DRAFT')::int AS draft, " +
      "COUNT(*) FILTER (WHERE status = 'SUBMITTED')::int AS to_validate, " +
      "COUNT(*) FILTER (WHERE status = 'VALIDATED')::int AS to_approve, " +
      "COUNT(*) FILTER (WHERE status = 'APPROVED')::int AS to_disburse, " +
      "COUNT(*) FILTER (WHERE status = 'PARTIALLY_DISBURSED')::int AS partially_disbursed, " +
      "COUNT(*) FILTER (WHERE status = 'DISBURSED')::int AS disbursed, " +
      "COUNT(*) FILTER (WHERE status = 'JUSTIFIED')::int AS justified, " +
      // 15570: justifications the requester submitted, waiting for Finance.
      "COUNT(*) FILTER (WHERE status IN ('DISBURSED','CLOSED_SHORT') AND justification_submitted_at IS NOT NULL)::int AS to_check, " +
      "COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected, " +
      // The stage "advances" of the list: cash a person holds and has not accounted for.
      "COUNT(*) FILTER (WHERE status IN ('PARTIALLY_DISBURSED','DISBURSED','CLOSED_SHORT') AND is_cash_advance)::int AS advances, " +
      "COALESCE(SUM(amount_xaf) FILTER (WHERE status = 'SUBMITTED'), 0) AS to_validate_xaf, " +
      "COALESCE(SUM(amount_xaf) FILTER (WHERE status = 'VALIDATED'), 0) AS to_approve_xaf, " +
      // In francs: what each payment was worth the day the money left (15850),
      // and for one recorded before, its request's own rate.
      "COALESCE(SUM(COALESCE((SELECT SUM(COALESCE(p.amount_xaf, p.amount * cash_request.exchange_rate_to_xaf)) FROM cash_request_payment p " +
      "  WHERE p.cash_request_id = cash_request.cash_request_id), disbursed_amount * exchange_rate_to_xaf)), 0) AS disbursed_total_xaf, " +
      // Approved but not yet in the holder's hands. Excludes CLOSED_SHORT: a
      // request settled short is owed nothing more.
      "COALESCE(SUM((amount - disbursed_amount) * exchange_rate_to_xaf) FILTER " +
      "(WHERE status IN ('APPROVED','PARTIALLY_DISBURSED')), 0) AS outstanding_xaf, " +
      // TRX-37: the Finance queue's three figures.
      "COALESCE(SUM(amount_xaf) FILTER (WHERE status IN ('SUBMITTED','VALIDATED')), 0) AS waiting_approval_xaf, " +
      "COALESCE(SUM((amount - disbursed_amount) * exchange_rate_to_xaf) FILTER " +
      "(WHERE status IN ('APPROVED','PARTIALLY_DISBURSED')), 0) AS approved_not_paid_xaf, " +
      "COALESCE((SELECT SUM(COALESCE(p.amount_xaf, p.amount * c2.exchange_rate_to_xaf)) FROM cash_request_payment p " +
      "  JOIN cash_request c2 ON c2.cash_request_id = p.cash_request_id " +
      "  WHERE p.paid_on >= date_trunc('month', (SELECT company_today())) " +
      "    AND c2.cash_request_id IN (SELECT cash_request_id FROM cash_request " + where + ")), 0) AS paid_this_month_xaf " +
      "FROM cash_request " + where,
    params,
  );
  const r = rows[0] || {};
  const n = (k) => Number(r[k] || 0);
  return {
    total: n("total"), draft: n("draft"), to_validate: n("to_validate"),
    to_approve: n("to_approve"), to_disburse: n("to_disburse"),
    partially_disbursed: n("partially_disbursed"), disbursed: n("disbursed"),
    justified: n("justified"), rejected: n("rejected"), to_check: n("to_check"), advances: n("advances"),
    to_validate_xaf: n("to_validate_xaf"), to_approve_xaf: n("to_approve_xaf"),
    disbursed_total_xaf: n("disbursed_total_xaf"),
    outstanding_xaf: n("outstanding_xaf"),
    waiting_approval_xaf: n("waiting_approval_xaf"),
    approved_not_paid_xaf: n("approved_not_paid_xaf"),
    paid_this_month_xaf: n("paid_this_month_xaf"),
  };
}

/**
 * What has already been asked for one source (TRX-33): every request for it
 * that is not rejected, at what it will actually pay (a request settled short
 * pays only what it disbursed). Lets "Request payment" ask for the balance
 * and never twice for the same money.
 *
 * `principal_pending` is a loan's principal asked for and not yet repaid. What
 * an instalment did repay is in debt_repayment already: counted here as well, a
 * loan could not be repaid past half of it.
 *
 * `lessReversed`: a payment whose entry was reversed since neither paid nor asks
 * for anything. Only for a source that follows its own reversals (`onReversed`).
 */
async function askedForSource(client, kind, sourceId, { lessReversed = false } = {}) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(CASE WHEN status = 'CLOSED_SHORT' THEN disbursed_amount ELSE amount END), 0) AS asked,
            COALESCE(SUM(disbursed_amount), 0) AS paid, COALESCE(SUM(${cameBackSql("cash_request")}), 0) AS came_back,
            COALESCE(SUM(CASE WHEN status NOT IN ('DISBURSED','CLOSED_SHORT','JUSTIFIED') THEN
              (SELECT COALESCE(SUM(l.budget_amount), 0) FROM cash_request_line l
                WHERE l.cash_request_id = cash_request.cash_request_id AND l.label = 'Principal')
              - (SELECT COALESCE(SUM(r.principal_part), 0) FROM debt_repayment r
                   JOIN cash_request_payment p ON p.entry_id = r.entry_id
                  WHERE p.cash_request_id = cash_request.cash_request_id) ELSE 0 END), 0) AS principal_pending,
            (ARRAY_AGG(cash_request_id ORDER BY created_at DESC) FILTER (WHERE status = 'DRAFT'))[1] AS draft_id
       FROM cash_request
      WHERE source_kind = $1 AND source_id = $2 AND status <> 'REJECTED'`,
    [kind, sourceId],
  );
  const r = rows[0] || {};
  const cameBack = lessReversed ? Number(r.came_back || 0) : 0;
  return {
    asked: Number(r.asked || 0) - cameBack, paid: Number(r.paid || 0) - cameBack,
    principal_pending: Number(r.principal_pending || 0), draft_id: r.draft_id || null,
  };
}

/** The payment an entry made, and what it was for. `corrects` is the payment whose reversal this entry is. */
async function paymentOfEntry(client, entryId) {
  const { rows } = await client.query(
    `SELECT p.cash_request_payment_id, p.amount, c.source_kind, c.source_id, p.entry_id IS DISTINCT FROM $1 AS corrects
       FROM cash_request_payment p JOIN cash_request c ON c.cash_request_id = p.cash_request_id
      WHERE p.entry_id = $1 OR p.entry_id = (SELECT corrects_entry_id FROM journal_entry WHERE entry_id = $1) LIMIT 1`, [entryId]);
  return rows[0] || null;
}

/** The day it has to be paid by, from what asked for it (shared/finance/request-due). */
async function dueOf(client, id) {
  const { rows } = await client.query(`SELECT ${requestDueSql("cr")} AS due_on FROM cash_request cr WHERE cr.cash_request_id = $1`, [id]);
  return rows[0] ? rows[0].due_on : null;
}

/**
 * The supplier invoices whose payment is asked for and not made yet, each with
 * its newest request and what nobody asked for: what the Payables list reads to
 * offer Request Payment only where there is something left to ask.
 */
async function askedBills(client) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (c.source_id) c.source_id, c.cash_request_id, c.doc_number, c.status,
            GREATEST(${supplierOwedSql("si")} - SUM(c.amount - c.disbursed_amount) OVER (PARTITION BY c.source_id), 0)::numeric AS left
       FROM cash_request c JOIN supplier_invoice si ON si.supplier_invoice_id = c.source_id AND si.status = 'POSTED_LOCKED'
      WHERE c.source_kind = 'SUPPLIER_INVOICE' AND c.status IN ('DRAFT','SUBMITTED','VALIDATED','APPROVED','PARTIALLY_DISBURSED')
      ORDER BY c.source_id, c.created_at DESC`,
  );
  return rows.map((r) => ({ ...r, left: Number(r.left) }));
}

/** Every live request raised for one source, newest first. */
async function requestsForSource(client, kind, sourceId) {
  const { rows } = await client.query(
    `SELECT cash_request_id, doc_number, status, amount, disbursed_amount, created_at
       FROM cash_request
      WHERE source_kind = $1 AND source_id = $2 AND status <> 'REJECTED'
      ORDER BY created_at DESC`,
    [kind, sourceId],
  );
  return rows;
}

/** Σ disbursed by every request for one source: what `onPaid` calls fully paid against. */
async function paidForSource(client, kind, sourceId) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(p.amount), 0) AS paid FROM cash_request_payment p
       JOIN cash_request c ON c.cash_request_id = p.cash_request_id
      WHERE c.source_kind = $1 AND c.source_id = $2`,
    [kind, sourceId],
  );
  return Number(rows[0].paid || 0);
}

/** Why its chain refused it, as the approver wrote it. */
async function lastRejectionNote(client, entityRef) {
  const { rows } = await client.query(
    "SELECT note FROM approval_task WHERE entity_ref = $1 AND status = 'REJECTED' AND note IS NOT NULL ORDER BY acted_at DESC NULLS LAST LIMIT 1", [entityRef]);
  return rows[0] ? rows[0].note : null;
}

module.exports = {
  lastRejectionNote, askedForSource, requestsForSource, paidForSource, dueOf, askedBills,
  insertCR, getCR, getCRForUpdate, paymentsTotal,
  insertLine, updateLine, deleteLinesExcept, lineIdentities, linesWithPaperOnSheet, billedOn, holdSource, SOURCE_COMPANY, companiesOf, fileRef, chartAccounts, listLines,
  insertPayment, listPayments, getPayment, updatePayment,
  update, list, kpis, paymentOfEntry,
};
