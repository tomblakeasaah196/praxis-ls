/**
 * THE PRICED PAPERS, on the approved design (sheet.js; owner, 22/12/2026): the
 * invoice, the credit note, the proforma, the purchase order, our copy of a
 * supplier's bill and the purchase request.
 *
 *   the letterhead, the name and the number
 *   facts            who it is for, the dates, the operations file
 *   the prices       one row a family on a paper a client reads, else line by line
 *   the total        what it is made of beside it, the total itself in words
 *   what comes off   an advance or a tax withheld, and what is then paid
 *   bank details     on a paper somebody pays
 *   notes and terms, one box for each party to sign, the same height signed or not
 *
 * ── ONE READING OF THE LINES ───────────────────────────────────────────────
 *
 * The rows, what the total is made of and the total come from `priced` below,
 * so they agree and add up as they are read (printed-amounts.js). The VAT
 * column is an amount, never a rate, and goes when the paper does not know each
 * line's VAT (vat-amounts.js). The currency is named in the headings and in each
 * box under the table (owner and CEO, 27/12/2026, QUO-3), never on every line.
 *
 * Only the page reads these figures: the record, and what a signature covers,
 * stay as they were written.
 */
"use strict";

const { rounding } = require("@praxis/shared");
const k = require("./kit");
const s = require("./sheet");
const { groupLines, withUnits } = require("./client-headings");
const { withVat, vatRows, amountOf } = require("./vat-amounts");
const { partsOf, rowsReaching, takenOff } = require("./printed-amounts");
const { madeOf } = require("./client-totals");
const letterhead = require("../../../modules/master/entity-letterhead.service");

const { L, has } = s;
const DRAFT = L("Brouillon", "Draft");

const pick = (label, cfg) => (cfg.language === "fr" ? label.fr : label.en);
const currencyOf = (data, cfg) => data.currency || cfg.base_currency || "XAF";
/** What the tenant calls the currency: its symbol when it has one ("FCFA"), else the code. */
const unitOf = (ccy, cfg) => (cfg.currencies && cfg.currencies[ccy] && cfg.currencies[ccy].symbol) || ccy;
/** The decimals an amount is written out with: the record's own when it says, else the currency's. */
const wordDecimals = (data, ccy, cfg) => data.currency_decimals ?? (cfg.currencies && cfg.currencies[ccy] ? cfg.currencies[ccy].decimals : null);

/** An amount taken off what stands before it. Nothing at all prints "0", never "-0" (E2E-101). */
const less = (amount, ccy, cfg) => {
  const v = rounding.round(Number(amount) || 0, k.decimalsOf(ccy, cfg));
  return `${v > 0 ? "-" : ""}${k.figure(v || 0, ccy, cfg)}`;
};

/**
 * The VAT rate a line is taxed at: its own tax code's rate (`tax_rate`) when
 * the loader supplied one, else the legacy `tax`.
 *
 * Why two fields. `tax` is part of the signed canonical payload (v1), which
 * must never change, and the invoice and quotation loaders have always put
 * 19.25 there for every taxable line, and the quotation even on disbursements.
 * Correcting `tax` would make every signed document with an exempt or
 * pass-through line read as AMENDED. So the true rate travels beside it as a
 * field the hash does not read, and only the page uses it.
 */
const displayLines = (lines = []) => (Array.isArray(lines) ? lines : []).map((l) =>
  (l && l.tax_rate !== undefined ? { ...l, tax: l.tax_rate } : l));

/**
 * Everything the page says about money, as numbers: `rows` (each with its
 * `amount` and, when the paper knows it, its `vat`), `subtotal` before VAT,
 * `vat` one row for each rate charged, `made` what the total is made of for a
 * client (client-totals.js) and the `total`.
 *
 * `grouped`: one row for each client heading (14130, QUO-02). The data, and the
 * signature over it, stays the detailed lines. `family_order` (meeting 6, G2)
 * is the order this document chose; absent, the registry's.
 */
function priced(data, cfg, { grouped = false } = {}) {
  const t = data.totals || {};
  const ccy = currencyOf(data, cfg);
  const decimals = k.decimalsOf(ccy, cfg);
  const p = partsOf(data.lines, { services: t.service_ht, passedOn: t.disbursement_total, vat: t.vat_total, total: t.total_ttc }, decimals);
  const known = withVat(data.lines, { total: p.vat, decimals });
  const lines = displayLines(known || data.lines);
  const shown = grouped ? groupLines(lines, cfg.language, data.client_headings, data.family_order) : lines;
  return {
    ccy, decimals, known: Boolean(known),
    rows: withUnits(rowsReaching(shown, p.ht, decimals), { units: data.family_units, decimals }),
    subtotal: p.ht, vat: vatRows(known, p.vat, { decimals }),
    made: madeOf({ lines: known || data.lines, services: p.services, passedOn: p.passedOn, vatTotal: p.vat, decimals }),
    total: p.total ?? t.total_ttc,
  };
}

/** The columns of a complete row, in the words every paper of ours uses. */
const COLUMNS = { ht: L("Total HT", "Total HT"), vat: L("TVA", "VAT"), ttc: L("Total TTC", "Total TTC") };

/**
 * The price table. `complete`: a paper we issue, whose rows each say their total
 * before VAT, their VAT and their total with it (owner, 31/12/2026). A purchase
 * request is an estimate, and our copy of a supplier's bill keeps to theirs.
 */
function priceTable(p, cfg, { complete = false } = {}) {
  const inUnit = (label) => s.inCurrency(label, unitOf(p.ccy, cfg));
  const whole = complete && p.known;
  const quantified = p.rows.some((r) => has(r.qty) || has(r.unit));
  return s.table([
    { key: "label", label: L("Désignation", "Description") },
    quantified ? { key: "qty", label: L("Qté", "Qty"), num: true } : null,
    quantified ? { key: "unit", label: inUnit(L("Prix unitaire", "Unit Price")), num: true } : null,
    whole ? { key: "amount", label: inUnit(COLUMNS.ht), num: true } : null,
    p.known ? { key: "vat", label: inUnit(COLUMNS.vat), num: true } : null,
    whole
      ? { key: "ttc", label: inUnit(COLUMNS.ttc), num: true }
      : { key: "amount", label: inUnit(p.known ? L("Montant HT", "Amount") : L("Montant", "Amount")), num: true },
  ], p.rows.map((r) => ({
    label: r.label,
    qty: has(r.qty) ? s.typedFigure(r.qty, 4, cfg) : "",
    unit: has(r.unit) ? s.unitFigure(r.unit, cfg, p.ccy) : "",
    vat: has(r.vat) ? k.figure(r.vat, p.ccy, cfg) : "",
    amount: k.figure(amountOf(r), p.ccy, cfg),
    ttc: k.figure(amountOf(r) + Number(r.vat || 0), p.ccy, cfg),
  })));
}

/** `[{ label, amount }]` as the cells beside a total, each naming the currency as the total does. */
const cellsOf = (rows, p, cfg) => rows.map((r) => [s.inCurrency(r.label, unitOf(p.ccy, cfg)), k.figure(r.amount, p.ccy, cfg)]);

/** An amount in words, when the sheet prints them: `lead` is what a French paper opens them with. */
function inWords(amount, data, ccy, cfg, lead = null) {
  if (!has(amount) || (cfg.show && cfg.show.words === false)) return null;
  const words = s.amountInWords(amount, ccy, cfg, wordDecimals(data, ccy, cfg));
  return lead && cfg.language === "fr" ? `${lead} ${words}` : words;
}

/** The total, with what it is made of beside it. */
const totalBlock = (rows, p, cfg, { label = L("Total TTC", "Total"), words = null } = {}) =>
  s.summary(cellsOf(rows, p, cfg), { label: s.inCurrency(label, unitOf(p.ccy, cfg)), value: k.figure(p.total, p.ccy, cfg), words });

/**
 * What comes off the total and what is then paid, in one subtraction: `offs` =
 * [[label, amount]]. Null when nothing comes off. `under`: the cells beside the
 * total above it, so the two totals stand one under the other.
 */
function leftBlock(offs, left, p, cfg, { label, words = null, under = 0 }) {
  const list = offs.filter(([, amount]) => Number(amount) > 0);
  if (!list.length) return null;
  const off = takenOff(p.total, list.map(([, amount]) => amount), left, p.decimals);
  return s.summary(list.map(([name], i) => [s.inCurrency(name, unitOf(p.ccy, cfg)), less(off[i], p.ccy, cfg)]), {
    label: s.inCurrency(label, unitOf(p.ccy, cfg)), value: k.figure(left, p.ccy, cfg), words,
  }, { under });
}

/**
 * The client's advance deducted when the invoice was posted, and what it leaves
 * to pay: `{ advance, left, vat }`, or null without one. Each figure as it
 * prints, so the total less the advance is what is left. `vat` is the part of
 * the advance declared as VAT when the money arrived (BIL-03), 0 without one.
 * `deposits` is each one in it, null when the paper has none to list or they do
 * not add up to what is taken off: a list never says another figure than the total.
 */
function advanceOf(d, ccy, cfg) {
  const decimals = k.decimalsOf(ccy, cfg);
  const [total, advance, vat] = [(d.totals || {}).total_ttc, d.advance_received, d.advance_vat || 0].map((v) => rounding.round(v, decimals));
  if (!(advance > 0)) return null;
  const list = (d.deposits || []).map((r) => ({ ...r, amount: rounding.round(r.amount, decimals), vat: rounding.round(r.vat || 0, decimals) }));
  const adds = list.length > 0 && rounding.sumOf(list.map((r) => r.amount), decimals) === advance && rounding.sumOf(list.map((r) => r.vat), decimals) === vat;
  return { advance, left: Math.max(total - advance, 0), vat, deposits: adds ? list : null };
}

/**
 * Where to pay: the account the client portal names too, open and in the
 * paper's own currency first (entity-letterhead.accountToPay), or the one an
 * issued paper kept (`pay_to`). Null when the company has none to pay into, or
 * when either the letterhead or this document's settings switch the bank
 * details off.
 */
function bankDetails(data, cfg, entity) {
  if ((cfg.show && cfg.show.bank === false) || (entity.letterhead_row || {}).show_bank_block === false) return null;
  const accounts = (entity.letterhead_sources || {}).treasuryAccounts || [];
  const a = letterhead.accountOnPaper(entity, accounts, { currency: currencyOf(data, cfg), payTo: data.pay_to });
  if (!a || !(has(a.account_number) || has(a.iban))) return null;
  return s.facts([
    [L("Banque", "Bank"), a.bank_name, { sub: a.branch }],
    [L("Titulaire du compte", "Account Holder"), a.holder_name],
    [L("Numéro de compte", "Account Number"), a.account_number, { mono: true, span: has(a.iban) ? 1 : 2 }],
    [L("SWIFT", "SWIFT"), a.swift_bic, { mono: true }],
    [L("IBAN", "IBAN"), a.iban, { mono: true, span: 2 }],
    [L("Référence à rappeler", "Payment Reference"), data.number, { mono: true, span: 2 }],
  ], { label: L("Coordonnées bancaires", "Bank Details") });
}

/** Notes and terms, side by side when they are as long as each other. */
const wordsBlock = (data, cfg) => s.pair([
  cfg.show && cfg.show.notes === false ? null : s.text(L("Notes", "Notes"), [{ typed: data.notes }]),
  cfg.show && cfg.show.terms === false ? null : s.text(L("Conditions", "Terms"), [{ typed: cfg.terms }]),
]);

const HINT = L("Nom, signature, date et cachet", "Name, signature, date and stamp");

/**
 * Two boxes, ours and the other party's. A seal stands in the box of the party
 * that gave it, so signing never moves the page. `alone`: a paper only we sign,
 * such as a receipt.
 */
function signatures(data, cfg, entity, { them = null, alone = false } = {}) {
  const seals = Array.isArray(data.seals) ? data.seals.filter(Boolean) : [];
  if (!seals.length && !(cfg.show && cfg.show.signature)) return null;
  const theirs = (sig) => !ours(sig);
  const own = cfg.signature || {};
  const box = (title, list, name = null) => ({ title, seals: list, hint: list.length ? null : HINT, name: list.length ? null : name });
  return s.sign([
    box(L(`Pour ${entity.legal_name || "nous"}`, `For ${entity.legal_name || "Us"}`), seals.filter((sig) => !theirs(sig)), [own.name, own.title].filter(has).join(", ")),
    alone ? null : { ...box(has(them) ? L(`Pour ${them}`, `For ${them}`) : L("Pour le client", "For the Client"), seals.filter(theirs)), side: "theirs" },
  ], { show: cfg.boxes });
}

/** Did somebody of ours sign it, rather than the client or the supplier? */
const ours = (sig) => !has(sig.party) || sig.party === "INTERNAL";

/** A row of `signers` that is not one of our people: the client, a supplier, whoever takes the money. */
const outside = (row) => Object.assign(row, { side: "theirs" });

/**
 * The people of the paper, each over the place where they sign: `[[title, name,
 * function, theirs]]`. `theirs(seal)` says which seal is that person's; one that
 * belongs to nobody stands under the others, with its own words. `signable`: the
 * boxes keep the height of a seal, so signing never moves the page. A paper that
 * is only signed by hand needs less. `outside(row)`: the box is somebody else's.
 */
function signers(list, cfg, { seals = [], signable = false } = {}) {
  const given = (Array.isArray(seals) ? seals : []).filter(Boolean);
  if (!given.length && !(cfg.show && cfg.show.signature)) return null;
  const left = new Set(given);
  const boxes = list.filter(Boolean).map((row) => {
    const [title, name, job, theirs] = row;
    const own = theirs ? [...left].filter(theirs) : [];
    own.forEach((sig) => left.delete(sig));
    return {
      title, seals: own, hint: own.length ? null : HINT, name: own.length ? null : [name, job].filter(has).join(", "), side: row.side,
      ...(signable ? {} : { reserve: 26 }),
    };
  });
  const others = [...left].map((sig) => ({ title: L(sig.reason || "Signature", sig.reason || "Signature"), seals: [sig] }));
  // A seal of a box that does not print never reaches here (template.service sealsFor).
  return [s.sign(boxes, { show: cfg.boxes }), s.sign(others)];
}

/**
 * The paper of what has already happened waits for its approver
 * (vault/document_signature/fact-papers.js): the mark across it until then, and
 * the box they sign in. A record whose company asks for no approval has neither.
 */
const NOT_APPROVED = L("NON APPROUVÉ", "NOT APPROVED");
const unapproved = (d) => (d.approval && d.approval.state !== "APPROVED" ? NOT_APPROVED : null);
const approver = (d) => [L("Approuvé par", "Approved By"), d.approved_by_name, k.dateFmt(d.approved_at), ours];

/**
 * One paper. `body(data, cfg, entity)` gives its blocks in reading order; the
 * name, the number and the foot are the same on all of them. A record without a
 * number is a draft, and says so. A moment prints as the day it was where the
 * company is, whoever asked for the paper.
 */
function paper(title, body, { stamp = null, number: numberOf = null, provenance = null, style = "", floor = s.READABLE } = {}) {
  const build = (data, cfg, entity, verify) => {
    const d = data || {};
    const mark = typeof stamp === "function" ? stamp(d) : stamp;
    const sheet = mark && !cfg.watermark ? { ...cfg, watermark: pick(mark, cfg) } : cfg;
    const name = typeof title === "function" ? title(d) : title;
    const number = numberOf ? numberOf(d, sheet) : has(d.number) && !d.draft ? d.number : pick(DRAFT, sheet);
    const signed = Array.isArray(d.seals) && d.seals.filter(Boolean).length > 0;
    return s.print({
      title: name, number, docTitle: `${pick(name, sheet)} ${(numberOf ? number : !d.draft && d.number) || ""}`.trim(),
      blocks: body(d, sheet, entity).flat(), foot: { verify, signed, provenance: provenance ? provenance(d, sheet) : null }, style, floor,
    }, sheet, entity);
  };
  return (data, cfg, ...rest) => (cfg && cfg.time_zone ? k.withTimeZone(cfg.time_zone, () => build(data, cfg, ...rest)) : build(data, cfg, ...rest));
}

module.exports = {
  paper, priced, priceTable, COLUMNS, totalBlock, leftBlock, cellsOf, inWords, advanceOf, bankDetails, wordsBlock, signatures, signers,
  ours, outside, NOT_APPROVED, unapproved, approver, less, unitOf, currencyOf, pick, displayLines, DRAFT, HINT,
};
