/**
 * WHAT A CLIENT'S TOTAL IS MADE OF (owner, 23/12/2026, QUO-02).
 *
 * A family prints as one line, also when it mixes our own fees with amounts
 * paid for the client. The two are still taxed and posted differently, so the
 * paper says beside its total what each comes to:
 *
 *   Services, taxed               our own services that carry VAT
 *   Services, no VAT              our own services that carry none (an export)
 *   VAT 19.25%                    one row for each rate charged
 *   Disbursement                  what we passed on
 *
 * "Disbursement", one word (owner and CEO, 27/12/2026, QUO-2). It was "Paid on
 * your behalf, no VAT", on two lines, which pushed its amount below the others.
 *
 * These are the figures the ledger posts for an invoice: class 7, the output
 * VAT and account 4731. They come from the document's own totals; the lines
 * only say how the services divide between taxed and not.
 *
 * Nothing beside a line, and no sentence under the total, says how a charge is
 * billed: the rows are plain (owner, 25/12/2026).
 *
 * One rule for the quotation, the invoice, the credit note and the client
 * portal, so no two of them can tell a client two different stories.
 */
"use strict";

const { vatRows, amountOf, rateOf, rateText } = require("./vat-amounts");

const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";
const isPassedOn = (l) => Boolean(l) && l.is_disbursement === true;

const SUBTOTAL = { en: "Subtotal", fr: "Total HT" };
const SERVICES = { en: "Services", fr: "Prestations" };
const TAXED = { en: "Services, taxed", fr: "Prestations taxées" };
const UNTAXED = { en: "Services, no VAT", fr: "Prestations sans TVA" };
const PASSED_ON = { en: "Disbursement", fr: "Débours" };
const taxedAt = (rate) => ({ en: `Services, taxed at ${rateText(rate, "en")}`, fr: `Prestations taxées à ${rateText(rate, "fr")}` });

/**
 * Our own services, one row for each way they are taxed, adding up to
 * `services`. Lines rounded one by one can end a unit or two away from it: the
 * largest row takes that. Anything more is a real disagreement, and one plain
 * row then says only what is certain.
 */
function serviceRows(ours, services, { decimals, vatTotal }) {
  const byRate = new Map();
  for (const l of ours) byRate.set(rateOf(l) || 0, (byRate.get(rateOf(l) || 0) || 0) + amountOf(l));
  const taxed = [...byRate].filter(([rate]) => rate > 0).sort((a, b) => b[0] - a[0]);
  // VAT is charged and no line says at what rate: nothing to divide by.
  if (!ours.length || (!taxed.length && Number(vatTotal) > 0)) return [{ label: SERVICES, amount: services }];
  const rows = taxed.map(([rate, amount]) => ({ label: taxed.length > 1 ? taxedAt(rate) : TAXED, amount }));
  if (byRate.has(0)) rows.push({ label: UNTAXED, amount: byRate.get(0) });
  const scale = 10 ** decimals;
  const units = rows.map((r) => Math.round(r.amount * scale));
  const gap = Math.round(services * scale) - units.reduce((n, u) => n + u, 0);
  if (Math.abs(gap) > ours.length) return [{ label: SERVICES, amount: services }];
  units[units.indexOf(Math.max(...units))] += gap;
  return rows.map((r, i) => ({ label: r.label, amount: units[i] / scale }));
}

/**
 * The rows above the grand total, `[{ label: { en, fr }, amount }]`, in the
 * order they add up to it. `services` is our own part, `passedOn` what was paid
 * for the client (worked out from the lines when the document has no figure for
 * it), `lines` the document's lines with their `vat` (vat-amounts.withVat). One
 * kind alone, taxed one way, needs no split: a subtotal and its VAT.
 */
function madeOf({ lines, services = 0, passedOn = null, vatTotal = 0, decimals = 2 }) {
  const list = (Array.isArray(lines) ? lines : []).filter(Boolean);
  const passed = list.filter(isPassedOn);
  const ours = list.filter((l) => !isPassedOn(l));
  const own = Number(services) || 0;
  const theirs = has(passedOn) ? Number(passedOn) : passed.reduce((n, l) => n + amountOf(l), 0);
  const vat = vatRows(list, vatTotal, { decimals });
  const split = own !== 0 || ours.length ? serviceRows(ours, own, { decimals, vatTotal }) : [];
  if (!theirs && !passed.length) return split.length > 1 ? [...split, ...vat] : [{ label: SUBTOTAL, amount: own }, ...vat];
  if (!split.length) return [{ label: SUBTOTAL, amount: theirs }, ...vat];
  return [...split, ...vat, { label: PASSED_ON, amount: theirs }];
}

module.exports = { madeOf };
