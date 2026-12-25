/**
 * Supplier invoice (MOD-61) — pure three-way-match + posting maths (KB §8.5).
 * Match reconciles PR↔PO↔GRN↔invoice: a GRN must exist, the invoiced amount must
 * agree with the PO within tolerance, quantities must not be over-invoiced, and
 * the PO/invoice currencies must agree. Posting lines are built here so they
 * are unit-testable and always balance.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(n * 100) / 100;
const cents = (v) => Math.round(Number(v || 0) * 100);
const has = (v) => v !== null && v !== undefined && v !== "";
/** What a line comes to before VAT, in what the bill's currency has. */
const lineHt = (l, decimals) => round(Number(l.unit_price || 0) * Number(l.qty || 1), decimals);
const pct = (a, b) => (b > 0 ? round2((Math.abs(a - b) / b) * 100) : (a > 0 ? 100 : 0));

/**
 * matchThreeWay({ poTotal, invoiceTotalHt, grnExists, tolerancePercent,
 *                 prTotal, poLines, grnLines, invoiceLines, poCurrency,
 *                 invoiceCurrency }).
 *
 * The amount check is the original two-way match. The rest make it a real
 * PR↔PO↔GRN↔invoice reconciliation (analysis doc §6.6):
 *
 *   · PR vs PO — when the request's estimated total is known, it must agree
 *     with the PO within tolerance (both are HT line sums).
 *   · quantities — per dictionary item: Σ GRN received must not exceed PO
 *     ordered (a receipt over the order), and the invoiced qty must not exceed
 *     Σ received (billing for goods that never arrived).
 *   · currency — a PO in XAF billed in EUR cannot match by amount alone; the
 *     currencies must be equal (or the PO must have none, defaulting XAF).
 */
function matchThreeWay({
  poTotal, invoiceTotalHt, grnExists, tolerancePercent = 0,
  prTotal = null, poLines = [], grnLines = [], invoiceLines = [],
  poCurrency = null, invoiceCurrency = null,
}) {
  const reasons = [];
  if (!grnExists) reasons.push("no goods-received note for this PO");

  const po = cents(poTotal);
  const inv = cents(invoiceTotalHt);
  const variancePct = pct(inv, po);
  if (variancePct > Number(tolerancePercent)) reasons.push(`amount variance ${variancePct}% exceeds tolerance ${tolerancePercent}%`);

  if (prTotal !== null && prTotal !== undefined && cents(prTotal) > 0) {
    const prVariance = pct(cents(prTotal), po);
    if (prVariance > Number(tolerancePercent)) {
      reasons.push(`purchase-request total ${round2(cents(prTotal) / 100)} differs from PO total ${round2(po / 100)} (${prVariance}%)`);
    }
  }

  // ── quantities, per dictionary item ─────────────────────────────────────
  const sumQty = (rows) => {
    const m = new Map();
    (rows || []).forEach((l) => {
      const id = l.dictionary_item_id || l.label || "?";
      m.set(id, (m.get(id) || 0) + Number(l.qty || l.received || 0));
    });
    return m;
  };
  const ordered = sumQty(poLines);
  const received = sumQty(grnLines);
  const invoiced = sumQty(invoiceLines);
  const itemLabel = (id) => {
    const hit = [...(poLines || []), ...(grnLines || []), ...(invoiceLines || [])].find((l) => (l.dictionary_item_id || l.label) === id);
    return (hit && (hit.label || hit.dictionary_item_id)) || id;
  };
  for (const [id, qty] of received) {
    const ord = ordered.get(id) || 0;
    if (qty > ord + 1e-9) reasons.push(`over-received: ${itemLabel(id)} (received ${qty} of ordered ${ord})`);
  }
  for (const [id, qty] of invoiced) {
    const rec = received.get(id) || 0;
    if (qty > rec + 1e-9) reasons.push(`invoiced qty ${qty} exceeds received ${rec} for ${itemLabel(id)}`);
  }

  // ── currency ────────────────────────────────────────────────────────────
  const poCcy = (poCurrency || "XAF").toUpperCase();
  const invCcy = (invoiceCurrency || "XAF").toUpperCase();
  if (poCcy !== invCcy) reasons.push(`currency mismatch (PO in ${poCcy}, invoice in ${invCcy})`);

  return {
    matched: reasons.length === 0,
    variance_percent: variancePct,
    po_total: round2(po / 100),
    invoice_total_ht: round2(inv / 100),
    reasons,
  };
}

/**
 * The status an invoice is in once `paid` of `ttc` has been paid — DERIVED,
 * never set by hand, so the state and the payment rows can never disagree
 * (same rule as cash_request.disbursementState, 10719). Over-payment is
 * refused: the money has left the bank before this runs.
 */
function payState(totalTtc, paid) {
  const ttc = round2(Number(totalTtc || 0));
  const out = round2(Number(paid || 0));
  if (out > ttc) {
    throw new AppError("OVER_PAID", `Payments total ${out} against an invoice of ${ttc}: ${round2(out - ttc)} more than it owes`, 422);
  }
  if (out <= 0) return "POSTED_LOCKED";
  return out >= ttc ? "PAID" : "POSTED_LOCKED";
}

/**
 * What the supplier is paid: the total less the tax withheld from it, which is
 * owed to the tax authority instead. Exactly what `buildPostingLines` credits
 * them, so their account closes when it is paid (supplierNetSql is the same rule
 * for the readers that sum it).
 */
const netPayable = (si) => round2(Number(si.amount_ttc || 0) - Number(si.wht_total || 0));

/**
 * The VAT of each line: as written on the lines (15781), else the bill's one
 * total shared by what each line comes to before VAT, the last one taking the
 * rounding.
 */
function vatByLine(lines, vatTotal, decimals) {
  if (lines.some((l) => has(l.vat_amount))) return lines.map((l) => round(l.vat_amount, decimals));
  let left = round(vatTotal, decimals);
  let over = lines.reduce((sum, l) => sum + lineHt(l, decimals), 0);
  return lines.map((l) => {
    const share = over > 0 ? round((left * lineHt(l, decimals)) / over, decimals) : 0;
    left = round2(left - share);
    over = round2(over - lineHt(l, decimals));
    return share;
  });
}

/**
 * The VAT of the whole bill: the sum of its lines' when they carry it, else the
 * total as typed. One that says both, and not the same, is refused: nobody can
 * tell which of the two the supplier printed.
 */
function billVat(lines, vatTotal, decimals) {
  if (!lines.some((l) => has(l.vat_amount))) return round(vatTotal, decimals);
  const sum = round2(vatByLine(lines, 0, decimals).reduce((a, b) => a + b, 0));
  // As the lines add up, or as they were sent: a caller that totals its cents says the same thing.
  const sent = lines.reduce((a, l) => a + Number(l.vat_amount || 0), 0);
  if (has(vatTotal) && round(vatTotal, decimals) !== sum && Math.abs(Number(vatTotal) - sent) > 0.005) {
    throw new AppError("VAT_TOTAL_MISMATCH", `The VAT of the lines comes to ${sum}, and the bill's VAT is given as ${round2(Number(vatTotal))}. Correct one of them.`, 422, { vat_total: ["does not match the lines"] });
  }
  return sum;
}

/**
 * buildPostingLines({ lines, vatTotal, whtTotal, dossierId, supplierAccount, vatAccounts, whtAccount, disbursementAccount, decimals })
 * → balanced legs: Dr each line's account, Dr the VAT we deduct; Cr the supplier
 * (net of the tax withheld), Cr the tax withheld. With them, the bill's totals as
 * posted: each amount is rounded once, so they are the sum of the legs.
 *
 * lines = [{ expense_account, qty, unit_price, vat_amount }]. `supplierAccount`
 * is the supplier's own account, never the general one (E2E-77). `vatAccounts`
 * is where each line's VAT is deducted (shared/finance/input-vat), one per line.
 *
 * The VAT on a line paid for the client (`disbursementAccount`, 4731) is not
 * ours to deduct: it stays with the charge, and the client is billed both.
 */
function buildPostingLines({ lines, vatTotal = 0, whtTotal = 0, dossierId = null, supplierAccount, vatAccounts = [], whtAccount, disbursementAccount = null, decimals }) {
  if (!Array.isArray(lines) || lines.length === 0) throw new AppError("NO_LINES", "This invoice has no line. Edit it and add one.", 422);
  const legs = [];
  const vats = vatByLine(lines, vatTotal, decimals);
  const deducted = new Map();
  let ht = 0;
  let vat = 0;
  lines.forEach((ln, i) => {
    const acct = ln.expense_account;
    if (!acct) throw new AppError("NO_EXPENSE_ACCOUNT", `Line ${i + 1} has no account. Edit the invoice and choose it.`, 422);
    const amount = lineHt(ln, decimals);
    if (amount <= 0) throw new AppError("ZERO_LINE", `Line ${i + 1} has no amount. Edit the invoice and enter it.`, 422);
    const forClient = disbursementAccount !== null && acct === disbursementAccount;
    ht = round2(ht + amount);
    vat = round2(vat + vats[i]);
    legs.push({ account_code: acct, debit: round2(amount + (forClient ? vats[i] : 0)), credit: 0, dossier_id: dossierId, dictionary_item_id: ln.dictionary_item_id || null, is_disbursement: forClient });
    if (forClient || !(vats[i] > 0)) return;
    if (!vatAccounts[i]) throw new Error(`buildPostingLines: line ${i + 1} has no account for its VAT`);
    deducted.set(vatAccounts[i], round2((deducted.get(vatAccounts[i]) || 0) + vats[i]));
  });
  for (const [account, amount] of deducted) legs.push({ account_code: account, debit: amount, credit: 0, dossier_id: null });
  const wht = round(whtTotal, decimals);
  if (wht > 0 && !whtAccount) throw new Error("buildPostingLines: the account for tax withheld is required");
  const supplierCredit = round2(ht + vat - wht);
  if (supplierCredit <= 0) throw new AppError("BAD_TOTALS", "Nothing is left to pay the supplier once the tax is withheld. Correct the tax withheld.", 422);
  if (!supplierAccount) throw new Error("buildPostingLines: the supplier's own account is required");
  legs.push({ account_code: supplierAccount, debit: 0, credit: supplierCredit, dossier_id: null });
  if (wht > 0) legs.push({ account_code: whtAccount, debit: 0, credit: wht, dossier_id: null });
  return { lines: legs, totals: { amount_ht: ht, vat_total: vat, wht_total: wht, amount_ttc: round2(ht + vat) } };
}

module.exports = { matchThreeWay, lineHt, vatByLine, billVat, buildPostingLines, payState, netPayable };
