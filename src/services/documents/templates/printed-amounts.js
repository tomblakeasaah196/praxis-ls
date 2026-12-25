/**
 * THE AMOUNTS A PAPER PRINTS ADD UP AS THEY ARE READ (review of 25/12/2026).
 *
 * An amount is whole in its currency from the moment it is worked out (E2E-83,
 * packages/shared/rules/rounding.js), so a document made since then adds up by
 * itself and nothing here changes it. One recorded with parts of a franc before
 * that did not: lines such as 149,062.50, each printed to the nearest franc,
 * came to one franc more than the total under them.
 *
 * The total is what was billed, what the books hold and what is written in
 * words: it prints as it stands. Its parts (what was paid for the client, our
 * services, the VAT) are made to reach it, then the rows a reader sees to reach
 * those parts: one unit a row at most, the row rounded the furthest first
 * (vat-amounts.addUp). A larger gap is a real disagreement, and stays to be seen.
 *
 * Only the page reads these figures. The record keeps its own, and so does what
 * a signature covers.
 */
"use strict";

const { addUp, amountOf } = require("./vat-amounts");

const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";

/**
 * What the total is made of, whole in the currency (its `decimals`) and adding
 * up to it: `passedOn`, `services`, `vat`, and `ht`, the first two together,
 * which is what the rows come to. `passedOn` is worked out from the lines when
 * the document has no figure for it; any other it does not have stays null.
 */
function partsOf(lines, { services = null, passedOn = null, vat = null, total = null } = {}, decimals = 2) {
  const theirs = has(passedOn) ? passedOn
    : (Array.isArray(lines) ? lines : []).reduce((n, l) => (l && l.is_disbursement === true ? n + amountOf(l) : n), 0);
  const split = has(services);
  const [forClient, ours, tax] = addUp([theirs, services, vat], split ? total : null, decimals);
  return {
    passedOn: forClient, services: split ? ours : null, ht: split ? forClient + ours : null,
    vat: has(vat) ? tax : null, total: has(total) ? addUp([total], null, decimals)[0] : null,
  };
}

/** The rows, each with the amount it prints, together reaching `ht`. One of a thing costs what its row comes to. */
function rowsReaching(rows, ht, decimals = 2) {
  const list = (Array.isArray(rows) ? rows : []).filter(Boolean);
  const amounts = addUp(list.map(amountOf), ht, decimals);
  return list.map((r, i) => ({ ...r, amount: amounts[i], ...(has(r.unit) && Number(r.qty) === 1 ? { unit: amounts[i] } : {}) }));
}

/**
 * What comes off a total (a tax withheld, an advance), so that the page makes
 * one subtraction: the total and what is `left` print as they stand, the second
 * being what is paid and written in words, and `offs` reach what is between them.
 */
function takenOff(total, offs, left, decimals = 2) {
  const [from, to] = [total, left].map((v) => addUp([v], null, decimals)[0]);
  return addUp(offs, from - to, decimals);
}

module.exports = { partsOf, rowsReaching, takenOff };
