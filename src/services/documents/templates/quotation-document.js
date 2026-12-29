/**
 * The quotation, printed (end-to-end test 17/12/2026, rows E2E-11 and E2E-12;
 * owner: "We were supposed to get just the quotation worksheet here", "No more
 * Full Proposal. We have just the commercial terms").
 *
 * ── ONE DOCUMENT, ON ONE PAGE ──────────────────────────────────────────────
 *
 * The approved payslip's look (sheet.js; owner, 22/12/2026):
 *
 *   the letterhead, the name and the number
 *   who it is for, the subject, the date, the validity, the payment days
 *   the prices       family by family, then the totals and the amount in words
 *   Notes            as typed: bullets print as bullets, numbering as numbers
 *   Terms            the terms text, after the totals and after the notes
 *   How to Accept    how to say yes, and who to talk to
 *   two boxes to sign, ours and the client's, the same height before and after
 *
 * The Full Proposal's sections (Your Needs, Our Solution, Scope of Services,
 * Case Stories) are gone. A quotation stored with them prints without them;
 * its old Terms words were copied to `terms` by migration 15590.
 *
 * ── EACH FAMILY ITS WAY ────────────────────────────────────────────────────
 *
 * `data.family_billing` names each family's way (shared FAMILY_MODES):
 * LINES prints every line with its quantity, unit price and amount; TOTAL and
 * PRICE print the family as one row, also when it mixes amounts paid for the
 * client with our fees (client-headings.js). A family it does not name prints
 * one row. A row is plain: nothing beside its name (owner, 25/12/2026). The
 * numbers come from the lines either way (a PRICE family's lines already carry
 * the typed price, spread by the editor), so the rows always add up to the
 * totals.
 *
 * A family on one row says how many and at what price too (owner and CEO,
 * 27/12/2026, QUO-1): the containers of the shipment (`shipment.boxes`), and
 * the family's amount shared between them. An average of its lines would not
 * come to its amount. Where the share is not a price the currency can say, or
 * there is no container, it is one, at the amount.
 *
 * ── WHAT THE TOTAL IS MADE OF ──────────────────────────────────────────────
 *
 * A quotation with our own services and charges paid for the client says each
 * beside the total (owner, 23/12/2026, QUO-02): the services and their VAT, the
 * charges passed on and none (client-totals.js, one rule with the invoice). A
 * charge passed on is billed at what we really pay, its supplier's VAT
 * included.
 *
 * ── IN ANOTHER CURRENCY ────────────────────────────────────────────────────
 *
 * Invoices are in francs, so a quotation in euros or dollars says under its
 * total at which rate its invoice will be made (owner, 23/12/2026, E2E-74). A
 * draft says today's; the rate is fixed when it is approved.
 *
 * ── ONE LANGUAGE PER SHEET ─────────────────────────────────────────────────
 *
 * `cfg.language` is the sheet's one language: English or French, never both
 * (LNG-01). Dates are day-first through `k.dateFmt`; nothing here prints a
 * dash a client reads.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const { groupLines, resolveHeading, familyRank } = require("./client-headings");
const { withVat, amountOf } = require("./vat-amounts");
const { partsOf, rowsReaching } = require("./printed-amounts");
const { madeOf } = require("./client-totals");
const { shipmentBlock } = require("./shipment-block");
const { CLIENT, CLIENT_ADDRESS, shipment } = require("./sample-records");
const { quotation: shared, dictionarySibling } = require("@praxis/shared");

const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";

const TITLE = { en: "Quotation", fr: "Devis" };
const DRAFT = { en: "Draft", fr: "Brouillon" };

/** Section titles: English chrome in Title Case, French in sentence case. */
const SECTION_TITLE = {
  notes: { en: "Notes", fr: "Notes" },
  terms: { en: "Terms", fr: "Conditions" },
  next_steps: { en: "How to Accept", fr: "Pour accepter" },
};

const lang2 = (cfg) => (cfg.language === "fr" ? "fr" : "en");
/** A label's words in the sheet's language, not escaped: the sheet escapes what it prints. */
const pick = (label, cfg) => label[lang2(cfg)];

const modeOf = (billing, key) => {
  const m = billing && typeof billing === "object" ? billing[key] : null;
  return shared.FAMILY_MODES.includes(m) ? m : shared.DEFAULT_FAMILY_MODE;
};

const qtyText = (qty, cfg) => s.typedFigure(qty, 3, cfg);

/**
 * At which rate the invoice will be made, for a quotation in another currency:
 * every invoice is in francs. The client portal says it in the same words.
 */
function rateNote(data, cfg) {
  if (!data.exchange) return null;
  const rate = `1 ${currencyOf(data, cfg)} = ${s.typedFigure(data.exchange.rate, 8, cfg)} XAF`;
  return pick({ en: `${rate}. Your invoice will be in XAF, at this rate.`, fr: `${rate}. Votre facture sera établie en XAF, à ce taux.` }, cfg);
}

const fold = (v) => dictionarySibling.clientLabel(v).toLowerCase();

/**
 * One line's name as the client reads it (E2E-49): never the word for how we
 * book the charge, and in the sheet's language when the line still carries the
 * dictionary's name. A name typed for this client prints as typed. A charge
 * priced per container says which one.
 */
function lineName(l, lang) {
  const listed = [l.dictionary_label_en, l.dictionary_label_fr].filter(has);
  const typed = has(l.label) && !listed.some((name) => fold(name) === fold(l.label));
  const [en, fr] = [l.dictionary_label_en || l.dictionary_label_fr, l.dictionary_label_fr || l.dictionary_label_en];
  const name = typed ? l.label : (lang === "fr" ? fr : en) || l.label;
  return k.withBox(dictionarySibling.clientLabel(name), l.container, lang);
}

const currencyOf = (data, cfg) => data.currency || cfg.base_currency || "XAF";
const decimalsFor = (data, cfg) => k.decimalsOf(currencyOf(data, cfg), cfg);

/**
 * What the total is made of (printed-amounts.js), and the lines with their VAT
 * in money beside them (vat-amounts.js). A quotation's own subtotal holds both
 * kinds of charge: what was paid for the client comes off it.
 */
function printedParts(data, cfg) {
  const t = data.totals || {};
  const all = data.lines || [];
  const decimals = decimalsFor(data, cfg);
  const theirs = all.filter((l) => l && l.is_disbursement === true).reduce((n, l) => n + amountOf(l), 0);
  const parts = partsOf(all, { services: has(t.service_ht) ? Number(t.service_ht) - theirs : null, passedOn: theirs, vat: t.vat_total, total: t.total_ttc }, decimals);
  return { ...parts, lines: withVat(all, { total: parts.vat, decimals }) || all };
}

/** A family's quantity and unit price, whose product is always its amount. */
function sharedBetween(amount, boxes, decimals) {
  const n = Math.trunc(Number(boxes)) || 0;
  const units = Math.round(Number(amount) * 10 ** decimals);
  return n > 1 && units % n === 0 ? { qty: n, unit: units / n / 10 ** decimals } : { qty: 1, unit: amount };
}

/**
 * The price table's rows, family by family, in the document's family order:
 * `{ kind: "family" | "line" | "group", label, qty, unit, amount, tax, vat,
 * is_disbursement }`: `tax` the rate, `vat` the amount. The client portal lists
 * these very rows, so its page and the download cannot disagree.
 */
function priceRows(data, cfg, { lines, ht } = printedParts(data, cfg)) {
  const lang = lang2(cfg);
  const registry = data.client_headings || [];
  const rank = familyRank(data.family_order);
  const display = lines.map((l) => (l && l.tax_rate !== undefined ? { ...l, tax: l.tax_rate } : l));
  const families = new Map();
  for (const l of display) {
    const h = resolveHeading(l, registry);
    if (!families.has(h.key)) families.set(h.key, { heading: h, lines: [] });
    families.get(h.key).lines.push(l);
  }
  const ordered = [...families.values()].sort((a, b) =>
    rank(a.heading) - rank(b.heading) || (lang === "fr" ? a.heading.fr : a.heading.en).localeCompare(lang === "fr" ? b.heading.fr : b.heading.en));
  const rows = [];
  for (const f of ordered) {
    const name = lang === "fr" ? f.heading.fr : f.heading.en;
    if (modeOf(data.family_billing, f.heading.key) === "LINES") {
      rows.push({ kind: "family", label: name });
      for (const l of f.lines) {
        rows.push({ kind: "line", label: lineName(l, lang), qty: Number(l.qty), unit: Number(l.unit || 0), amount: amountOf(l), tax: l.is_disbursement ? null : l.tax, vat: l.vat ?? 0, is_disbursement: l.is_disbursement === true });
      }
    } else {
      for (const g of groupLines(f.lines, lang, registry, null)) {
        rows.push({ kind: "group", label: g.label, qty: null, unit: null, amount: g.amount, tax: g.tax, vat: g.vat ?? 0, is_disbursement: g.is_disbursement });
      }
    }
  }
  const decimals = decimalsFor(data, cfg);
  const priced = rowsReaching(rows.filter((r) => r.kind !== "family"), ht, decimals)
    .map((r) => (r.kind === "group" ? { ...r, ...sharedBetween(r.amount, (data.shipment || {}).boxes, decimals) } : r));
  return rows.map((r) => (r.kind === "family" ? r : priced.shift()));
}

/**
 * What the total is made of, `[{ label, amount }]` in the order it adds up
 * (client-totals.js). The client portal prints these very rows.
 */
function totalRows(data, cfg, { lines, services, passedOn, vat } = printedParts(data, cfg)) {
  return madeOf({ lines, services, passedOn, vatTotal: vat, decimals: decimalsFor(data, cfg) });
}

/** What the tenant calls the currency: its symbol when it has one ("FCFA"), else the code. */
const unitOf = (ccy, cfg) => (cfg.currencies && cfg.currencies[ccy] && cfg.currencies[ccy].symbol) || ccy;

/**
 * The priced rows and the totals, built once from the record. The currency is
 * named in the headings and in each box under the table, never on every line.
 */
function pricing(data, cfg) {
  const ccy = currencyOf(data, cfg);
  const parts = printedParts(data, cfg);
  const rows = priceRows(data, cfg, parts).map((r) => (r.kind === "family"
    ? { kind: "group", label: r.label }
    : {
      label: r.label,
      qty: qtyText(r.qty, cfg),
      unit: s.unitFigure(r.unit, cfg, ccy),
      tax: k.figure(r.vat, ccy, cfg),
      amount: k.figure(r.amount, ccy, cfg),
      indent: r.kind === "line",
    }));
  return {
    rows,
    ccy,
    totals: {
      cells: totalRows(data, cfg, parts).map((r) => [s.inCurrency(r.label, unitOf(ccy, cfg)), k.figure(r.amount, ccy, cfg)]),
      total: k.figure(parts.total, ccy, cfg),
      amount: parts.total || 0,
    },
  };
}

/** The price table: how many, at what price, its VAT and its amount, on every row. */
function priceTable({ rows, ccy }, cfg) {
  const inUnit = (label) => s.inCurrency(label, unitOf(ccy, cfg));
  return s.table([
    { key: "label", label: { en: "Description", fr: "Désignation" } },
    { key: "qty", label: { en: "Qty", fr: "Qté" }, num: true },
    { key: "unit", label: inUnit({ en: "Unit Price", fr: "Prix unitaire" }), num: true },
    { key: "tax", label: inUnit({ en: "VAT", fr: "TVA" }), num: true },
    { key: "amount", label: inUnit({ en: "Amount", fr: "Montant HT" }), num: true },
  ], rows);
}

/** The total with what it is made of beside it, in words, and the rate it is invoiced at when it is not in francs. */
function totalBlock({ ccy, totals }, data, cfg) {
  const decimals = cfg.currencies && cfg.currencies[ccy] ? cfg.currencies[ccy].decimals : null;
  return s.summary(totals.cells, {
    label: s.inCurrency({ en: "Total", fr: "Total TTC" }, unitOf(ccy, cfg)),
    value: totals.total,
    words: cfg.show && cfg.show.words === false ? null : s.amountInWords(totals.amount, ccy, cfg, decimals),
    note: rateNote(data, cfg),
  });
}

/** The payment days, in words. */
function paymentText(days, cfg) {
  if (days === null || days === undefined) return null;
  const n = Number(days);
  return n === 0
    ? pick({ en: "On receipt of invoice", fr: "À réception de facture" }, cfg)
    : pick({ en: `${n} days from invoice`, fr: `${n} jours à compter de la facture` }, cfg);
}

/**
 * How to say yes, and who to talk to, in one row. Any of the three will do
 * (owner and CEO, 27/12/2026, QUO-6). The link is in the email that brings the
 * paper; whoever prints it for their manager has no link.
 */
function acceptBlock(data, cfg) {
  const how = {
    en: "To accept, choose what suits you: sign and return this quotation, send us your purchase order, or reply to our email.",
    fr: "Pour accepter, à votre convenance\u00a0: retournez ce devis signé, envoyez-nous votre bon de commande, ou répondez à notre courriel.",
  };
  const c = data.contact || {};
  const [who, ...reach] = [c.name, c.email, c.phone].filter(has);
  return s.facts([
    [SECTION_TITLE.next_steps, pick(how, cfg), { span: 2, plain: true }],
    [{ en: "Your Contact", fr: "Votre contact" }, who, { sub: reach.join("\n") }],
  ], { cols: 3 });
}

/**
 * Two boxes, ours and the client's, the same height signed or not. A seal
 * stands in the box of the party that gave it.
 */
function signatures(data, cfg, entity) {
  const seals = Array.isArray(data.seals) ? data.seals.filter(Boolean) : [];
  if (!seals.length && !(cfg.show && cfg.show.signature)) return null;
  const theirs = (sig) => sig.party !== "INTERNAL";
  const hint = { en: "Name, signature, date and stamp", fr: "Nom, signature, date et cachet" };
  const client = data.party && data.party.name;
  const own = cfg.signature || {};
  const box = (title, list, name) => ({ title, seals: list, hint: list.length ? null : hint, name: list.length ? null : name });
  return s.sign([
    box({ en: `For ${entity.legal_name || "Us"}`, fr: `Pour ${entity.legal_name || "nous"}` }, seals.filter((sig) => !theirs(sig)), [own.name, own.title].filter(has).join(", ")),
    { ...box(has(client) ? { en: `For ${client}`, fr: `Pour ${client}` } : { en: "For the Client", fr: "Pour le client" }, seals.filter(theirs), null), side: "theirs" },
  ], { show: cfg.boxes });
}

/**
 * Build the sheet. `data` is template.service loadRecord's QUOTATION record:
 * the signed fields (number, date, valid_until, party, lines, totals) plus the
 * document's own (title, notes, terms, payment days, family billing, contact).
 */
function build(data, cfg, entity, verify) {
  const d = data || {};
  const party = d.party || {};
  const price = pricing(d, cfg);
  // A seal carries the QR (one per page, §3.12a), so the foot then prints none.
  const signed = Array.isArray(d.seals) && d.seals.length > 0;
  // The shipment it prices has its own block, so a subject made of the service
  // and the route leaves the header; one somebody typed stays.
  const block = shipmentBlock(d, cfg, { paper: "QUOTATION" });
  const subject = block ? d.title : d.subject || d.title;
  return s.print({
    title: TITLE,
    number: has(d.number) ? d.number : pick(DRAFT, cfg),
    docTitle: `${pick(TITLE, cfg)} ${has(d.number) ? d.number : ""}`.trim(),
    blocks: [
      s.facts([
        // Beside the dates and the payment the client has a third of the page: one reference a line.
        [{ en: "Prepared for", fr: "À l'attention de" }, party.name, { span: 2, sub: has(subject) ? s.underName(party.lines) : (party.lines || []).filter(has).join("\n") }],
        [{ en: "Date", fr: "Date" }, k.dateFmt(d.date)],
        [{ en: "Valid until", fr: "Valable jusqu'au" }, k.dateFmt(d.valid_until)],
        [{ en: "Subject", fr: "Objet" }, subject, { span: 2 }],
        [{ en: "Payment", fr: "Paiement" }, paymentText(d.payment_terms_days, cfg)],
        [{ en: "Version", fr: "Version" }, Number(d.version) > 1 ? String(d.version) : null],
      ], has(subject) ? {} : { widths: [4, 2, 3, 0, 3, 12] }),
      block,
      priceTable(price, cfg),
      totalBlock(price, d, cfg),
      s.pair([
        cfg.show && cfg.show.notes === false ? null : s.text(SECTION_TITLE.notes, [{ typed: d.notes }]),
        s.text(SECTION_TITLE.terms, [{ typed: d.terms }]),
      ]),
      acceptBlock(d, cfg),
      signatures(d, cfg, entity),
    ],
    foot: { verify, signed },
  }, cfg, entity);
}

const sampleData = {
  number: "DEV-2026-0042", date: "2026-07-27", valid_until: "2026-08-27", currency: "XAF",
  title: "Sea freight and clearance, Shanghai to N'Djamena", shipment: shipment({ delivery: "N'Djamena" }), party: { name: CLIENT.name, lines: [CLIENT_ADDRESS.address, CLIENT.lines[0]] }, payment_terms_days: 30,
  lines: [
    { label: "Sea freight, 40ft container", qty: 2, unit: 450000, tax: 19.25, amount: 900000, client_heading_code: "FREIGHT_CARRIER", client_heading_en: "Freight & Carrier Charges", client_heading_fr: "Fret et Frais du Transporteur", client_heading_sort: 30 },
    { label: "Customs disbursement", qty: 1, unit: 320000, tax: 0, tax_rate: null, amount: 320000, is_disbursement: true, client_heading_code: "CUSTOMS_FORMALITIES", client_heading_en: "Customs Formalities", client_heading_fr: "Formalités Douanières", client_heading_sort: 10 },
  ],
  family_billing: { FREIGHT_CARRIER: "LINES" },
  totals: { service_ht: 1220000, vat_total: 173250, total_ttc: 1393250 },
  notes: "Prices include:\n- port handling in Douala\n- one customs declaration\n\nNot included:\n1. demurrage after 10 free days\n2. inspection fees",
  terms: "Prices are valid for one shipment, on the dates agreed.",
  contact: { name: "Sales Desk", email: "sales@example.com", phone: null },
};

module.exports = { build, pricing, priceTable, totalBlock, paymentText, priceRows, totalRows, rateNote, lineName, sampleData, TITLE, SECTION_TITLE };
