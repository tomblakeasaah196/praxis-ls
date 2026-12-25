/**
 * Pure invoicing math (KB §7/§8.3) — no DB, unit-testable.
 *  - computeTotals: split resolved lines into service HT / débours / VAT / TTC,
 *    each whole in the document's currency and its VAT worked out line by line.
 *  - applyAdvances: FIFO-allocate a client's advances against a TTC total,
 *    returning what to clear (Dr their advance account / Cr their own account)
 *    and the net still due.
 * The GL postings themselves go through determination + the ledger engine.
 */
"use strict";

const { rounding: { round, percentOf, sumOf, units } } = require("@praxis/shared");
const { AppError } = require("../../utils/errors");

/** An amount of a document, whole in its currency. Never negative: a credit note posts the reverse of a positive one. */
function amountOf(v, decimals) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new AppError("INVALID_AMOUNT", "amount must be a non-negative number", 422);
  return round(n, decimals);
}

/** resolvedLines[]: { amount, isDisbursement?, taxRate? }  (taxRate = percent). `decimals` is the currency's. */
function computeTotals(resolvedLines, decimals) {
  if (!Array.isArray(resolvedLines) || resolvedLines.length === 0) {
    throw new AppError("NO_LINES", "at least one line is required", 422);
  }
  const services = [];
  const passedOn = [];
  const vat = [];
  for (const ln of resolvedLines) {
    const ht = amountOf(ln.amount, decimals);
    (ln.isDisbursement ? passedOn : services).push(ht);
    if (!ln.isDisbursement && ln.taxRate) vat.push(percentOf(ht, ln.taxRate, decimals));
  }
  return {
    service_ht: sumOf(services, decimals),
    disbursement_total: sumOf(passedOn, decimals),
    vat_total: sumOf(vat, decimals),
    total_ttc: sumOf([...services, ...passedOn, ...vat], decimals),
  };
}

/** The ledger keeps two decimals, so an advance recorded before amounts were whole is still used up to its last cent. */
const toCents = (v) => units(amountOf(v, 2), 2);
const major = (cents) => cents / 100;

/**
 * Allocate advances (each { advance_id, amount, applied_amount }) against a TTC
 * total, oldest first. Returns { applied_total, net_due, allocations }.
 */
function applyAdvances(totalTtc, advances = []) {
  let remaining = toCents(totalTtc);
  const allocations = [];
  let appliedCents = 0;
  for (const adv of advances) {
    if (remaining <= 0) break;
    const available = toCents(adv.amount) - toCents(adv.applied_amount || 0);
    if (available <= 0) continue;
    const take = Math.min(available, remaining);
    allocations.push({ advance_id: adv.advance_id, amount: major(take) });
    appliedCents += take;
    remaining -= take;
  }
  return { applied_total: major(appliedCents), net_due: major(remaining), allocations };
}

module.exports = { computeTotals, applyAdvances, amountOf };
