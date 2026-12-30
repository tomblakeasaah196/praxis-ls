/**
 * Outflows (MOD-77): every read of the report, and the one write, the
 * override. The report reads payment requests, their payments and the
 * journal; it never writes to any of them.
 *
 * Every row is dated by its JOURNAL ENTRY (entry_date), the date the
 * cash-flow statement reads, so the two agree to the day: a direct payment is
 * posted on its payment date and a retirement on its receipt date, so this is
 * the same date the request and the advance show.
 *
 * An entry undone by a validated reversal is not an outflow, nor is the
 * reversal (the statement's outflow lines follow the same rule).
 *
 * Every amount is in francs, as the statement's are: a payment in another
 * currency for what it was worth the day it left (E2E-95).
 */
"use strict";

const { purchaseRuleJoin } = require("../../../shared/finance/purchase-rule.sql");

const NOT_REVERSED =
  "je.status = 'validated' AND je.corrects_entry_id IS NULL "
  + "AND NOT EXISTS (SELECT 1 FROM journal_entry rv WHERE rv.corrects_entry_id = je.entry_id AND rv.status = 'validated')";

/** The period and company filter on `je`, appended to `params`. */
function period(params, { from = null, to = null, entityId = null }) {
  const wh = [NOT_REVERSED];
  if (from) { params.push(from); wh.push("je.entry_date >= $" + params.length); }
  if (to) { params.push(to); wh.push("je.entry_date <= $" + params.length); }
  if (entityId) { params.push(entityId); wh.push("je.entity_id = $" + params.length); }
  return wh.join(" AND ");
}

/**
 * Direct payments: every instalment of a request that did not go out as a
 * cash advance (no régie advance on the payment row), with what the report
 * shows of its request. `amount` and `paid_before` are in the request's
 * currency, which disbursing split with `decimals` (shared/finance/
 * currency-decimals decimalsSettling); `worth` is its francs.
 */
async function directPayments(client, q = {}) {
  const params = [];
  const where = period(params, q);
  const { rows } = await client.query(
    `SELECT p.cash_request_payment_id, p.amount::numeric AS amount, COALESCE(p.amount_xaf, p.amount)::numeric AS worth,
            je.entry_date AS paid_on, p.entry_id,
            je.entity_id, p.treasury_account_id, ta.label AS treasury_account_label,
            c.cash_request_id, c.doc_number, c.source_kind, c.source_id, c.origin, c.beneficiary,
            CASE WHEN c.amount = ROUND(c.amount, cur.decimals) THEN cur.decimals ELSE 2 END::int AS decimals,
            (SELECT COALESCE(SUM(e.amount), 0) FROM cash_request_payment e
              WHERE e.cash_request_id = p.cash_request_id
                AND (e.created_at, e.cash_request_payment_id) < (p.created_at, p.cash_request_payment_id))::numeric AS paid_before,
            COALESCE(c.dossier_id, si.dossier_id, po.dossier_id) AS dossier_id,
            d.ref AS dossier_ref, oe.category AS legacy_category
       FROM cash_request_payment p
       JOIN journal_entry je ON je.entry_id = p.entry_id
       JOIN cash_request c ON c.cash_request_id = p.cash_request_id
       LEFT JOIN currency cur ON cur.code = COALESCE(c.currency, 'XAF')
       LEFT JOIN treasury_account ta ON ta.treasury_account_id = p.treasury_account_id
       -- A supplier invoice for a file's purchase order is the file's spend (§6.2).
       LEFT JOIN supplier_invoice si ON c.source_kind = 'SUPPLIER_INVOICE' AND si.supplier_invoice_id = c.source_id
       -- An order paid before its bill is, too: the bill that follows moves no money for it.
       LEFT JOIN purchase_order po ON po.po_id = COALESCE(si.po_id, CASE WHEN c.source_kind = 'PURCHASE_ORDER' THEN c.source_id END)
       LEFT JOIN dossier_visible d ON d.dossier_id = COALESCE(c.dossier_id, si.dossier_id, po.dossier_id)
       LEFT JOIN office_expense oe ON c.origin = 'LEGACY_OFFICE_EXPENSE' AND oe.cash_request_id = c.cash_request_id
      WHERE p.regie_advance_id IS NULL AND ${where}
      ORDER BY je.entry_date, p.created_at`,
    params,
  );
  return rows;
}

/**
 * The lines of those requests, in the order disbursing apportions them
 * (cash_request.repo.listLines), with the dictionary facts the families need
 * and the account a direct payment settled: the line's own, else the item's
 * purchase rule (cost_tracking.repo.purchaseRuleAccount). A débours line has
 * neither and settles the disbursement account the service fills in.
 */
async function linesOf(client, requestIds = []) {
  if (!requestIds.length) return [];
  const { rows } = await client.query(
    `SELECT l.cash_request_id, l.cash_request_line_id, l.label, l.budget_amount, l.vat_percent,
            l.is_disbursement, l.settle_account, l.dictionary_item_id,
            di.direction, di.disbursement_vat_transparent,
            bought.debit_account AS purchase_account
       FROM cash_request_line l
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = l.dictionary_item_id
       ${purchaseRuleJoin("l.dictionary_item_id")}
      WHERE l.cash_request_id = ANY($1::uuid[])
      ORDER BY l.cash_request_id, l.line_no, l.cash_request_line_id`,
    [requestIds],
  );
  return rows;
}

/**
 * Justified advance lines: each debit leg (outside class 5) of an entry that
 * retired a cash advance against a receipt, or wrote one off. A cash return
 * (Dr 57x) is class 5 and never a row.
 */
async function advanceLegs(client, q = {}) {
  const params = [];
  const where = period(params, q);
  const { rows } = await client.query(
    `SELECT jl.line_id, jl.account_code, jl.debit_base::numeric AS debit, jl.dossier_id, jl.dictionary_item_id,
            jl.is_disbursement, di.direction, di.disbursement_vat_transparent,
            rr.kind AS retirement_kind, je.entry_date AS retired_on, rr.memo, rr.regie_advance_id,
            je.entry_id, je.entity_id,
            c.cash_request_id, c.doc_number, c.source_kind, c.source_id, c.origin, c.beneficiary,
            c.dossier_id AS request_dossier_id, d.ref AS dossier_ref, u.full_name AS holder_name
       FROM regie_retirement rr
       JOIN journal_entry je ON je.entry_id = rr.entry_id
       JOIN journal_line jl ON jl.entry_id = rr.entry_id AND jl.debit > 0
       JOIN chart_of_accounts coa ON coa.code = jl.account_code AND coa.class <> 5
       JOIN regie_advance ra ON ra.regie_advance_id = rr.regie_advance_id
       LEFT JOIN person_seen u ON u.user_id = ra.holder_user_id
       LEFT JOIN cash_request_payment p ON p.regie_advance_id = rr.regie_advance_id
       LEFT JOIN cash_request c ON c.cash_request_id = p.cash_request_id
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = jl.dictionary_item_id
       LEFT JOIN dossier_visible d ON d.dossier_id = COALESCE(jl.dossier_id, c.dossier_id)
      WHERE rr.kind IN ('RECEIPT', 'WRITE_OFF') AND ${where}
      ORDER BY je.entry_date, jl.line_no NULLS LAST, jl.line_id`,
    params,
  );
  return rows;
}

/**
 * The ledger's outflows that are NOT Outflows rows, for the reconciliation:
 * entries that took cash out of treasury for good but are neither a direct
 * payment of a request nor a receipt or write-off of a cash advance. Each is
 * named by what wrote it, and placed in the statement section its counterpart
 * puts it in, exactly as the statement places it.
 */
async function unmatchedOutflows(client, q = {}) {
  const params = [];
  const where = period(params, q);
  const { rows } = await client.query(
    `WITH ce AS (
       SELECT je.entry_id, je.source_doc_ref,
              SUM(CASE WHEN jl.account_code LIKE '5%' THEN jl.debit_base - jl.credit_base ELSE 0 END) AS cash_net,
              BOOL_OR(jl.account_code LIKE '2%') AS has2,
              BOOL_OR(jl.account_code LIKE '1%') AS has1,
              BOOL_OR(jl.account_code LIKE '4211%' AND jl.debit > 0) AS aged
         FROM journal_entry je JOIN journal_line jl ON jl.entry_id = je.entry_id
        WHERE ${where}
        GROUP BY je.entry_id, je.source_doc_ref
       HAVING SUM(CASE WHEN jl.account_code LIKE '5%' THEN jl.debit_base - jl.credit_base ELSE 0 END) < 0)
     SELECT CASE WHEN has2 THEN 'investing' WHEN has1 THEN 'financing' ELSE 'operating' END AS section,
            CASE
              WHEN aged AND split_part(COALESCE(source_doc_ref, ''), ':', 1) = 'regie_advance' THEN 'AGED_ADVANCE'
              WHEN split_part(COALESCE(source_doc_ref, ''), ':', 1) = 'treasury_transfer' THEN 'TRANSFER'
              ELSE 'OUTSIDE_REQUESTS'
            END AS reason,
            COUNT(*)::int AS entries, COALESCE(SUM(-cash_net), 0)::numeric AS amount
       FROM ce
      WHERE NOT EXISTS (SELECT 1 FROM cash_request_payment p WHERE p.entry_id = ce.entry_id AND p.regie_advance_id IS NULL)
        AND NOT EXISTS (SELECT 1 FROM regie_retirement rr WHERE rr.entry_id = ce.entry_id AND rr.kind IN ('RECEIPT', 'WRITE_OFF'))
      GROUP BY 1, 2
      ORDER BY 1, 2`,
    params,
  );
  return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
}

/** Where the statement puts the entries that paid a loan, and for how much: nothing when the money stayed inside class 5. */
async function loanPaymentsPlaced(client, q = {}) {
  const params = [];
  const where = period(params, q);
  const { rows } = await client.query(
    `SELECT je.entry_id,
            CASE WHEN BOOL_OR(jl.account_code LIKE '2%') THEN 'investing' WHEN BOOL_OR(jl.account_code LIKE '1%') THEN 'financing' ELSE 'operating' END AS section,
            GREATEST(-SUM(CASE WHEN jl.account_code LIKE '5%' THEN jl.debit_base - jl.credit_base ELSE 0 END), 0)::numeric AS amount
       FROM journal_entry je JOIN journal_line jl ON jl.entry_id = je.entry_id
      WHERE ${where}
        AND je.entry_id IN (SELECT p.entry_id FROM cash_request_payment p JOIN cash_request c ON c.cash_request_id = p.cash_request_id
                             WHERE p.regie_advance_id IS NULL AND c.source_kind IN ('LOAN_REPAYMENT', 'LOAN_ADVANCE', 'LOAN_FEE'))
      GROUP BY je.entry_id`,
    params,
  );
  return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
}

/** Approved requests not yet paid in full: what "Disburse" opens, in francs at the rate each was approved at. */
async function waitingToBePaid(client) {
  const { rows: [r] } = await client.query(
    `SELECT COUNT(*)::int AS count,
            COALESCE(SUM((amount - COALESCE(disbursed_amount, 0)) * CASE WHEN currency = 'XAF' THEN 1 ELSE exchange_rate_to_xaf END), 0)::numeric AS amount
       FROM cash_request WHERE status IN ('APPROVED', 'PARTIALLY_DISBURSED')`,
  );
  return { count: r.count, amount: Number(r.amount) };
}

/** Every override, by line key, with who set it. */
async function overrides(client) {
  const { rows } = await client.query(
    `SELECT o.line_key, o.family, o.sub_family, o.reason, o.set_by, o.set_at, u.full_name AS set_by_name
       FROM outflow_override o LEFT JOIN person_seen u ON u.user_id = o.set_by`,
  );
  return new Map(rows.map((r) => [r.line_key, r]));
}

const getOverride = async (client, key) =>
  (await client.query("SELECT * FROM outflow_override WHERE line_key = $1", [key])).rows[0] || null;

async function upsertOverride(client, { key, family, subFamily, reason, setBy }) {
  const { rows } = await client.query(
    `INSERT INTO outflow_override (line_key, family, sub_family, reason, set_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (line_key) DO UPDATE
       SET family = EXCLUDED.family, sub_family = EXCLUDED.sub_family, reason = EXCLUDED.reason,
           set_by = EXCLUDED.set_by, set_at = now()
     RETURNING *`,
    [key, family, subFamily, reason, setBy],
  );
  return rows[0];
}

const deleteOverride = (client, key) => client.query("DELETE FROM outflow_override WHERE line_key = $1", [key]);

/** Does this key name a line the report can show? A request line, or a retirement leg. */
async function lineExists(client, key) {
  const [kind, id] = String(key).split(":");
  if (kind === "line") {
    return (await client.query("SELECT 1 FROM cash_request_line WHERE cash_request_line_id = $1", [id])).rowCount > 0;
  }
  return (await client.query(
    "SELECT 1 FROM journal_line jl JOIN regie_retirement rr ON rr.entry_id = jl.entry_id WHERE jl.line_id = $1 AND jl.debit > 0",
    [id],
  )).rowCount > 0;
}

module.exports = {
  directPayments, linesOf, advanceLegs, unmatchedOutflows, loanPaymentsPlaced, waitingToBePaid,
  overrides, getOverride, upsertOverride, deleteOverride, lineExists,
};
