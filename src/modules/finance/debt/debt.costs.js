/**
 * What a loan costs, on the operations files its money went to (BIL-11).
 *
 * Each file carries the interest and the fees in proportion to the part of the
 * loan it used; what no file used stays a cost of the company (owner,
 * 28/12/2026). It is one line of the file's costs for each month and each fee,
 * which the file's page, its reconciliation and the profit of a file all read.
 * The client is never billed for it.
 *
 * Every line is worked out again from the loan and set right by the difference,
 * so sharing twice adds nothing and a share changed later moves what was shared.
 */
"use strict";

const { loan: rules } = require("@praxis/shared");
const repo = require("./debt.repo");
const fx = require("../../../shared/finance/foreign-currency");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { FINANCING_CATEGORY, FINANCING_REVERSAL_CATEGORY } = require("../../../shared/finance/cost-entry-sql");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;

/** What a charge took out of the company, in francs, at the rate of the day it is booked. */
const francsOf = async (client, loan, c) => {
  const francs = await fx.inFrancs(client, Math.abs(Number(c.amount)), loan.currency, c.booked_on || c.charged_on);
  return Number(c.amount) < 0 ? -francs : francs;
};

/**
 * Set the files' costs to what they should be. `uses` empty takes everything
 * back. Money we lend costs us nothing: only what we borrow is shared.
 */
async function share(client, loan, { uses = null, actor = {} } = {}) {
  if (loan.direction === "LENT") return 0;
  const files = uses || await repo.files(client, loan.debt_engagement_id);
  const booked = (await repo.charges(client, loan.debt_engagement_id)).filter((c) => c.entry_id);
  const there = await repo.costsOf(client, booked.map((c) => c.debt_charge_id));
  if (!files.length && !there.length) return 0;

  const { recordCostInner } = require("../../costing/cost_tracking/cost_tracking.service");
  const decimals = await decimalsOf(client, fx.BASE);
  let written = 0;
  for (const c of booked) {
    const francs = await francsOf(client, loan, c);
    const parts = new Map(files.length
      ? rules.shareByUse(Math.abs(francs), files, Number(loan.principal), decimals).files.map((f) => [f.dossier_id, francs < 0 ? -f.amount : f.amount])
      : []);
    const has = there.filter((x) => x.debt_charge_id === c.debt_charge_id);
    for (const h of has) if (!parts.has(h.dossier_id)) parts.set(h.dossier_id, 0);
    for (const [dossierId, amount] of parts) {
      const now = has.find((x) => x.dossier_id === dossierId);
      const gap = clean(amount - (now ? Number(now.amount) : 0));
      if (Math.abs(gap) < 0.005) continue;
      await recordCostInner(client, {
        dossierId, amount: Math.abs(gap), category: gap > 0 ? FINANCING_CATEGORY : FINANCING_REVERSAL_CATEGORY,
        sourceRef: `debt_charge:${c.debt_charge_id}:${dossierId}:${(now ? now.n : 0) + 1}`,
        sourceDocRef: loan.doc_number, spentOn: c.charged_on, costingLineId: now ? now.costing_line_id : null, proofOwedBy: null, actor,
      });
      written += 1;
    }
  }
  return written;
}

module.exports = { share };
