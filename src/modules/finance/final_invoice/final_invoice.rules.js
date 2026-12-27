/**
 * Final invoice (MOD-51) — pure, DB-free rules.
 *
 * THE PRICED DOCUMENT IS THE SOURCE OF THE PRICE (§2.7).
 *
 * `PATCH /final-invoices/:id` accepted any lines at any prices. Nothing checked
 * them against the offer the client actually agreed to, so cost figures lifted
 * off a costing sheet could be billed as if they were prices — which is what
 * happened to invoice fb7db2f3: three lines, 95.7M, at cost, zero margin, no
 * VAT. Closing the qty/price defect (§2.2) stops the numbers being MANGLED on
 * the way in; it does nothing about them being the WRONG NUMBERS.
 *
 * The chain is meant to be costing → simulation → quotation → invoice. The
 * quotation is the only document in it a client has seen and accepted, so it is
 * the only one entitled to set a price.
 *
 * WHAT IS COMPARED, AND WHAT IS NOT
 *
 *   unit_price      MUST match the accepted quotation. This is the contract. On
 *                   a charge passed on it is what one unit costs with the
 *                   supplier's VAT (15775), so neither part can hide a change
 *                   in the other.
 *   is_disbursement MUST match. A charge quoted as pass-through cannot be
 *                   re-billed as taxable revenue (it changes what the client
 *                   owes, and the DB forbids tax on it either way).
 *   qty             FREE up to what was quoted. 38 containers cleared against 40
 *                   quoted is an ordinary fact of the job, and they may be billed
 *                   in parts, on one invoice or on several. Above the quantity
 *                   AND the amount quoted, all the file's invoices together, the
 *                   client pays more than they accepted (E2E-117): somebody says
 *                   why.
 *
 * An extra line NOT on the quotation is a violation: that is precisely how an
 * unagreed charge reaches a client's bill. So is one quoted line billed twice,
 * on the same invoice or on two.
 *
 * A charge paid for the client may be billed at what the file really paid
 * instead (`atRealCost`): nothing is added to it either way.
 */
"use strict";

const { lineMoney, rounding: { round, units, sumOf } } = require("@praxis/shared");
const { expectedRegistrations } = require("@praxis/shared/data/registrations");
const { moneyText, quantityText } = require("../../../shared/text/figures");
const { dayFirst } = require("../../../shared/date/day-first");

/** The unit price a line is actually asking for, in either payload shape. */
function unitPriceOf(ln) {
  return ln.unit_price !== undefined ? Number(ln.unit_price) : Number(ln.amount);
}

/** The line in the shape `lineMoney` reads, worked out from its figures. */
const asked = (ln) => ({ ...ln, line_ht: null, unit_price: unitPriceOf(ln), qty: ln.unit_price !== undefined ? ln.qty ?? 1 : 1 });

/** What one unit of the line asks the client for: its price, and the supplier's VAT on a charge passed on. */
function unitAskedOf(ln) {
  const price = unitPriceOf(ln);
  if (!Number.isFinite(price) || ln.is_disbursement !== true) return price;
  const line = asked(ln);
  return lineMoney.unitBilled(line, lineMoney.lineAmount(line, 2));
}

const cents = (n) => units(n, 2);

/**
 * How far rounding alone can move the price of one. The supplier's VAT is a
 * whole number of francs for the line, so for 2 boxes it is not always twice
 * what it was for 1.
 */
const roundingOf = (ln, decimals) => 0.5 / 10 ** decimals / (Number(ln.qty) || 1);

const wordsOf = (label) => String(label || "").trim().replace(/\s+/g, " ").toLowerCase();

const known = (ln) => ({
  item: ln.dictionary_item_id || null, box: ln.container_type_ref_id || null, words: wordsOf(ln.label), price: cents(unitAskedOf(ln)),
});

/** What two lines must share, the surest first: each is tried for every line before the next one is. */
const SAME_CHARGE = [["box", "words", "price"], ["box", "words"], ["box", "price"], ["box"], ["words", "price"], ["words"], ["price"], []];
const TYPED_BY_HAND = [["words", "price"], ["words"], ["price"]];

/** A line's quantity in whole ten-thousandths, as it is stored. */
const quantityOf = (ln) => units(Number(asked(ln).qty) || 1, 4);

/**
 * The quoted line each invoice line bills, and each quoted line once: on one
 * line whatever its quantity, or on several that together do not go past the
 * quantity quoted.
 *
 * By the catalogue item, then by the container type (0663): a quotation may
 * price "THC" differently for a 20' and a 40', and collapsing those would let
 * the cheaper line justify the dearer one. A charge quoted twice for the same
 * box (two deliveries, two lots) is told apart by its words, then its price.
 *
 * A line Sales typed freely names no catalogue item, so it is known by its
 * words; and by its price once Finance has given it the charge it posts under,
 * which it must have before the invoice can be posted.
 *
 * `first(k, quantity)` says which of several lines quoted alike is taken before
 * the others: the one that still has room for it (`billedAlready`).
 *
 * @returns {{quoted: object|null, by_price?: boolean, taken?: object}[]} one for
 *   each line: `by_price` when nothing but the price says so, which a person
 *   checks; `taken`, the quoted line that other lines of this invoice bill
 *   already
 */
function matchQuoted(lines, quotedLines, { first = () => true } = {}) {
  const billed = lines.map(known);
  const offered = quotedLines.map(known);
  const named = new Set(offered.map((o) => o.item).filter(Boolean));
  const mayBe = (l, o) => (o.item ? l.item === o.item : !named.has(l.item));
  const left = quotedLines.map(quantityOf);
  const claimed = new Set();
  const found = lines.map(() => null);
  const pass = (keys, typed, inParts) => billed.forEach((l, i) => {
    if (found[i]) return;
    const quantity = quantityOf(lines[i]);
    const alike = offered.flatMap((o, k) =>
      (!o.item === typed && (inParts ? left[k] >= quantity : !claimed.has(k)) && mayBe(l, o) && keys.every((key) => l[key] === o[key]) ? [k] : []));
    if (!alike.length) return;
    const at = alike.find((k) => first(k, quantity)) ?? alike[0];
    claimed.add(at);
    left[at] -= quantity;
    found[i] = { quoted: quotedLines[at], by_price: typed && !keys.includes("words") };
  });
  for (const inParts of [false, true]) {
    for (const keys of SAME_CHARGE) pass(keys, false, inParts);
    for (const keys of TYPED_BY_HAND) pass(keys, true, inParts);
  }
  // One line too many: the quoted line it repeats, told apart the same way.
  const repeated = (l) => {
    const ways = [...SAME_CHARGE.map((keys) => [keys, false]), [["words", "price"], true], [["words"], true]];
    for (const [keys, typed] of ways) {
      const k = offered.findIndex((o) => !o.item === typed && (!typed || o.words) && mayBe(l, o) && keys.every((key) => l[key] === o[key]));
      if (k >= 0) return quotedLines[k];
    }
    return undefined;
  };
  return found.map((f, i) => f || { quoted: null, taken: repeated(billed[i]) });
}

/**
 * The charges these lines bill at what the file really paid for them (owner,
 * 23/12/2026): paid for the client on the accepted quotation too, and coming to
 * the cost recorded on the file, its supplier's VAT included, less what the
 * file's other invoices bill of it. To the franc, and over all the lines of a
 * charge: one supplier bill may cover two boxes in one amount.
 *
 * @param {object[]} costs  repo.realCosts
 * @returns {Set<string>} their catalogue items
 */
function atRealCost(lines, quotedLines, costs, { decimals }) {
  const passedOn = (rows) => new Set(rows.filter((l) => l.is_disbursement === true && l.dictionary_item_id).map((l) => String(l.dictionary_item_id)));
  const agreed = passedOn(quotedLines);
  const paid = new Map(costs.map((c) => [String(c.dictionary_item_id), units(round(c.recorded, decimals) - round(c.billed, decimals), decimals)]));
  return new Set([...passedOn(lines)].filter((id) => {
    if (!agreed.has(id) || !(paid.get(id) > 0)) return false;
    const here = sumOf(lines.filter((l) => String(l.dictionary_item_id) === id).map((l) => lineMoney.lineAmount(asked(l), decimals)), decimals);
    return Math.abs(units(here, decimals) - paid.get(id)) <= 1;
  }));
}

/** What the invoices of a file bill of one thing: the amount, and on which of them. */
const tally = () => ({ amount: 0, on: new Map() });

/** Adds what one paper bills. A credit note takes it away from the invoice it corrects. */
function count(sum, paper, amount, decimals) {
  const signed = paper.credit ? -amount : amount;
  sum.amount = sumOf([sum.amount, signed], decimals);
  const at = sum.on.get(paper.bills);
  if (at) at.amount = sumOf([at.amount, signed], decimals);
  else if (!paper.credit) {
    const { invoice_id: id, doc_number: number, status, day } = paper;
    sum.on.set(paper.bills, { invoice_id: id, doc_number: number, status, day, amount });
  }
}

/** The invoices still billing something of it, credit notes deducted. */
const papersOf = (sum) => [...sum.on.values()].filter((p) => p.amount > 0);

/** Which of the lines quoted alike has room left for a quantity, once the file's other invoices took theirs. */
const roomLeft = (quotedLines, already) => (k, quantity) => already[k].quantity + quantity <= quantityOf(quotedLines[k]);

/**
 * What the file's other invoices bill of each quoted line already (E2E-117),
 * one still in draft included. Two deliveries quoted alike are billed one after
 * the other. A credit note gives back what it is worth at the price quoted,
 * whatever quantity it states: it is often written as one amount.
 *
 * @param {object[]} papers  repo.otherInvoices: the invoices, oldest first, then their credit notes
 * @returns {{quantity: number, amount: number, lines: number, on: Map}[]} one for
 *   each quoted line, its quantity in ten-thousandths
 */
function billedAlready(papers, quotedLines, { decimals }) {
  const already = quotedLines.map(() => ({ ...tally(), quantity: 0, lines: 0 }));
  for (const paper of papers) {
    const first = paper.credit ? (k) => already[k].amount > 0 : roomLeft(quotedLines, already);
    matchQuoted(paper.lines, quotedLines, { first }).forEach((m, i) => {
      const k = quotedLines.indexOf(m.quoted || m.taken);
      if (k < 0) return;
      const amount = lineMoney.lineAmount(paper.lines[i], decimals);
      const agreed = lineMoney.lineAmount(quotedLines[k], decimals);
      const quantity = paper.credit && agreed > 0 ? Math.round((quantityOf(quotedLines[k]) * amount) / agreed) : quantityOf(paper.lines[i]);
      count(already[k], paper, amount, decimals);
      // Never below nothing: a note worth more than was billed of the line leaves no more than was quoted.
      already[k].amount = Math.max(already[k].amount, 0);
      already[k].quantity = Math.max(already[k].quantity + (paper.credit ? -quantity : quantity), 0);
      already[k].lines += 1;
    });
  }
  return already;
}

/**
 * The same invoices read charge by charge, for the invoice window to say what
 * is billed already, whether a quotation was accepted or not. `quoted` is what
 * the quotation holds of the charge, null when it does not name it.
 */
function billedByCharge(papers, quotedLines, { decimals }) {
  const charges = new Map();
  for (const paper of papers) {
    for (const l of paper.lines) {
      if (!l.dictionary_item_id) continue;
      const id = String(l.dictionary_item_id);
      if (!charges.has(id)) charges.set(id, tally());
      count(charges.get(id), paper, lineMoney.lineAmount(l, decimals), decimals);
    }
  }
  return [...charges].filter(([, sum]) => sum.amount > 0).map(([id, sum]) => {
    const offered = quotedLines.filter((q) => String(q.dictionary_item_id) === id);
    return {
      dictionary_item_id: id, billed: sum.amount, on: papersOf(sum),
      quoted: offered.length ? sumOf(offered.map((q) => lineMoney.lineAmount(q, decimals)), decimals) : null,
    };
  });
}

/** What an invoice is called in a sentence: its number, or its day until it has one. */
const paperName = ({ doc_number: number, status, day }) =>
  number || (status === "DRAFT" ? `a draft of ${dayFirst(day)}` : `an invoice of ${dayFirst(day)} waiting for approval`);

/**
 * The quoted lines these bill above what the client accepted, the file's other
 * invoices counted (E2E-117). Both the quantity and the amount have to pass
 * what was quoted: boxes billed in two parts, or a price agreed lower for more
 * of them, ask nothing the client did not accept. A charge paid for the client
 * is free up to what the file really paid for it, the other side of
 * `atRealCost`.
 *
 * @param {object[]} matched  matchQuoted, of these lines
 * @param {object[]} already  billedAlready
 * @param {object[]} costs    repo.realCosts
 */
function aboveQuoted(lines, matched, quotedLines, already, { decimals, costs }) {
  const amountOf = (at) => sumOf(at.map((i) => lineMoney.lineAmount(asked(lines[i]), decimals)), decimals);
  const all = lines.map((_, i) => i);
  const paidBack = new Set(costs.filter((c) => {
    const here = amountOf(all.filter((i) => lines[i].is_disbursement === true && String(lines[i].dictionary_item_id) === String(c.dictionary_item_id)));
    return units(here, decimals) + units(c.billed, decimals) <= units(c.recorded, decimals) + 1;
  }).map((c) => String(c.dictionary_item_id)));
  return quotedLines.flatMap((q, k) => {
    const at = all.filter((i) => matched[i].quoted === q);
    if (!at.length || paidBack.has(String(lines[at[0]].dictionary_item_id))) return [];
    const quantity = at.reduce((sum, i) => sum + quantityOf(lines[i]), already[k].quantity);
    const agreed = lineMoney.lineAmount(q, decimals);
    const asks = units(already[k].amount, decimals) + units(amountOf(at), decimals);
    // Every line is rounded on its own: a franc apart for each is no more than was quoted.
    if (quantity <= quantityOf(q) || asks <= units(agreed, decimals) + at.length + already[k].lines) return [];
    const i = at[at.length - 1];
    const label = lines[i].label || `line ${i + 1}`;
    const on = papersOf(already[k]);
    if (on.length) {
      return [{
        line_no: i + 1, label, code: "ALREADY_BILLED", quoted: agreed, billed: already[k].amount, on,
        message: `"${label}" is already billed on ${on.map(paperName).join(", ")}: ${moneyText(already[k].amount)} of the ${moneyText(agreed)} quoted`,
      }];
    }
    const [here, offered] = [quantity / 1e4, quantityOf(q) / 1e4];
    return [{
      line_no: i + 1, label, code: "ABOVE_QUOTED", quoted: offered, billed: here,
      message: `"${label}" is billed for ${quantityText(here)}, and ${quantityText(offered)} were quoted`,
    }];
  });
}

/**
 * reconcileAgainstQuotation(lines, quotedLines, opts) → { ok, violations[] }
 *
 * Pure. `opts.tolerance` is an absolute money tolerance on unit price
 * (default 0.01 — one centime, so rounding never trips it, but a real
 * repricing does). `opts.decimals` are those of the invoice's currency, and
 * `opts.converted` says the quoted prices were worked out from another one: a
 * price for one is then itself rounded. `opts.atCost` names the charges billed
 * at what the file really paid (`atRealCost`), whose price is that and not the
 * quoted one. `opts.already` is what the file's other invoices bill of each
 * quoted line (`billedAlready`), and `opts.costs` what the file paid
 * (`repo.realCosts`): without the first, only the lines themselves are compared.
 */
function reconcileAgainstQuotation(lines = [], quotedLines = [], opts = {}) {
  const tolerance = Number.isFinite(Number(opts.tolerance)) ? Number(opts.tolerance) : 0.01;
  const { decimals = 2, converted = false, atCost = new Set(), already = null, costs = [] } = opts;
  const violations = [];
  const matched = matchQuoted(lines, quotedLines, already ? { first: roomLeft(quotedLines, already) } : {});
  lines.forEach((ln, i) => {
    const at = ln.label || `line ${i + 1}`;
    const { quoted, taken } = matched[i];
    // One line too many still answers for its price: a reason for the quantity does not cover another price.
    const q = quoted || taken;
    const paid = atCost.has(String(ln.dictionary_item_id));
    if (!q) {
      violations.push({ line_no: i + 1, label: at, code: "NOT_QUOTED", message: `"${at}" is not on the accepted quotation` });
      return;
    }
    if (!quoted) {
      if (paid) return;
      violations.push({
        line_no: i + 1, label: at, code: "QUOTED_ONCE", quoted: Number(taken.qty) || 1,
        message: `"${at}" is billed on several lines that together pass the quantity quoted (${Number(taken.qty) || 1}): remove the extra one, or correct the quantities`,
      });
    }
    if (!Number.isFinite(unitAskedOf(ln))) {
      violations.push({ line_no: i + 1, label: at, code: "NO_PRICE", message: `"${at}" states no price` });
      return;
    }
    const billed = round(unitAskedOf(ln), 2);
    const agreed = round(unitAskedOf(q), 2);
    // Compared in integer centimes, as the margin rules do. Subtracting the
    // majors instead makes 210000.01 - 210000 come out as 0.010000000009313,
    // which a 0.01 tolerance then rejects — a rounding difference reported as
    // a repricing.
    const vatIncluded = lineMoney.supplierVatOf(ln, 2) > 0 || lineMoney.supplierVatOf(q, 2) > 0;
    const allowed = tolerance + (vatIncluded || converted ? roundingOf(ln, decimals) + roundingOf(q, decimals) : 0);
    if (!paid && Math.abs(cents(billed) - cents(agreed)) > cents(allowed)) {
      // Neither figure is the price in the box when a supplier's VAT is in them.
      violations.push({
        line_no: i + 1, label: at, code: "PRICE_MISMATCH", quoted: agreed, billed, vat_included: vatIncluded,
        message: `"${at}" was quoted at ${moneyText(agreed)} and is being billed at ${moneyText(billed)}${vatIncluded ? ", supplier VAT included" : ""}`,
      });
    }
    const billedNature = ln.is_disbursement === true;
    const agreedNature = q.is_disbursement === true;
    if (billedNature !== agreedNature) {
      violations.push({
        line_no: i + 1, label: at, code: "NATURE_MISMATCH",
        quoted: agreedNature ? "disbursement" : "service",
        billed: billedNature ? "disbursement" : "service",
        message: agreedNature
          ? `"${at}" was quoted as a pass-through disbursement and is being billed as a service`
          : `"${at}" was quoted as a service and is being billed as a pass-through disbursement`,
      });
    }
  });
  if (already) violations.push(...aboveQuoted(lines, matched, quotedLines, already, { decimals, costs }));
  return { ok: violations.length === 0, violations };
}

/** What says how much is billed and nothing else: more than was quoted, on one line, on several or on several invoices. */
const QUANTITIES = new Set(["ABOVE_QUOTED", "ALREADY_BILLED", "QUOTED_ONCE"]);

/**
 * Whether these differences are only ever a larger quantity, at the price the
 * client accepted (E2E-117). Whoever prepares the invoice then writes why, for
 * its approver to read. Another price or a charge nobody quoted changes what
 * was agreed, and takes somebody who approves invoices.
 */
const onlyQuantities = (violations) => violations.length > 0 && violations.every((v) => QUANTITIES.has(v.code));

/** What a line asks the client for, before it is saved. */
const amountAsked = (ln, decimals) => lineMoney.lineAmount(asked(ln), decimals);

/**
 * The client this invoice bills without a tax number (NIU), or null when there
 * is nothing to say (E2E-84). The person is told, may add it, and may go on
 * without it: never a refusal (owner, 24/12/2026). A client who pays tax abroad
 * has no NIU to give, nor has one in a country that issues none.
 *
 * @param {object} known  repo.clientTaxNumber
 */
function missingTaxNumber(known) {
  if (!known || known.niu) return null;
  const home = String(known.company_country || "").toUpperCase();
  const country = String(known.country || "").toUpperCase() || home;
  if (country !== home) return null;
  if (!expectedRegistrations({ country, kind: "client" }).some((r) => r.kind === "NIU")) return null;
  return {
    client_id: known.client_id, client: known.client, country,
    declared_none: known.declared_none === true, waiting: known.waiting === true,
  };
}

module.exports = {
  reconcileAgainstQuotation, matchQuoted, atRealCost, billedAlready, billedByCharge, onlyQuantities, amountAsked, unitPriceOf, missingTaxNumber,
};
