/**
 * Supplier invoice (MOD-61) — pure three-way-match + posting maths (KB §8.5).
 * Match reconciles PR↔PO↔GRN↔invoice: a GRN must exist, the invoiced amount must
 * agree with the PO within tolerance, quantities must not be over-invoiced, and
 * the PO/invoice currencies must agree. Posting lines are built here so they
 * are unit-testable and always balance.
 */
"use strict";

const { rounding: { round }, billWithoutOrder } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(n * 100) / 100;
const cents = (v) => Math.round(Number(v || 0) * 100);
const has = (v) => v !== null && v !== undefined && v !== "";
/** Not in the books yet: entered, or matched with its order as well. */
const DRAFTS = ["DRAFT", "MATCHED"];
/** What a line comes to before VAT, in what the bill's currency has. */
const lineHt = (l, decimals) => round(Number(l.unit_price || 0) * Number(l.qty || 1), decimals);
const pct = (a, b) => (b > 0 ? round2((Math.abs(a - b) / b) * 100) : (a > 0 ? 100 : 0));

/**
 * matchThreeWay({ poTotalHt, poTotal, invoiceTotalHt, invoiceVat, billedHt, billedVat,
 *                 grnExists, tolerancePercent, prTotal, poLines, grnLines, invoiceLines,
 *                 billedLines, poCurrency, invoiceCurrency }).
 *
 * An order can be billed in parts (INV-34). `billedHt`, `billedVat` and
 * `billedLines` are its other bills, matched or in the books. What is compared
 * with the order is all of them with this one, and only what goes past it is a
 * variance: each part used to be compared with the whole order, so none matched.
 *
 * The order and the bill are compared on the same basis: before VAT
 * (`poTotalHt`). An order entered before that total was kept has only its total
 * with VAT (`poTotal`), and is compared with the bill's total with VAT. The
 * order used to be counted with VAT and the bill without, so no bill with VAT
 * ever equalled its own order (BIL-07).
 *
 * The amount check is the original two-way match. The rest make it a real
 * PR↔PO↔GRN↔invoice reconciliation (analysis doc §6.6):
 *
 *   · PR vs PO — when the request's estimated total is known, it must agree
 *     with the PO within tolerance (the request is estimated before VAT).
 *   · quantities — per dictionary item: Σ GRN received must not exceed PO
 *     ordered (a receipt over the order), and the invoiced qty, the other bills'
 *     included, must not exceed Σ received (billing for goods that never
 *     arrived). A lot of one billed 40% then 60% counts for its share each time.
 *   · price — a charge billed above the price it was ordered at is said on its
 *     own part, before the order is all billed.
 *   · currency — a PO in XAF billed in EUR cannot match by amount alone; the
 *     currencies must be equal (or the PO must have none, defaulting XAF).
 */
function matchThreeWay({
  poTotalHt = null, poTotal, invoiceTotalHt, invoiceVat = 0, billedHt = 0, billedVat = 0, grnExists, tolerancePercent = 0,
  prTotal = null, poLines = [], grnLines = [], invoiceLines = [], billedLines = [],
  poCurrency = null, invoiceCurrency = null,
}) {
  const reasons = [];
  if (!grnExists) reasons.push("no goods-received note for this PO");

  const beforeVat = has(poTotalHt);
  const po = cents(beforeVat ? poTotalHt : poTotal);
  const inv = cents(invoiceTotalHt) + (beforeVat ? 0 : cents(invoiceVat));
  const before = cents(billedHt) + (beforeVat ? 0 : cents(billedVat));
  const variancePct = before + inv > po ? pct(before + inv, po) : 0;
  if (variancePct > Number(tolerancePercent)) reasons.push(`amount variance ${variancePct}% exceeds tolerance ${tolerancePercent}%`);

  if (prTotal !== null && prTotal !== undefined && cents(prTotal) > 0) {
    const prVariance = pct(cents(prTotal), po);
    if (prVariance > Number(tolerancePercent)) {
      reasons.push(`purchase-request total ${round2(cents(prTotal) / 100)} differs from PO total ${round2(po / 100)} (${prVariance}%)`);
    }
  }

  // ── quantities and prices, per dictionary item ──────────────────────────
  const idOf = (l) => l.dictionary_item_id || l.label || "?";
  const sumQty = (rows, qtyOf = (l) => Number(l.qty || l.received || 0)) => {
    const m = new Map();
    (rows || []).forEach((l) => m.set(idOf(l), (m.get(idOf(l)) || 0) + qtyOf(l)));
    return m;
  };
  /** The price each was ordered at: the highest, for one ordered on two lines. */
  const priced = new Map();
  (poLines || []).forEach((l) => priced.set(idOf(l), Math.max(priced.get(idOf(l)) || 0, Number(l.unit_price || 0))));
  /** What a line bills, in units at the ordered price: never more than its own quantity. */
  const share = (l) => {
    const at = priced.get(idOf(l));
    const qty = Number(l.qty || 0);
    return at > 0 && has(l.unit_price) ? Math.min(qty, (qty * Number(l.unit_price)) / at) : qty;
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
  const billedSoFar = sumQty([...(billedLines || []), ...(invoiceLines || [])], share);
  for (const [id, own] of invoiced) {
    const rec = received.get(id) || 0;
    const qty = Math.round(Math.max(own, billedSoFar.get(id)) * 10000) / 10000;
    if (qty > rec + 1e-9) reasons.push(`invoiced qty ${qty} exceeds received ${rec} for ${itemLabel(id)}`);
    const above = Math.max(...invoiceLines.filter((l) => idOf(l) === id).map((l) => Number(l.unit_price || 0)));
    const at = priced.get(id) || 0;
    if (at > 0 && above > at && pct(above, at) > Number(tolerancePercent)) reasons.push(`price of ${itemLabel(id)} is ${pct(above, at)}% above the order`);
  }

  // ── currency ────────────────────────────────────────────────────────────
  const poCcy = (poCurrency || "XAF").toUpperCase();
  const invCcy = (invoiceCurrency || "XAF").toUpperCase();
  if (poCcy !== invCcy) reasons.push(`currency mismatch (PO in ${poCcy}, invoice in ${invCcy})`);

  return {
    matched: reasons.length === 0,
    variance_percent: variancePct,
    /** What both amounts are: before VAT, or with it for an order that kept no other total. */
    basis: beforeVat ? "BEFORE_VAT" : "WITH_VAT",
    po_total: round2(po / 100),
    invoice_total: round2(inv / 100),
    invoice_total_ht: round2(cents(invoiceTotalHt) / 100),
    /** What the other bills of the order come to, on the same basis. */
    billed_before: round2(before / 100),
    reasons,
  };
}

/**
 * What a bill rests on (D12): its purchase order, or the reason it has none and
 * the day it is to be paid. A cost with no order that is paid at once is a
 * payment request, so a bill without one is always a debt with a due date.
 * Returns the columns to store: a bill with its order keeps no reason.
 */
function restsOn({ po_id: poId, no_po_reason: reason, no_po_note: note, due_on: dueOn }) {
  if (poId) return { po_id: poId, no_po_reason: null, no_po_note: null };
  const said = String(note || "").trim() || null;
  if (!reason) {
    throw new AppError("ORDER_OR_REASON", "Choose the purchase order of this bill, or say why it has none.", 422, { no_po_reason: ["required"] });
  }
  if (!billWithoutOrder.CODES.includes(reason)) {
    throw new AppError("BAD_REASON", "Choose one of the reasons a bill can have no purchase order.", 422, { no_po_reason: ["invalid"] });
  }
  if (reason === billWithoutOrder.OTHER && !said) {
    throw new AppError("REASON_NEEDED", "Say in a few words why this bill has no purchase order.", 422, { no_po_note: ["required"] });
  }
  if (!dueOn) {
    throw new AppError("DUE_DATE_NEEDED", "A bill without a purchase order needs the day it is due.", 422, { due_on: ["required"] });
  }
  return { po_id: null, no_po_reason: reason, no_po_note: reason === billWithoutOrder.OTHER ? said : null };
}

/**
 * The statuses a purchase order can be billed in: approved, and whatever comes
 * after. One paid or closed already still receives its bill.
 */
const BILLABLE_ORDERS = ["APPROVED_LOCKED", "PARTIAL", "RECEIVED", "PAID", "CLOSED"];

/**
 * The order named on a bill is approved, and was given by that company to that
 * supplier, in the currency of the bill: two amounts in two currencies could be
 * neither compared nor paid off one another.
 */
function assertOrderFits(order, { supplier_id: supplierId, entity_id: entityId, currency }) {
  if (!order) throw new AppError("ORDER_NOT_FOUND", "This purchase order does not exist.", 422, { po_id: ["invalid"] });
  const name = order.ref || "The order";
  if (!BILLABLE_ORDERS.includes(order.status)) {
    throw new AppError("ORDER_NOT_APPROVED", `${name} is not approved, so no bill can be entered on it yet.`, 422, { po_id: ["invalid"] });
  }
  if (order.supplier_id && order.supplier_id !== supplierId) {
    throw new AppError("ORDER_OTHER_SUPPLIER", `${name} was given to another supplier. Choose the order of this supplier.`, 422, { po_id: ["invalid"] });
  }
  if (order.entity_id && order.entity_id !== entityId) {
    throw new AppError("ORDER_OTHER_COMPANY", `${name} was given by another of your companies. Choose that company, or another order.`, 422, { po_id: ["invalid"] });
  }
  if ((order.currency || "XAF") !== (currency || "XAF")) {
    throw new AppError("ORDER_OTHER_CURRENCY", `${name} is in ${order.currency || "XAF"}. Enter this bill in the same currency.`, 422, { currency: ["invalid"] });
  }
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
 * What a bill comes to. In the books, as it was posted; before that, as its lines
 * and its VAT add up: `amount_ht` and `amount_ttc` are written at posting only,
 * so a draft printed a total of 0 to whoever was to approve it (INV-35).
 */
function totalsOf(si, lines, decimals) {
  if (!DRAFTS.includes(si.status)) return { amount_ht: Number(si.amount_ht), vat_total: Number(si.vat_total), wht_total: Number(si.wht_total), amount_ttc: Number(si.amount_ttc || 0) };
  const ht = round2(lines.reduce((sum, l) => sum + lineHt(l, decimals), 0));
  const vat = round2(vatByLine(lines, si.vat_total, decimals).reduce((a, b) => a + b, 0));
  return { amount_ht: ht, vat_total: vat, wht_total: round(si.wht_total, decimals), amount_ttc: round2(ht + vat) };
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
/* ── The budget line an invoice line is for (INV-61) ─────────────────────── */
/**
 * Which line of the approved costing each invoice line is for. The one it names;
 * else the only one of the same charge, which is how a bill read from its order or
 * written by the assistant finds it. Two of the same charge, or none: a person
 * says which, or that nobody budgeted it (`not_budgeted`). `budget` empty: the
 * file has no approved costing, so there is nothing to name.
 */
function withBudgetLines(lines, budget) {
  const byId = new Map(budget.map((b) => [b.costing_line_id, b]));
  return lines.map((l, i) => {
    if (!budget.length) return { ...l, costing_line_id: null, not_budgeted: false };
    if (l.costing_line_id) {
      if (!byId.has(l.costing_line_id)) {
        throw new AppError("COSTING_LINE_NOT_ON_FILE", `The budget line chosen for "${l.label || i + 1}" is not on this file's approved costing. Choose it again.`, 422, { line_no: i + 1 });
      }
      return { ...l, not_budgeted: false };
    }
    if (l.not_budgeted === true) return { ...l, costing_line_id: null };
    const same = l.dictionary_item_id ? budget.filter((b) => b.dictionary_item_id === l.dictionary_item_id) : [];
    if (same.length !== 1) {
      throw new AppError("COSTING_LINE_REQUIRED", `Say which budget line of the file "${l.label || i + 1}" is for, or that it was not budgeted.`, 422, { line_no: i + 1 });
    }
    return { ...l, costing_line_id: same[0].costing_line_id, not_budgeted: false };
  });
}

/**
 * The first budget line this invoice would pay a second time, or null. A line no
 * payment request covers is free: over its budget, the reconciliation asks why. One
 * covered in part can be invoiced for what is left of it. `rate` is the franc value
 * of the invoice's currency; a franc of rounding is nobody's second payment.
 */
function coveredLine({ lines, budget, vats, rate = 1, decimals }) {
  const asked = new Map();
  lines.forEach((l, i) => {
    if (l.costing_line_id) asked.set(l.costing_line_id, (asked.get(l.costing_line_id) || 0) + (lineHt(l, decimals) + vats[i]) * Number(rate || 1));
  });
  for (const b of budget) {
    const francs = asked.get(b.costing_line_id);
    if (!francs || !(Number(b.asked) > 0)) continue;
    const left = Math.max(0, round2(Number(b.budget_ttc) - Number(b.asked) - Number(b.billed)));
    if (francs > left * (Number(b.exchange_rate_to_xaf) || 1) + 1) return { line: b, left };
  }
  return null;
}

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

module.exports = { DRAFTS, totalsOf, matchThreeWay, restsOn, assertOrderFits, BILLABLE_ORDERS, lineHt, vatByLine, billVat, withBudgetLines, coveredLine, buildPostingLines, payState, netPayable };
