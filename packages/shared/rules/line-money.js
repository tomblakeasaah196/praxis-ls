"use strict";
/**
 * What one line of a quotation or an invoice bills, and what it costs us: one
 * arithmetic for the screens, the server, the ledger and the paper.
 *
 *   "Pass-through charges are billed at what we really pay, supplier VAT
 *    included, with no margin and no extra VAT on top." (owner, 22/12/2026)
 *
 * A charge paid for the client (`is_disbursement`) is therefore locked at cost
 * (QUO-04) and carries the supplier's VAT beside it, as an amount for the whole
 * line, exactly as the costing recorded it (QUO-05). A service carries none: its
 * VAT is ours and is added by its own code.
 *
 * Money is added up in integer cents, so a screen and the server never differ
 * by a rounding.
 */

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const cents = (v) => Math.round(num(v) * 100);
const round2 = (n) => Math.round(num(n) * 100) / 100;
const blank = (v) => v === undefined || v === null || v === "";
/** A line with no quantity stated is one of them; a blank box being typed in is none yet. */
const qtyOf = (l) => (l.qty === undefined || l.qty === null ? 1 : num(l.qty));

const isPassedOn = (l) => Boolean(l) && l.is_disbursement === true;

/** The supplier's VAT a passed-on charge carries. 0 on a service. */
const supplierVatOf = (l) => (isPassedOn(l) ? cents(l.supplier_vat_amount) / 100 : 0);

/** What the line bills, before our own VAT. */
const lineAmount = (l) => (Math.round(cents(l.unit_price) * qtyOf(l)) + cents(supplierVatOf(l))) / 100;

/** What the line costs us. The supplier's VAT on a passed-on charge is money we pay out like the rest. */
const lineCost = (l) => (Math.round(cents(l.unit_cost) * qtyOf(l)) + cents(supplierVatOf(l))) / 100;

/** The unit price a client reads: the whole amount, shared over the quantity. */
function unitBilled(l) {
  const vat = supplierVatOf(l);
  const qty = qtyOf(l);
  if (!vat || !(qty > 0)) return round2(l.unit_price);
  return round2(lineAmount(l) / qty);
}

/**
 * The rate a supplier's VAT was charged at: the amount over what it was charged
 * on. Null when there is none, or nothing under it. A screen keeps it while a
 * figure is typed, so a box emptied to be typed again does not lose the VAT.
 */
function supplierVatRate(l) {
  const net = qtyOf(l) * num(l.unit_cost);
  return !blank(l.supplier_vat_amount) && net > 0 ? num(l.supplier_vat_amount) / net : null;
}

/** The supplier's VAT at that rate, on another quantity or unit cost. */
const supplierVatAt = (rate, l) => round2(rate * qtyOf(l) * num(l.unit_cost));

/** True when a passed-on charge states a price that is not its cost. */
function pricedOffCost(l) {
  if (!isPassedOn(l) || blank(l.unit_cost) || blank(l.unit_price)) return false;
  return cents(l.unit_cost) !== cents(l.unit_price);
}

/** A passed-on charge at cost: its cost as typed, or its price when only that was given. Any other line as it is. */
function atCost(l) {
  if (!isPassedOn(l)) return l;
  const cost = round2(blank(l.unit_cost) ? l.unit_price : l.unit_cost);
  return { ...l, unit_cost: cost, unit_price: cost };
}

/** Costs of our own, and money we lodge as a deposit: what we pay to do the work. */
const OWN_NATURES = Object.freeze(["EXPENSE", "ASSET"]);

/**
 * A charge no client is ever billed: nature first, tick second (owner,
 * 23/12/2026, E2E-75). An own cost or a deposit never is, whatever its tick; a
 * service or a charge passed on is, unless Billable is off in the Financial
 * Dictionary. `item` is the catalogue row. A line typed freely has none, and is
 * billed.
 */
function neverBilled(item) {
  if (!item) return false;
  const direction = String(item.direction || "").toUpperCase();
  if (OWN_NATURES.includes(direction) && item.is_disbursement !== true) return true;
  return item.is_billable === false;
}

exports.OWN_NATURES = OWN_NATURES;
exports.supplierVatOf = supplierVatOf;
exports.lineAmount = lineAmount;
exports.lineCost = lineCost;
exports.unitBilled = unitBilled;
exports.supplierVatRate = supplierVatRate;
exports.supplierVatAt = supplierVatAt;
exports.pricedOffCost = pricedOffCost;
exports.atCost = atCost;
exports.neverBilled = neverBilled;
