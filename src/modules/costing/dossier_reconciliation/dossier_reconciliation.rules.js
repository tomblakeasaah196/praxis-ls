/**
 * Budget Reconciliation — pure rules (MOD-76). No I/O.
 *
 * Every number a screen, a PDF and a test can disagree about lives here once.
 *
 * ── TTC, AND WHY THERE IS ONE HT FIGURE ─────────────────────────────────────
 *
 * The grid is TTC end to end (owner decision Q4). The question this module
 * answers is a CASH question — "we disbursed 119 250, is that what you spent?"
 * — and cash includes the VAT we handed the carrier. 12768 settled the same
 * point for the costing: "a costing is a cash budget, not a fiscal invoice".
 *
 * The MARGIN question is a fiscal question and is HT with débours excluded
 * (OHADA_KB §450), and the variance over time below reads it. So exactly one HT
 * figure is derived here, at the header, from the line's own tax treatment —
 * never stored, never a second column, and labelled on screen as the indicator
 * it is. It is exact when the supplier charged the rate the costing assumed and
 * approximate otherwise; the TTC number is the one that is exact, and it is the
 * one that closes the file.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const { TYPE_WORDS } = require("../../../services/documents/templates/document-facts");

/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (n) => Number(n) || 0;

/** An amount of the sheet in francs, which the books and the file's costs are in, at its costing's rate. `decimals` are the franc's. */
const inFrancs = (amount, rateToXaf, decimals) => {
  const rate = num(rateToXaf) || 1;
  return rate === 1 ? num(amount) : round(num(amount) * rate, decimals);
};

/** How far over its budget a line may go before it needs a reason, in francs, where the company set nothing. */
const DEFAULT_ALLOWANCE = { amount: 1000 };

/** The setting is in francs; the answer is in the currency of the sheet, whose rate this is. */
function allowanceFrom(setting = {}, rateToXaf = 1) {
  const given = setting.overspend_allowance_amount;
  const amount = given === null || given === undefined || given === "" ? NaN : Number(given);
  const francs = Number.isFinite(amount) && amount >= 0 ? amount : DEFAULT_ALLOWANCE.amount;
  return { amount: round2(francs / (Number(rateToXaf) > 0 ? Number(rateToXaf) : 1)) };
}

/**
 * Does this line's overspend need explaining?
 *
 * As soon as it is over its budget by more than the company allows, however large
 * the line is (owner, 31/12/2026). A share of the budget counted too until then:
 * 40,000 F over on a customs line of 2,500,000 went by without a word.
 */
function reasonRequired(line, allowance = DEFAULT_ALLOWANCE) {
  return round2(num(line.actual_ttc) - num(line.budget_ttc)) > num(allowance.amount);
}

/**
 * One grid row, as the screen and the statement read it.
 *
 * PRE-FILL (Q2 = C, owner answer). Pre-fill from what the system knows. A cost
 * with a paper of its own (`recorded_ttc`: a supplier's bill put on this line) is
 * known. What was paid out in cash is a hypothesis, the one worth putting in
 * front of a person: "119 250 was disbursed — is that what you spent?". The
 * owner's sentence, unchanged. Once the sheet has been settled, what it recorded
 * (`posted_ttc` less `recorded_ttc`) replaces the hypothesis.
 *
 * HT/TTC (Q4). The grid is TTC end to end; a cost is recorded as `carriedFor`
 * says. The join brings what is recorded back to the TTC of the line, so the two
 * never meet in one column.
 *
 * A stored amount somebody typed is the answer, a ZERO included, and must not
 * fall back to the pre-fill. A stored row is not enough to say so: attaching a
 * receipt, or writing the day or a reason, stores a row too and says nothing
 * about the amount (`actual_source` stays DERIVED).
 *
 * A line that was budgeted and never funded AND never posted pre-fills 0, not
 * its budget: it is unused budget, not a saving anybody achieved (Q14).
 */
function lineView(row, allowance = DEFAULT_ALLOWANCE) {
  const budget = round2(num(row.budget_ttc));
  const committed = round2(num(row.committed));
  const disbursed = round2(num(row.disbursed));
  const postedTtc = round2(num(row.posted_ttc));
  const recorded = round2(num(row.recorded_ttc));
  // What its last settlement took off as VAT is known (16651); before that, it is the budget's share.
  const byBudget = round2(postedTtc - recorded);
  const kept = row.vat_recovered !== null && row.vat_recovered !== undefined;
  const settled = kept ? round2(num(row.settled_net) + num(row.vat_recovered)) : byBudget;
  const typed = row.line_id !== null && row.line_id !== undefined && row.actual_source !== "DERIVED";
  const actual = typed ? round2(num(row.actual_ttc)) : round2(recorded + (settled > 0 ? settled : disbursed));
  const returned = round2(num(row.returned_amount));
  // The day the cash left, until somebody gives another.
  const spentOn = row.spent_on || row.paid_on || null;
  // Computed BEFORE the object literal rather than assigned onto it after.
  // Mutating a returned view hides the fields from every static reader — the
  // response-contract gate among them, which scans object-literal keys to know
  // what the server actually emits. A field the client types and the scanner
  // cannot see is exactly the shape of the revoked_at/killed_at bug.
  const variance = round2(budget - actual);
  const overBudget = variance < 0;
  const reasonRequired_ = reasonRequired({ budget_ttc: budget, actual_ttc: actual }, allowance);
  const justificationRequired = row.justification_required === true;
  const documentCount = Number(row.document_count) || 0;

  return {
    costing_line_id: row.costing_line_id,
    line_id: row.line_id || null,
    line_no: row.line_no,
    label: row.label,
    item_code: row.item_code || null,
    item_label_en: row.item_label_en || null,
    item_label_fr: row.item_label_fr || null,
    container_type_code: row.container_type_code || null,
    container_type_en: row.container_type_en || null,
    container_type_fr: row.container_type_fr || null,
    dictionary_item_id: row.dictionary_item_id || null,
    is_disbursement: row.is_disbursement === true,
    qty: num(row.qty),
    unit_cost: round2(num(row.unit_cost)),
    net: round2(num(row.net)),
    vat: round2(num(row.vat)),
    budget_ttc: budget,
    committed,
    pending: round2(num(row.pending)),
    disbursed,
    // The part of it a person took as a cash advance, and answers for.
    advanced: round2(num(row.advanced)),
    posted: round2(num(row.posted)),
    posted_ttc: kept ? round2(recorded + settled) : postedTtc,
    recorded_ttc: recorded,
    settled_ttc: settled,
    // The VAT of the supplier's invoices attached here; null when none is (16651).
    invoice_vat: row.invoice_vat === null || row.invoice_vat === undefined ? null : round2(num(row.invoice_vat)),
    vat_recovered: kept ? round2(num(row.vat_recovered)) : round2(settled - settled * netShare(row)),
    vat_booked: row.vat_booked === null || row.vat_booked === undefined ? null : round2(num(row.vat_booked)),
    // For Cost Tracking (D18): the cash given for this line, what its papers or a
    // person say was spent of it, and what the budget has left to pay out. Cash
    // nobody accounted for yet is paid, and not spent.
    paid_out: round2(disbursed + num(row.bills_paid)),
    spent: typed ? actual : round2(recorded + (settled > 0 ? settled : num(row.proved))),
    left: round2(budget - disbursed - num(row.bills_paid)),
    actual_ttc: actual,
    actual_source: typed ? row.actual_source : "DERIVED",
    spent_on: spentOn,
    // The books need a day for what this line still has to record.
    day_missing: !spentOn && Math.abs(round2(actual - recorded - settled)) >= 0.005,
    // Positive = under budget, which is the direction a reader expects "good"
    // to point. Negative is the overspend that has to be explained.
    variance,
    variance_reason: row.variance_reason || null,
    reason_group_id: row.reason_group_id || null,
    returned_amount: returned,
    // What the person who took the cash still has to account for. Disbursed
    // money that is neither evidenced as spent nor handed back. What a paper of
    // its own recorded was never paid with it.
    outstanding: round2(disbursed - Math.max(0, round2(actual - recorded)) - returned),
    justification_required: justificationRequired,
    document_count: documentCount,
    funded: disbursed > 0,
    over_budget: overBudget,
    reason_required: reasonRequired_,
    reason_missing: reasonRequired_ && !row.variance_reason,
    // A line owes a receipt when somebody ticked it, money was actually spent,
    // and nothing has been attached. `actual > 0` matters: a budgeted line that
    // was never spent owes no paperwork — the legacy had the same condition and
    // it was the one part of its gate that was right.
    proof_missing: justificationRequired && actual > 0 && documentCount === 0,
    updated_at: row.updated_at || null,
    updated_by: row.updated_by || null,
  };
}

/**
 * What the holder of a cash advance spent on a line: its whole cost, less what a
 * supplier's bill or another paper recorded, less what was paid straight from an
 * account. Settled against the whole cost, an advance looked fully spent as soon
 * as the file had any bill, and the cash handed back never reached the till.
 */
function spentFromAdvance(line) {
  const paidDirectly = round2(num(line.disbursed) - num(line.advanced));
  return Math.max(0, round2(num(line.actual_ttc) - num(line.recorded_ttc) - paidDirectly));
}

/**
 * What the file says was spent and no entry will carry, by its reason
 * (01/01/2027): a settlement closes cash advances, and a bill or a transfer is
 * already in the books. What is left of the cash of one line pays for another
 * first, as in `cashByRequest`.
 *
 *   spent_above_cash  beyond the cash somebody took: out of their own pocket.
 *   spent_unpaid      on a line nobody took cash for, and no payment covers.
 */
function notInBooks(lines) {
  const sum = (of) => round2(lines.reduce((s, l) => s + of(l), 0));
  const inCash = (l) => num(l.advanced) > 0;
  const cash = Math.max(0, sum((l) => (inCash(l) ? num(l.advanced) - num(l.returned_amount) : 0)));
  const over = Math.max(0, round2(sum(spentFromAdvance) - cash));
  const unpaid = Math.min(over, sum((l) => (inCash(l) ? 0 : spentFromAdvance(l))));
  return { spent_above_cash: round2(over - unpaid), spent_unpaid: unpaid };
}

/**
 * Whose cash paid for what. The sheet is written line by line; an advance is held
 * by a person, through a payment request that says which lines it pays for.
 * Answers, per request (oldest first), what the books do not hold yet: what its
 * holder spent, line by line for the accounts, and what they handed back.
 *
 *   1. What the books hold comes off first, cash or receipts a holder declared
 *      themselves as well as an earlier round (delta, never gross). `missing` is
 *      what they hold and the sheet no longer says.
 *   2. A line is taken from the requests that paid for it, up to what each paid.
 *   3. The rest was paid with cash meant for another line.
 *
 * Cash handed back goes before what was spent, so it always reaches the till:
 * what a holder spent beyond their advance came out of their own pocket, and no
 * advance answers for it. `too_much_back` is cash no advance could have left.
 */
function cashByRequest(lines, requests) {
  const left = lines.map((l) => ({
    id: l.costing_line_id,
    spent: spentFromAdvance(l),
    back: num(l.advanced) > 0 ? round2(num(l.returned_amount)) : 0,
  }));
  const out = requests.map((r) => ({
    ...r, spent: new Map(), back: 0, missing: { spent: 0, back: 0 },
    own: new Map((r.paid || []).map((p) => [p.costing_line_id, num(p.paid)])),
  }));
  const own = (r, l) => num(r.own.get(l.id));
  const take = (r, l, key, most) => {
    const n = round2(Math.max(0, Math.min(l[key], most)));
    l[key] = round2(l[key] - n);
    r.own.set(l.id, Math.max(0, round2(own(r, l) - n)));
    return n;
  };
  // What the cash of the other requests was meant to pay on a line.
  const meant = (r, l) => out.reduce((s, q) => (q === r ? s : round2(s + own(q, l))), 0);

  for (const r of out) {
    for (const [key, held] of [["back", r.returned], ["spent", r.justified]]) {
      let rest = round2(num(held));
      for (const l of left) rest = round2(rest - take(r, l, key, Math.min(rest, own(r, l))));
      for (const l of left) rest = round2(rest - take(r, l, key, Math.min(rest, round2(l[key] - meant(r, l)))));
      r.missing[key] = rest;
    }
  }
  const place = (r, l, key, reach) => {
    const n = take(r, l, key, Math.min(reach(r, l), r.open));
    if (!(n > 0)) return;
    r.open = round2(r.open - n);
    if (key === "back") r.back = round2(r.back + n);
    else r.spent.set(l.id, round2(num(r.spent.get(l.id)) + n));
  };
  // What is left over is taken to be the last cash paid out.
  const newestFirst = [...out].reverse();
  for (const reach of [own, () => Infinity]) {
    for (const l of left) for (const r of newestFirst) place(r, l, "back", reach);
    for (const l of left) for (const r of out) place(r, l, "spent", reach);
  }
  return { requests: out, too_much_back: round2(left.reduce((s, l) => s + l.back, 0)) };
}

/**
 * Where the sheet accounts for less than the books already hold: a line lowered
 * after a settlement, or after its holder's own receipts. Nothing takes a receipt
 * back out of an advance, and only Settle said so (01/01/2027). Per request, with
 * the lines that were lowered, else those its cash paid for. Cash handed back is
 * not here: Finance types it when they settle.
 */
function underBooks(lines, requests) {
  const lowered = lines.filter((l) => num(l.settled_ttc) > 0 && round2(num(l.actual_ttc) - num(l.recorded_ttc) - num(l.settled_ttc)) < 0);
  return cashByRequest(lines, requests).requests.filter((r) => r.missing.spent > 0.005).map((r) => {
    const paidFor = new Set((r.paid || []).filter((p) => num(p.paid) > 0).map((p) => p.costing_line_id));
    const its = (among) => among.filter((l) => paidFor.has(l.costing_line_id));
    const on = [its(lowered), lowered, its(lines)].find((some) => some.length) || [];
    return {
      cash_request_id: r.cash_request_id,
      cash_request_ref: r.ref || null,
      justified: r.justified,
      accounted: round2(r.justified - r.missing.spent),
      missing: r.missing.spent,
      costing_line_ids: on.map((l) => l.costing_line_id),
    };
  });
}

/**
 * A request's cash over its instalments, the oldest closed first: what was spent
 * of each, then what was handed back. `left` stays open on that advance, and its
 * holder still answers for it.
 */
function overInstalments({ advances, spent, back }) {
  let toSpend = round2([...spent.values()].reduce((a, n) => a + n, 0));
  let toReturn = back;
  const take = (wanted, room) => round2(Math.max(0, Math.min(wanted, room)));
  return advances.map((advance) => {
    const receipt = take(toSpend, advance.open);
    const returned = take(toReturn, advance.open - receipt);
    toSpend = round2(toSpend - receipt);
    toReturn = round2(toReturn - returned);
    return { advance, receipt, returned, left: Math.max(0, round2(advance.open - receipt - returned)) };
  });
}

/**
 * What the file carries for a line on which `ttc` was spent (KB §6.7). A charge
 * paid for the client: all of it, its supplier's VAT included, because the
 * client pays that back and the file must come out even. A service of ours:
 * before VAT, which we deduct, by the line's own VAT ratio. A line of 0 implies
 * no rate, so its amount is read as it is.
 */
function carriedFor(line, ttc, decimals) {
  if (!line.is_disbursement && hasInvoice(line)) {
    const recorded = Math.min(num(line.recorded_ttc), num(ttc));
    return round2(round(recorded * netShare(line), decimals) + round(num(ttc) - recorded - invoicedVat(line, ttc), decimals));
  }
  return round(num(ttc) * netShare(line), decimals);
}

/** What is left of a franc spent on this line once the VAT its budget has is taken off. */
function netShare(line) {
  const net = num(line.net);
  const gross = num(line.budget_ttc);
  return !line.is_disbursement && net > 0 && gross > 0 ? net / gross : 1;
}

/** A supplier's invoice is attached to the line (INV-61): the VAT is what it shows, and no longer the budget's share. */
const hasInvoice = (line) => line.invoice_vat !== null && line.invoice_vat !== undefined;

/** The VAT of those invoices in the cash spent on the line, never more than that cash. 0 on a charge paid for the client. */
function invoicedVat(line, ttc = line.actual_ttc) {
  if (line.is_disbursement || !hasInvoice(line)) return 0;
  return Math.max(0, Math.min(num(line.invoice_vat), round2(num(ttc) - num(line.recorded_ttc))));
}

/**
 * The VAT of a line that belongs on its VAT account, once the file is settled.
 * What its supplier's invoices show, on the cash we paid: what somebody spent of
 * their own, which no payment of ours booked, has no cost in the ledger to take it
 * from. With no invoice, the share its budget has of what a cash advance paid, as
 * the receipts book it.
 */
function vatDue(line) {
  if (line.is_disbursement) return 0;
  if (!hasInvoice(line)) return round2(spentFromAdvance(line) * (1 - netShare(line)));
  const cash = round2(num(line.actual_ttc) - num(line.recorded_ttc));
  return cash > 0 ? round2(invoicedVat(line) * Math.min(1, num(line.disbursed) / cash)) : 0;
}

/** Is the VAT of this line what its last settlement took? Asked only where an invoice says it, or a settlement kept it. */
const sameVat = (line, decimals) =>
  (!hasInvoice(line) && line.vat_booked === null) || Math.abs(round2(vatOnCash(line, decimals) - num(line.vat_recovered))) < 0.01;

/**
 * A file's money, in francs (D18). `lines` are its views, `rate` that of its
 * costing. What was paid or spent on no budget line is `outside`, so the lines and
 * the total always agree. `budget` is null when no costing is approved.
 */
function fileMoney({ lines = [], currency = "XAF", rate = 1, paid = 0, loose = 0 }) {
  const francs = (key) => round2(lines.reduce((sum, l) => sum + l[key], 0) * (num(rate) || 1));
  const onLines = francs("paid_out");
  // A franc or two is the rounding of shares, and a costing in another currency was
  // paid at the rate of its day; more than that is money on no line.
  const same = Math.max(2, currency === "XAF" ? 0 : paid * 0.05);
  const outside = { paid_out: paid - onLines > same ? round2(paid - onLines) : 0, spent: round2(loose) };
  const budget = lines.length ? francs("budget_ttc") : null;
  const paidOut = round2(onLines + outside.paid_out);
  const spent = round2(francs("spent") + outside.spent);
  return { budget, paid_out: paidOut, spent, left: budget === null ? null : round2(budget - paidOut), over_budget: budget !== null && spent > budget + 1, outside };
}

/** The VAT in the cash spent on a line: what its invoices show, else the share its budget has. */
function vatOnCash(line, decimals) {
  if (hasInvoice(line)) return invoicedVat(line);
  const cash = Math.max(0, round2(num(line.actual_ttc) - num(line.recorded_ttc)));
  return round2(cash - round(cash * netShare(line), decimals));
}

/**
 * What a settlement still has to move from a line's cost to its VAT account, in
 * francs (back, when negative): what is due there, less what the settlements put
 * (`booked`) and what a payment made straight from an account did (`paid`). Only
 * for a line with a supplier's invoice, or one settled before, whose invoice may
 * have been taken off since. Two francs are the rounding of receipts booked in parts.
 */
function vatToMove({ line, due, booked, paid = 0 }) {
  if (!hasInvoice(line) && line.vat_booked === null) return 0;
  const move = round2(due - booked - (hasInvoice(line) ? paid : 0));
  return Math.abs(move) > 2 ? move : 0;
}

/**
 * The HT margin indicator (§4.5 of the guide).
 *
 * Strips each service line's own VAT off its TTC actual and drops débours
 * entirely, because débours are neither revenue nor cost to the forwarder.
 * Derived, never stored.
 */
function actualHt(lines = []) {
  let total = 0;
  for (const l of lines) {
    if (l.is_disbursement) continue;
    const net = num(l.net);
    const vat = num(l.vat);
    // The line's own VAT ratio, taken from the BUDGET's shape: net 100 000 +
    // VAT 19 250 means an actual of 119 250 is 100 000 HT. A zero-net line
    // cannot imply a rate, so its actual is read as HT already.
    const ratio = net > 0 ? net / (net + vat) : 1;
    total += num(l.actual_ttc) * ratio;
  }
  return round2(total);
}

/**
 * The footer, the KPI strip and the three grades.
 *
 * THREE grades rather than one (Q17), because they come apart in a case that
 * happens: a file executed beautifully against a budget that was quoted too
 * cheap is EFFICIENT and RED at once, and showing one number would tell either
 * the operations lead or the commercial lead something untrue.
 *
 *   execution     budget vs actual   — did we spend what we planned?
 *   accountability disbursed vs (actual + returned) — is all the cash accounted for?
 *   margin        quoted vs actual HT — did the file make money? (null with no quote)
 *
 * The third one is keyed `margin` because it IS the file's margin: that is the
 * property name the `dossier.margin` field mask governs (shared/rbac/field-mask),
 * so a role that may not see margins gets null here on every path that masks.
 *
 * Neither the first nor the third has an answer before somebody, or a paper, has
 * said what was spent: a sheet nobody has filled in read "Margin earned", the
 * whole quoted price, against a cost of nothing.
 */
function summarise(lines = [], { quotedHt = null, sent = false } = {}) {
  const sum = (k) => round2(lines.reduce((s, l) => s + num(l[k]), 0));
  const anyActual = lines.some((l) => l.actual_source !== "DERIVED" || num(l.posted_ttc) > 0);
  // Cash a person took, offered as spent until somebody says so. Sending the
  // sheet to Finance says it for every line.
  const unconfirmed = sent ? 0 : round2(lines.reduce((s, l) => s + (l.actual_source === "DERIVED" ? spentFromAdvance(l) : 0), 0));
  const left = notInBooks(lines);
  const totals = {
    budget_ttc: sum("budget_ttc"),
    committed: sum("committed"),
    disbursed: sum("disbursed"),
    actual_ttc: sum("actual_ttc"),
    returned: sum("returned_amount"),
    outstanding: sum("outstanding"),
    spent_above_cash: left.spent_above_cash,
    spent_unpaid: left.spent_unpaid,
    lines: lines.length,
    lines_over_budget: lines.filter((l) => l.over_budget).length,
    reasons_missing: lines.filter((l) => l.reason_missing).length,
    proofs_missing: lines.filter((l) => l.proof_missing).length,
    days_missing: lines.filter((l) => l.day_missing).length,
    // Service-only HT, débours excluded — the one fiscal number (§4.5).
    actual_ht: actualHt(lines),
    // Assigned in the literal for the same reason lineView's flags are: a field
    // the client types and no static reader can see is invisible drift.
    variance: round2(sum("budget_ttc") - sum("actual_ttc")),
    margin_ht:
      quotedHt === null || quotedHt === undefined || !anyActual
        ? null
        : round2(num(quotedHt) - actualHt(lines)),
  };

  return {
    totals,
    grades: {
      execution: !anyActual
        ? { key: "PENDING", label: "Awaiting inputs", percent: null }
        : totals.variance >= 0
          ? { key: "WITHIN_BUDGET", label: "Within budget", percent: pct(totals.variance, totals.budget_ttc) }
          : { key: "OVER_BUDGET", label: "Over budget", percent: pct(-totals.variance, totals.budget_ttc) },
      accountability: totals.outstanding > 0
        ? { key: "OUTSTANDING", label: "Cash to account for", amount: totals.outstanding }
        : unconfirmed > 0
          ? { key: "UNCONFIRMED", label: "Not confirmed yet", amount: unconfirmed }
          : { key: "ACCOUNTED", label: "Fully accounted for", amount: 0 },
      margin: quotedHt === null || quotedHt === undefined
        ? { key: "NO_QUOTE", label: "No accepted quotation", percent: null }
        : !anyActual
          ? { key: "PENDING", label: "Awaiting inputs", percent: null }
          : totals.margin_ht >= 0
            ? { key: "PROFITABLE", label: "Margin earned", percent: pct(totals.margin_ht, quotedHt) }
            : { key: "LOSS", label: "Loss", percent: pct(-totals.margin_ht, quotedHt) },
    },
  };
}

/** Percent of a base, or null when the base is zero — 0% would read as "none of
 *  it" when the true answer is "there is nothing to be a percentage of". */
function pct(value, base) {
  const b = num(base);
  if (b <= 0) return null;
  return Math.round((num(value) / b) * 1000) / 10;
}

/**
 * Everything standing between this sheet and submission, in ONE list.
 *
 * Deliberately not two checks: a user who is missing three receipts and two
 * reasons should be told that once, not handed a 422 five times in a row. The
 * caller turns this into a single error whose detail names every line.
 */
function submissionBlockers(lines, { receiptMissing = false, underBooks: under = [] } = {}) {
  const blockers = [];
  for (const u of under) {
    const line = lines.find((l) => l.costing_line_id === u.costing_line_ids[0]);
    blockers.push({
      costing_line_id: line ? line.costing_line_id : null,
      label: line ? line.label : null,
      kind: "BOOKS",
      detail: `accounts for ${u.missing} less than the books already hold`,
    });
  }
  for (const l of lines) {
    if (l.reason_missing) {
      blockers.push({
        costing_line_id: l.costing_line_id,
        label: l.label,
        kind: "REASON",
        detail: `over budget by ${round2(-l.variance)}`,
      });
    }
    if (l.proof_missing) {
      blockers.push({
        costing_line_id: l.costing_line_id,
        label: l.label,
        kind: "PROOF",
        detail: "needs a supporting document",
      });
    }
    if (l.day_missing) {
      blockers.push({
        costing_line_id: l.costing_line_id,
        label: l.label,
        kind: "DAY",
        detail: "needs the day its money left",
      });
    }
  }
  // Said once: a line that waits for its own document says it already.
  if (receiptMissing && !blockers.some((b) => b.kind === "PROOF")) {
    blockers.push({ costing_line_id: null, label: null, kind: "RECEIPT", detail: "needs a receipt for the cash that was spent" });
  }
  return blockers;
}

/**
 * The debit side of a settlement receipt (15530, §2.2 "advance justified":
 * Dr 6xx / 4731 / 2x, Cr 581).
 *
 * `amount` is what this receipt retires from ONE advance; it is shared across
 * the sheet's lines by their actual spend, the last line taking the rounding
 * so the legs add up to `amount` exactly. Each share lands on the line's own
 * account (`accountOf(line)`): 4731 for a débours, which carries the file and
 * no VAT, else the purchase rule's expense, with the line's own VAT split to
 * `vatAccountOf(line)`, the account its charge names, by the same net/TTC ratio
 * the grid uses.
 *
 * This replaced a 4731 debit for the whole receipt AND a separate
 * Dr expense / Cr bank per line, which posted every operations cost twice:
 * once out of the bank, once out of the advance.
 *
 * Pure, so the arithmetic is pinned by a test without a database.
 */
function receiptSplit({ lines = [], amount, accountOf, vatAccountOf = () => null, onVat = () => {}, dossierId = null, decimals }) {
  const total = round2(amount);
  const spent = lines.filter((l) => Number(l.actual_ttc) > 0);
  if (!(total > 0) || !spent.length) return [];
  const weight = spent.reduce((a, l) => a + Number(l.actual_ttc), 0);
  const out = [];
  let running = 0;
  spent.forEach((l, i) => {
    const share = i === spent.length - 1 ? round2(total - running) : round((total * Number(l.actual_ttc)) / weight, decimals);
    running = round2(running + share);
    if (!(share > 0)) return;
    const account = accountOf(l);
    const base = {
      account_code: account, dossier_id: dossierId,
      dictionary_item_id: l.dictionary_item_id || null, is_disbursement: l.is_disbursement === true,
    };
    const gross = Number(l.budget_ttc) || 0;
    const net = Number(l.net) || 0;
    const vatAccount = vatAccountOf(l);
    // A supplier's invoice on the line says its VAT; with none, the budget does.
    const byBudget = gross > 0 && net > 0 && net < gross ? net / gross : 1;
    const ratio = l.is_disbursement || !vatAccount ? 1 : l.invoiced_net_share ?? byBudget;
    if (ratio < 1) {
      const ht = round(share * ratio, decimals);
      if (ht > 0) out.push({ ...base, amount: ht });
      if (round2(share - ht) > 0) {
        out.push({ account_code: vatAccount, amount: round2(share - ht), dossier_id: null });
        onVat(l, round2(share - ht));
      }
    } else {
      out.push({ ...base, amount: share });
    }
  });
  return out;
}

/* ═══════════════════════ Variance over time ══════════════════════════════
 *
 * Pure arithmetic over settled files; the service half (what counts, currency,
 * dates) is in `dossier_reconciliation.variance.js`, which explains the three
 * figures. Percentages are of the quoted price and are computed from the SUMS,
 * never averaged from the files': ten small files at 40% and one large one at
 * 2% did not earn 36%.
 */

/** Where a file's money went, when it did not go as planned.
 *    PRICE  sold below its own budget; the price was too low before work began
 *    SPEND  the price covered the budget; the job cost more than it
 *    BOTH   both */
function causeOf({ planned_margin: planned, overspend }) {
  const price = planned < 0;
  const spend = overspend > 0;
  if (price && spend) return "BOTH";
  if (price) return "PRICE";
  return spend ? "SPEND" : null;
}

/** One settled file, in the report's currency. */
function fileVariance(row) {
  const quoted = round2(row.quoted);
  const budget = round2(row.budget);
  const actual = round2(row.actual);
  const figures = {
    quoted, budget, actual,
    planned_margin: round2(quoted - budget),
    actual_margin: round2(quoted - actual),
    overspend: round2(actual - budget),
  };
  return {
    dossier_id: row.dossier_id,
    ref: row.ref,
    title: row.title || null,
    client_id: row.client_id || null,
    client_name: row.client_name || null,
    service_type_id: row.service_type_id || null,
    service_en: row.service_en || null,
    service_fr: row.service_fr || null,
    settled_at: row.settled_at,
    month: row.month,
    ...figures,
    actual_margin_percent: pct(figures.actual_margin, quoted),
    cause: causeOf(figures),
  };
}

/** The sums over a set of files, and how many files they are based on. */
function varianceTotals(files = []) {
  const sum = (k) => round2(files.reduce((s, f) => s + num(f[k]), 0));
  const quoted = sum("quoted");
  const planned = sum("planned_margin");
  const actual = sum("actual_margin");
  return {
    files: files.length,
    quoted,
    budget: sum("budget"),
    actual: sum("actual"),
    planned_margin: planned,
    planned_margin_percent: pct(planned, quoted),
    actual_margin: actual,
    actual_margin_percent: pct(actual, quoted),
    overspend: sum("overspend"),
  };
}

/** Every month of the window, in order, including the ones with no file: a gap
 *  in the work is not a gap in the calendar. */
function varianceByMonth(files = [], months = []) {
  return months.map((month) => ({ month, ...varianceTotals(files.filter((f) => f.month === month)) }));
}

/**
 * By service or by client, the ones earning least first: this is read to decide
 * whose next price to raise. Files with no service or client recorded are one
 * group with a null key, never dropped, so every table adds up to the total.
 */
function varianceGroups(files = [], { keyOf, nameOf }) {
  const groups = new Map();
  for (const f of files) {
    const key = keyOf(f) || null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  return [...groups]
    .map(([key, list]) => ({ key, ...nameOf(list[0]), ...varianceTotals(list) }))
    .sort((a, b) => num(a.actual_margin_percent) - num(b.actual_margin_percent) || b.quoted - a.quoted);
}

const PAPER = { en: "Supporting document", fr: "Justificatif" };
const KINDS = { ...TYPE_WORDS, COST_PROOF: { en: "Receipt", fr: "Reçu" } };
/** Written by a machine: a record's reference, a UUID (photos from an iPhone), the vault's own "doc_5b8b39e9…", a hash. A number alone may be the one printed on the paper. */
const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const MACHINE_NAME = [new RegExp(`^(?:[a-z_]+[:_-])?${UUID}$`, "i"), /^doc_[0-9a-f]{12,}$/i, /^(?=.*\d)(?=.*[a-f])[0-9a-f]{16,}$/];
const isMachineName = (name) => {
  const bare = name.replace(/\.[a-z0-9]{2,5}$/i, "");
  return MACHINE_NAME.some((shape) => shape.test(bare));
};

/**
 * What a proof is called on the sheet, the statement and its Excel, in both
 * languages: a supplier's invoice by its number and whose it is, else what
 * somebody wrote about it, else the name of the file they sent, else its kind.
 * Never where the vault keeps it: our copy of a supplier's invoice printed as
 * "supplier_invoice:2c6120b5-…" (seen on a statement, 01/01/2027).
 */
function proofName(d) {
  const number = d.supplier_ref || d.bill_number;
  const whose = d.supplier_name || d.bill_supplier;
  if (number || whose) {
    const named = (word) => [[word, number].filter(Boolean).join(" "), whose].filter(Boolean).join(", ");
    return { en: named(TYPE_WORDS.SUPPLIER_INVOICE.en), fr: named(TYPE_WORDS.SUPPLIER_INVOICE.fr) };
  }
  const given = [d.note, d.title, d.original_name].map((name) => String(name || "").trim()).find((name) => name && !isMachineName(name));
  if (given) return { en: given, fr: given };
  const kind = { en: d.doc_type_name_en || d.doc_type_name_fr, fr: d.doc_type_name_fr || d.doc_type_name_en };
  return kind.en ? kind : KINDS[d.doc_type] || PAPER;
}

module.exports = {
  proofName,
  causeOf, fileVariance, varianceTotals, varianceByMonth, varianceGroups,
  DEFAULT_ALLOWANCE, allowanceFrom, reasonRequired,
  lineView, summarise, submissionBlockers, spentFromAdvance, notInBooks, cashByRequest, underBooks, overInstalments, carriedFor, hasInvoice, invoicedVat, fileMoney, vatOnCash, vatDue, sameVat, vatToMove, actualHt, pct, round2, inFrancs, receiptSplit,
};
