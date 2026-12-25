/**
 * VAT ON A PRINTED LINE IS AN AMOUNT, ALWAYS (owner, 23/12/2026: "TVA column
 * should show amount not rate ... It should always show the amount").
 *
 * One rule for every document whose table has a VAT column:
 *
 *   the cell    the line's own VAT in money: 0 on a charge passed on at cost
 *               and on a line at 0 %, never a rate, a word or a blank
 *   the column  adds up to the VAT printed under it. That total is worked out
 *               on the whole document, so lines rounded one by one can end a
 *               franc or two away from it; the lines rounded the furthest take
 *               the difference
 *   the rate    said once, beside the total ("VAT 19.25%"), because an invoice
 *               has to state it; one row for each rate when there are several
 *
 * A document that does not know each line's VAT (a purchase request records
 * none, a supplier's invoice may carry only its total) prints no VAT column
 * rather than one of empty cells: `withVat` then answers null.
 *
 * Nothing here reaches the signed record. A line's `tax` and `tax_rate` stay
 * as the loader wrote them; the amount travels beside them as `vat`.
 */
"use strict";

const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";

/** The rate a line is taxed at: `tax_rate` when the loader gave the true one, else `tax`; null when it has none. */
function rateOf(l) {
  if (!l || l.is_disbursement === true) return null;
  const rate = l.tax_rate !== undefined ? l.tax_rate : l.tax;
  return has(rate) && Number.isFinite(Number(rate)) ? Number(rate) : null;
}

/** What a line comes to before VAT. */
const amountOf = (l) => (has(l.amount) ? Number(l.amount) : Number(l.qty || 1) * Number(l.unit || 0));

/**
 * `exact` amounts as they print: each rounded to the currency's `decimals`,
 * and together equal to `total`. Only a rounding difference is shared out, at
 * most one unit a line; anything larger is a real disagreement, and hiding it
 * in the lines would be worse than showing it.
 */
function addUp(exact, total, decimals = 2) {
  const scale = 10 ** decimals;
  const want = exact.map((n) => (Number(n) || 0) * scale);
  const units = want.map((n) => Math.round(n));
  if (has(total)) {
    const taxed = want.map((_n, i) => i).filter((i) => want[i] !== 0);
    const gap = Math.round(Number(total) * scale) - units.reduce((sum, u) => sum + u, 0);
    if (gap !== 0 && Math.abs(gap) <= taxed.length) {
      const step = Math.sign(gap);
      const left = (i) => step * (want[i] - units[i]);
      taxed.sort((a, b) => left(b) - left(a) || a - b).slice(0, Math.abs(gap)).forEach((i) => { units[i] += step; });
    }
  }
  return units.map((u) => u / scale);
}

/** Does this document say what each line's VAT is? No VAT in all is an answer too. */
const isKnown = (lines, total) => (has(total) && Number(total) === 0)
  || lines.some((l) => l && (l.is_disbursement === true || l.tax_rate !== undefined || l.tax !== undefined || has(l.vat_amount)));

/**
 * The lines with their VAT in money beside them (`vat`), or null when the
 * document does not know it. `total` is the VAT total printed under the column.
 * A line that was written with its VAT (`vat_amount`, a supplier's bill) keeps
 * it: the rate would only guess at it.
 */
function withVat(lines, { total = null, decimals = 2 } = {}) {
  const list = (Array.isArray(lines) ? lines : []).filter(Boolean);
  if (!isKnown(list, total)) return null;
  const vat = addUp(list.map((l) => (has(l.vat_amount) ? Number(l.vat_amount) : (amountOf(l) * (rateOf(l) || 0)) / 100)), total, decimals);
  return list.map((l, i) => ({ ...l, vat: vat[i] }));
}

/** A rate as it reads in a label, a no-break space before the French sign. */
const rateText = (rate, lang) => (lang === "fr" ? `${String(rate).replace(".", ",")}\u00a0%` : `${rate}%`);

const vatLabel = (rate) => (rate === null
  ? { fr: "TVA", en: "VAT" }
  : { fr: `TVA ${rateText(rate, "fr")}`, en: `VAT ${rateText(rate, "en")}` });

/**
 * The VAT rows of the totals: `[{ label: { fr, en }, amount }]`, one per rate
 * charged. Plain "VAT" when no line names a rate. `lines` come from `withVat`.
 */
function vatRows(lines, total, { decimals = 2 } = {}) {
  const byRate = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    const rate = rateOf(l);
    if (rate !== null) byRate.set(rate, (byRate.get(rate) || 0) + (Number(l.vat) || 0));
  }
  const all = Number(total) || 0;
  const charged = [...byRate].filter(([rate]) => rate > 0).sort((a, b) => b[0] - a[0]);
  if (charged.length > 1) {
    const units = (n) => Math.round(n * 10 ** decimals);
    const sum = charged.reduce((n, [, amount]) => n + amount, 0);
    // Rows that do not make the total say nothing true: one row then, and no rate.
    if (units(sum) !== units(all)) return [{ label: vatLabel(null), amount: all }];
    return charged.map(([rate, amount]) => ({ label: vatLabel(rate), amount: units(amount) / 10 ** decimals }));
  }
  const only = charged.length ? charged[0][0] : byRate.size === 1 ? 0 : null;
  return [{ label: vatLabel(only), amount: all }];
}

module.exports = { withVat, vatRows, addUp, amountOf, rateOf, rateText };
