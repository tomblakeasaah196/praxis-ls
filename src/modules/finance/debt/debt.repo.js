/** Debt repository (MOD-53). Engagements + repayments. All SQL lives here. */
"use strict";
const { insertOne, getById, page, updateOne } = require("../../../shared/db/query-helpers");

const insertEngagement = (client, data) => insertOne(client, "debt_engagement", data);
const getEngagement = (client, id) => getById(client, "debt_engagement", "debt_engagement_id", id);
const insertRepayment = (client, data) => insertOne(client, "debt_repayment", data);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return getEngagement(client, id);
  return updateOne(client, "debt_engagement", "debt_engagement_id", id, fields, "*", null);
}
/** The entry that brought the loan in. Null when one did already, unless it was reversed since. */
async function markDrawn(client, id, entryId) {
  const { rows } = await client.query(
    `UPDATE debt_engagement e SET drawdown_entry_id = $2
      WHERE e.debt_engagement_id = $1
        AND (e.drawdown_entry_id IS NULL
             OR EXISTS (SELECT 1 FROM journal_entry r WHERE r.corrects_entry_id = e.drawdown_entry_id))
      RETURNING *`,
    [id, entryId],
  );
  return rows[0] || null;
}
async function listRepayments(client, id) {
  const { rows } = await client.query("SELECT * FROM debt_repayment WHERE debt_engagement_id = $1 ORDER BY paid_on", [id]);
  return rows;
}
async function repaidTotals(client, id) {
  const { rows } = await client.query("SELECT COALESCE(SUM(principal_part),0) AS principal, COALESCE(SUM(interest_part),0) AS interest FROM debt_repayment WHERE debt_engagement_id = $1", [id]);
  return { principal: Number(rows[0].principal), interest: Number(rows[0].interest) };
}
async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.status) { params.push(q.status); wh.push("status = $" + params.length); }
  if (q.dossier_id) { params.push(q.dossier_id); wh.push("dossier_id = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query("SELECT * FROM debt_engagement " + where + " ORDER BY created_at DESC LIMIT $1 OFFSET $2", params);
  return rows;
}
async function remove(client, id) {
  const { rowCount } = await client.query("DELETE FROM debt_engagement WHERE debt_engagement_id = $1", [id]);
  return rowCount > 0;
}
/** Every active loan with the principal repaid so far, for the KPIs. */
async function activeWithRepaid(client) {
  const { rows } = await client.query(
    `SELECT e.*, COALESCE(r.principal, 0)::numeric AS repaid_principal
       FROM debt_engagement e
       LEFT JOIN (SELECT debt_engagement_id, SUM(principal_part) AS principal
                    FROM debt_repayment GROUP BY debt_engagement_id) r
         ON r.debt_engagement_id = e.debt_engagement_id
      WHERE e.status = 'ACTIVE'`,
  );
  return rows;
}

/**
 * Loans the company granted (SYSCOHADA 27, prêts et créances), as the ledger
 * holds them: validated debits less credits, in the base currency.
 */
async function lentBalance(client) {
  const { rows: [r] } = await client.query(
    `SELECT COALESCE(SUM(jl.debit_base - jl.credit_base), 0)::numeric AS v
       FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id
      WHERE je.status = 'validated' AND jl.account_code LIKE '27%'`,
  );
  return Number(r.v);
}

/** Loan instalments asked for and not yet approved (TRX-33): count and base value. */
async function repaymentsAwaitingApproval(client) {
  const { rows: [r] } = await client.query(
    `SELECT COUNT(*)::int AS n,
            COALESCE(SUM(amount * COALESCE(exchange_rate_to_xaf, 1)), 0)::numeric AS v
       FROM cash_request
      WHERE source_kind = 'LOAN_REPAYMENT' AND status IN ('SUBMITTED', 'VALIDATED')`,
  );
  return { count: r.n, amount: Number(r.v) };
}

module.exports = {
  insertEngagement, getEngagement, markDrawn, insertRepayment, update, remove, listRepayments, repaidTotals, list,
  activeWithRepaid, lentBalance, repaymentsAwaitingApproval,
};
