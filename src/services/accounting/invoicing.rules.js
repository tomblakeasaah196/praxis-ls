/**
 * Pure invoicing math (KB §7/§8.3) — no DB, unit-testable.
 *  - computeTotals: split resolved lines into service HT / débours / VAT / TTC,
 *    each whole in the document's currency and its VAT worked out line by line.
 *  - applyAdvances: FIFO-allocate a client's advances against a TTC total,
 *    returning what to clear (Dr their advance account / Cr their own account)
 *    and the net still due.
 *  - coverOf: what a deposit pays for, and the VAT in it.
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

/** The part of a deposit's services no longer in it: taken by invoices, or given back to the client. */
const serviceGone = (adv) => Number(adv.service_applied || 0) + Number(adv.service_refunded || 0);

/**
 * Allocate advances (each { advance_id, amount, applied_amount, refunded }) against
 * a TTC total, oldest first. Returns { applied_total, net_due, allocations }.
 *
 * A deposit that counted VAT says which part of it pays for services
 * (`service_amount`, `service_applied`, 15975, `service_refunded`). That part pays the services of
 * the invoice and the rest its `disbursement`, before either pays for the other,
 * so the VAT already declared comes off the invoice that charges it. Such an
 * allocation says its own `service_amount`. Without one, this is oldest first
 * and nothing else.
 */
function applyAdvances(totalTtc, advances = [], { disbursement = 0 } = {}) {
  const total = toCents(totalTtc);
  const pools = advances.map((adv) => {
    const left = Math.max(toCents(adv.amount) - toCents(adv.applied_amount || 0) - toCents(adv.refunded || 0), 0);
    const service = Math.min(Math.max(toCents(adv.service_amount || 0) - toCents(serviceGone(adv)), 0), left);
    return { advance_id: adv.advance_id, left: { service, rest: left - service }, taken: { service: 0, rest: 0 } };
  });
  const take = (part, need) => {
    let open = need;
    for (const pool of pools) {
      const n = Math.min(pool.left[part], open);
      pool.left[part] -= n;
      pool.taken[part] += n;
      open -= n;
    }
    return open;
  };
  const passedOn = Math.min(toCents(disbursement), total);
  const open = { rest: take("rest", passedOn), service: take("service", total - passedOn) };
  const netDue = take("rest", open.service) + take("service", open.rest);
  const allocations = pools
    .filter(({ taken }) => taken.service + taken.rest > 0)
    .map(({ advance_id: id, taken }) => ({
      advance_id: id, amount: major(taken.service + taken.rest),
      ...(taken.service > 0 ? { service_amount: major(taken.service) } : {}),
    }));
  return { applied_total: major(total - netDue), net_due: major(netDue), allocations };
}

/**
 * The VAT that lies between two points of a services amount that has it in it:
 * `vat` in the whole, whole in the currency at each point. Taking the difference
 * makes the parts add up to `vat` exactly, however many there are.
 */
function vatBetween({ vat, whole, from, to }, decimals) {
  const upTo = (part) => (whole > 0 ? round((vat * Math.min(part, whole)) / whole, decimals) : 0);
  return round(upTo(to) - upTo(from), decimals);
}

/**
 * What a deposit pays for on its file (BIL-03, KB §8.1): the disbursements still
 * to bill first, which carry no VAT, then the services with theirs. What is
 * beyond the quotation pays for nothing yet, and no VAT is counted on it.
 *
 *   quoted  { disbursement, services: [{ ttc, vat, ...its VAT code }] }
 *   billed  { disbursement, service }   what the file's invoices already charge
 *   held    { service, rest }           the deposits no invoice took off yet
 *
 * Every `service` has its VAT in it. Returns { disbursement, service, beyond },
 * which add up to `amount`, and { vat, vats: [{ ...its VAT code, amount }] }.
 */
function coverOf(amount, { quoted, billed, held }, decimals) {
  const services = sumOf(quoted.services.map((s) => s.ttc), decimals);
  const open = Math.max(round(quoted.disbursement - billed.disbursement, decimals), 0);
  // What earlier deposits hold beyond the disbursements already pays for services.
  const beforehand = round(billed.service + held.service + Math.max(held.rest - open, 0), decimals);
  const from = Math.min(beforehand, services);
  const disbursement = Math.min(amount, Math.max(round(open - held.rest, decimals), 0));
  const service = Math.min(round(amount - disbursement, decimals), round(services - from, decimals));
  const vats = quoted.services
    .map(({ ttc: _ttc, vat, ...code }) => ({ ...code, amount: vatBetween({ vat, whole: services, from, to: from + service }, decimals) }))
    .filter((v) => v.amount > 0);
  return {
    disbursement, service, beyond: round(amount - disbursement - service, decimals),
    vat: sumOf(vats.map((v) => v.amount), decimals), vats,
  };
}

module.exports = { computeTotals, applyAdvances, coverOf, vatBetween, serviceGone, amountOf };
