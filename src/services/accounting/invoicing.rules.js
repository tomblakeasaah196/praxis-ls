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

/** The order money pays in: what carries no VAT first (KB §8.1). */
const PARTS = ["disbursement", "service"];

/**
 * What a deposit pays for on its file (BIL-03, KB §8.1): the disbursements still
 * to bill first, which carry no VAT, then the services with theirs. What is
 * beyond the file's quotations pays for nothing yet, and no VAT is counted on it.
 *
 *   offers  the accepted quotations of the file, the one the deposit is on first,
 *           then the others in the order its money goes on to them. Each one:
 *     quoted  { disbursement, services: [{ ttc, vat, ...its VAT code }] }
 *     billed  { disbursement, service }   what its invoices already charge
 *     held    { service, rest }           the deposits on it no invoice took yet
 *   share   { disbursement, service }     what its deposit invoice says it is for:
 *           that is paid first, so deposits paid in another order than they were
 *           asked for each pay for their own part (INV-44)
 *
 * Every `service` has its VAT in it. Returns { disbursement, service, beyond },
 * which add up to `amount`, and { vat, vats: [{ ...its VAT code, amount }] }.
 */
function coverOf(amount, { offers, share = null }, decimals) {
  const open = offers.map(({ quoted, billed, held }) => {
    const services = sumOf(quoted.services.map((s) => s.ttc), decimals);
    return {
      quoted, held, services,
      disbursement: Math.max(round(quoted.disbursement - billed.disbursement, decimals), 0),
      service: Math.max(round(services - billed.service, decimals), 0),
    };
  });
  /** Pays these parts of an offer out of `money`, and answers what is left of it. */
  const pay = (offer, money, parts, atMost = null) => parts.reduce((left, part) => {
    const n = Math.max(Math.min(left, offer[part], atMost ? atMost[part] : left), 0);
    offer[part] = round(offer[part] - n, decimals);
    return round(left - n, decimals);
  }, money);
  // The deposits held already: each on its own offer, and what that has no room for on the others.
  const place = (what, parts) => {
    const over = sumOf(open.map((o) => pay(o, o.held[what], parts)), decimals);
    open.reduce((left, o) => pay(o, left, parts), over);
  };
  place("service", ["service"]);
  place("rest", PARTS);

  const before = open.map(({ disbursement, service }) => ({ disbursement, service }));
  const own = share && open.length ? pay(open[0], amount, PARTS, share) : amount;
  const beyond = open.reduce((left, o) => pay(o, left, PARTS), own);
  const paid = (part) => sumOf(open.map((o, i) => round(before[i][part] - o[part], decimals)), decimals);
  const vats = new Map();
  open.forEach(({ quoted, services, service }, i) => {
    for (const { tax_code_id, account_code, vat } of quoted.services) {
      const n = vatBetween({ vat, whole: services, from: services - before[i].service, to: services - service }, decimals);
      const same = vats.get(tax_code_id) || { tax_code_id, account_code, amount: 0 };
      if (n > 0) vats.set(tax_code_id, { ...same, amount: round(same.amount + n, decimals) });
    }
  });
  return {
    disbursement: paid("disbursement"), service: paid("service"), beyond,
    vat: sumOf([...vats.values()].map((v) => v.amount), decimals), vats: [...vats.values()],
  };
}

module.exports = { computeTotals, applyAdvances, coverOf, vatBetween, serviceGone, amountOf };
