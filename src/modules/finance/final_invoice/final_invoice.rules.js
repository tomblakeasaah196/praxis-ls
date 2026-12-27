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
 *   qty             FREE. Quantities are what actually happened — 38 containers
 *                   cleared against 40 quoted is an ordinary fact of the job,
 *                   not a pricing violation. Locking it would force a credit
 *                   note for every real-world variance.
 *
 * An extra line NOT on the quotation is a violation: that is precisely how an
 * unagreed charge reaches a client's bill. So is one quoted line billed twice
 * on the same invoice; in parts it may be, up to the quantity quoted.
 *
 * A charge paid for the client may be billed at what the file really paid
 * instead (`atRealCost`): nothing is added to it either way.
 */
"use strict";

const { lineMoney, rounding: { round, units, sumOf } } = require("@praxis/shared");
const { expectedRegistrations } = require("@praxis/shared/data/registrations");
const { moneyText } = require("../../../shared/text/figures");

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
 * @returns {{quoted: object|null, by_price?: boolean, taken?: object}[]} one for
 *   each line: `by_price` when nothing but the price says so, which a person
 *   checks; `taken`, the quoted line that other lines of this invoice bill
 *   already
 */
function matchQuoted(lines, quotedLines) {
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
    const at = offered.findIndex((o, k) => !o.item === typed && (inParts ? left[k] >= quantity : !claimed.has(k)) && mayBe(l, o) && keys.every((key) => l[key] === o[key]));
    if (at < 0) return;
    claimed.add(at);
    left[at] -= quantity;
    found[i] = { quoted: quotedLines[at], by_price: typed && !keys.includes("words") };
  });
  for (const inParts of [false, true]) {
    for (const keys of SAME_CHARGE) pass(keys, false, inParts);
    for (const keys of TYPED_BY_HAND) pass(keys, true, inParts);
  }
  return found.map((f, i) => f || {
    quoted: null, taken: quotedLines.find((q, k) => mayBe(billed[i], offered[k]) && (offered[k].item || (offered[k].words && offered[k].words === billed[i].words))),
  });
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

/**
 * reconcileAgainstQuotation(lines, quotedLines, opts) → { ok, violations[] }
 *
 * Pure. `opts.tolerance` is an absolute money tolerance on unit price
 * (default 0.01 — one centime, so rounding never trips it, but a real
 * repricing does). `opts.decimals` are those of the invoice's currency, and
 * `opts.converted` says the quoted prices were worked out from another one: a
 * price for one is then itself rounded. `opts.atCost` names the charges billed
 * at what the file really paid (`atRealCost`), whose price is that and not the
 * quoted one.
 */
function reconcileAgainstQuotation(lines = [], quotedLines = [], opts = {}) {
  const tolerance = Number.isFinite(Number(opts.tolerance)) ? Number(opts.tolerance) : 0.01;
  const { decimals = 2, converted = false, atCost = new Set() } = opts;
  const violations = [];
  const matched = matchQuoted(lines, quotedLines);
  lines.forEach((ln, i) => {
    const at = ln.label || `line ${i + 1}`;
    const { quoted: q, taken } = matched[i];
    const paid = atCost.has(String(ln.dictionary_item_id));
    if (!q && taken && paid) return;
    if (!q) {
      violations.push(
        taken
          ? {
            line_no: i + 1, label: at, code: "QUOTED_ONCE", quoted: Number(taken.qty) || 1,
            message: `"${at}" is billed on several lines that together pass the quantity quoted (${Number(taken.qty) || 1}): remove the extra one, or put the whole quantity on one line`,
          }
          : { line_no: i + 1, label: at, code: "NOT_QUOTED", message: `"${at}" is not on the accepted quotation` },
      );
      return;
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
        message: `"${at}" was quoted as ${agreedNature ? "a pass-through disbursement" : "a service"} and is being billed as ${billedNature ? "a pass-through disbursement" : "a service"}`,
      });
    }
  });
  return { ok: violations.length === 0, violations };
}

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

module.exports = { reconcileAgainstQuotation, matchQuoted, atRealCost, unitPriceOf, missingTaxNumber };
