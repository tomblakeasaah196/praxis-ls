/**
 * How far below zero a bank account may go: the overdraft its bank agreed and
 * somebody here approved (Financing, BIL-11), while it runs. Every check that
 * an account holds enough before money leaves it adds this, so an agreed
 * overdraft can be used and one that ended cannot.
 */
"use strict";

const LIMITS = `SELECT e.treasury_account_id, SUM(e.principal) AS agreed
    FROM debt_engagement e JOIN treasury_account t ON t.treasury_account_id = e.treasury_account_id AND t.currency = e.currency
   WHERE e.facility = 'OVERDRAFT' AND e.direction = 'BORROWED' AND e.status = 'ACTIVE'
     AND e.started_on <= COALESCE($1::date, (SELECT company_today())) AND (e.due_on IS NULL OR e.due_on >= COALESCE($1::date, (SELECT company_today())))`;

/** Of one account, on the day the money leaves it: 0 when it has none. */
async function overdraftLimit(client, treasuryAccountId, on = null) {
  const { rows } = await client.query(`${LIMITS} AND e.treasury_account_id = $2 GROUP BY 1`, [on, treasuryAccountId]);
  return Number((rows && rows[0] && rows[0].agreed) || 0);
}

/** Of every account that has one today. */
async function overdraftLimits(client) {
  const { rows } = await client.query(`${LIMITS} GROUP BY 1`, [null]);
  return new Map((rows || []).map((r) => [r.treasury_account_id, Number(r.agreed || 0)]));
}

module.exports = { overdraftLimit, overdraftLimits };
