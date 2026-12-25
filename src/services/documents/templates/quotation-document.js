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
 * PRICE print the family as one row (two when it mixes disbursements with our
 * fees, which are taxed differently: client-headings.js). A family it does not
 * name prints one row, as every quotation printed before. The numbers come
 * from the lines either way (a PRICE family's lines already carry the typed
 * price, spread by the editor), so the rows always add up to the totals.
 *
 * ── WHAT THE TOTAL IS MADE OF ──────────────────────────────────────────────
 *
 * A quotation with our own services and charges paid for the client says each
 * beside the total (owner, 23/12/2026, QUO-02): the services and their VAT, the
 * charges passed on and none. A charge passed on is billed at what we really
 * pay, its supplier's VAT included, and the sentence under the total says so.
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
const { withVat, vatRows, rateOf } = require("./vat-amounts");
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

/**
 * A charge we only pass on says so beside its name, and one sentence under the
 * total says why its VAT is 0: a client read it as a missing tax (22/12/2026).
 * The portal shows the same two words beside the line.
 */
const AT_COST = { en: "At cost", fr: "Débours" };
const AT_COST_WHY = {
  en: "Amounts we pay to third parties on your behalf. They are billed at cost, with no VAT added.",
  fr: "Sommes que nous payons à des tiers pour votre compte. Elles sont facturées à leur coût réel, sans TVA ajoutée.",
};
const AT_COST_WITH_VAT_WHY = {
  en: "Amounts we pay to third parties on your behalf. They are billed at cost, the VAT they charge us included, with no VAT added.",
  fr: "Sommes que nous payons à des tiers pour votre compte. Elles sont facturées à leur coût réel, TVA de ces tiers comprise, sans TVA ajoutée.",
};
const NATURE = {
  taxed: { en: "Services, taxed", fr: "Prestations taxées" },
  services: { en: "Services", fr: "Prestations" },
  passed_on: { en: "Paid on your behalf, no VAT", fr: "Débours, sans TVA" },
};

const lang2 = (cfg) => (cfg.language === "fr" ? "fr" : "en");
/** A label's words in the sheet's language, not escaped: the sheet escapes what it prints. */
const pick = (label, cfg) => label[lang2(cfg)];

const modeOf = (billing, key) => {
  const m = billing && typeof billing === "object" ? billing[key] : null;
  return shared.FAMILY_MODES.includes(m) ? m : shared.DEFAULT_FAMILY_MODE;
};

/** A quantity as typed: whole numbers whole, at most three decimals, grouped like the amounts beside it (kit `money`). */
const qtyText = (qty, cfg) => {
  const n = Number(qty);
  if (!Number.isFinite(n)) return "";
  const out = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 }).format(n);
  return lang2(cfg) === "fr" ? out : out.replace(",", ".");
};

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
const vatTotal = (data) => (data.totals ? data.totals.vat_total : null);

/** The lines with their VAT in money beside them, adding up to the VAT total (vat-amounts.js). */
function taxedLines(data, cfg) {
  const all = data.lines || [];
  return withVat(all, { total: vatTotal(data), decimals: k.decimalsOf(currencyOf(data, cfg), cfg) }) || all;
}

/**
 * The price table's rows, family by family, in the document's family order:
 * `{ kind: "family" | "line" | "group", label, qty, unit, amount, tax, vat,
 * is_disbursement, named }`: `tax` the rate, `vat` the amount, `named` when the
 * label already says it is a disbursement. The client portal lists these very
 * rows, so its page and the download cannot disagree.
 */
function priceRows(data, cfg, lines = taxedLines(data, cfg)) {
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
        const amount = l.amount !== undefined && l.amount !== null ? Number(l.amount) : Number(l.qty || 1) * Number(l.unit || 0);
        rows.push({ kind: "line", label: lineName(l, lang), qty: Number(l.qty), unit: Number(l.unit || 0), amount, tax: l.is_disbursement ? null : l.tax, vat: l.vat ?? 0, is_disbursement: l.is_disbursement === true });
      }
    } else {
      for (const g of groupLines(f.lines, lang, registry, null)) {
        rows.push({ kind: "group", label: g.label, qty: null, unit: null, amount: g.amount, tax: g.tax, vat: g.vat ?? 0, is_disbursement: g.is_disbursement, named: g.mixed });
      }
    }
  }
  return rows;
}

const passedOn = (lines) => lines.filter((l) => l && l.is_disbursement === true);

/**
 * What the total is made of, `[{ label, amount }]` in the order it adds up: the
 * services, their VAT and the charges paid for the client when there are both,
 * one subtotal and its VAT when there is only one kind. The client portal
 * prints these very rows.
 */
function totalRows(data, cfg, lines = taxedLines(data, cfg)) {
  const t = data.totals || {};
  const vat = vatRows(lines, t.vat_total, { decimals: k.decimalsOf(currencyOf(data, cfg), cfg) });
  const subtotal = Number(t.service_ht || 0);
  const passed = passedOn(lines);
  const ours = lines.filter((l) => l && l.is_disbursement !== true);
  if (!passed.length || !ours.length) return [{ label: { en: "Subtotal", fr: "Total HT" }, amount: subtotal }, ...vat];
  const theirs = passed.reduce((n, l) => n + (has(l.amount) ? Number(l.amount) : Number(l.qty || 1) * Number(l.unit || 0)), 0);
  const label = ours.every((l) => rateOf(l) > 0) ? NATURE.taxed : NATURE.services;
  return [{ label, amount: subtotal - theirs }, ...vat, { label: NATURE.passed_on, amount: theirs }];
}

/** The sentence that says why a charge passed on has no VAT, in both languages; null when there is none. */
function atCostWhy(data) {
  const passed = passedOn(data.lines || []);
  if (!passed.length) return null;
  return passed.some((l) => Number(l.supplier_vat) > 0) ? AT_COST_WITH_VAT_WHY : AT_COST_WHY;
}

/** What the tenant calls the currency: its symbol when it has one ("FCFA"), else the code. */
const unitOf = (ccy, cfg) => (cfg.currencies && cfg.currencies[ccy] && cfg.currencies[ccy].symbol) || ccy;

/**
 * The priced rows and the totals, built once from the record. The currency is
 * named in the headings and on the total, never on every line.
 */
function pricing(data, cfg) {
  const ccy = currencyOf(data, cfg);
  const lines = taxedLines(data, cfg);
  const rows = priceRows(data, cfg, lines).map((r) => (r.kind === "family"
    ? { kind: "group", label: r.label }
    : {
      label: r.label,
      tag: r.is_disbursement && !r.named ? pick(AT_COST, cfg) : null,
      qty: r.kind === "line" ? qtyText(r.qty, cfg) : "",
      unit: r.kind === "line" ? k.figure(r.unit, ccy, cfg) : "",
      tax: k.figure(r.vat, ccy, cfg),
      amount: k.figure(r.amount, ccy, cfg),
      indent: r.kind === "line",
    }));
  const t = data.totals || {};
  return {
    rows,
    ccy,
    itemised: rows.some((r) => r.qty || r.unit),
    at_cost: atCostWhy(data),
    totals: {
      cells: totalRows(data, cfg, lines).map((r) => [r.label, k.figure(r.amount, ccy, cfg)]),
      total: k.figure(t.total_ttc, ccy, cfg),
      amount: Number(t.total_ttc || 0),
    },
  };
}

/** The price table: quantity and unit price only when a family shows its lines. */
function priceTable({ rows, ccy, itemised }, cfg) {
  const inUnit = (label) => s.inCurrency(label, unitOf(ccy, cfg));
  return s.table([
    { key: "label", label: { en: "Description", fr: "Désignation" } },
    itemised ? { key: "qty", label: { en: "Qty", fr: "Qté" }, num: true } : null,
    itemised ? { key: "unit", label: inUnit({ en: "Unit Price", fr: "Prix unitaire" }), num: true } : null,
    { key: "tax", label: inUnit({ en: "VAT", fr: "TVA" }), num: true },
    { key: "amount", label: inUnit({ en: "Amount", fr: "Montant HT" }), num: true },
  ], rows);
}

/** The payment days, in words. */
function paymentText(days, cfg) {
  if (days === null || days === undefined) return null;
  const n = Number(days);
  return n === 0
    ? pick({ en: "On receipt of invoice", fr: "À réception de facture" }, cfg)
    : pick({ en: `${n} days from invoice`, fr: `${n} jours à compter de la facture` }, cfg);
}

/** How to say yes, and who to talk to, in one row. */
function acceptBlock(data, cfg) {
  const how = data.share_open
    ? { en: "Accept or decline this quotation from the link you received, where you can also download it. Acceptance is signed online.", fr: "Acceptez ou déclinez ce devis depuis le lien reçu, où vous pouvez aussi le télécharger. L'acceptation se signe en ligne." }
    : { en: "To accept this quotation, sign and return it, or reply to the email it came with.", fr: "Pour accepter ce devis, signez-le et retournez-le, ou répondez au courriel qui l'accompagne." };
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
    box(has(client) ? { en: `For ${client}`, fr: `Pour ${client}` } : { en: "For the Client", fr: "Pour le client" }, seals.filter(theirs), null),
  ]);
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
  const { totals } = price;
  const decimals = cfg.currencies && cfg.currencies[price.ccy] ? cfg.currencies[price.ccy].decimals : null;
  // A seal carries the QR (one per page, §3.12a), so the foot then prints none.
  const signed = Array.isArray(d.seals) && d.seals.length > 0;
  return s.print({
    title: TITLE,
    number: has(d.number) ? d.number : pick(DRAFT, cfg),
    docTitle: `${pick(TITLE, cfg)} ${has(d.number) ? d.number : ""}`.trim(),
    blocks: [
      s.facts([
        [{ en: "Prepared for", fr: "À l'attention de" }, party.name, { span: 2, sub: (party.lines || []).filter(has).join(" · ") }],
        [{ en: "Date", fr: "Date" }, k.dateFmt(d.date)],
        [{ en: "Valid until", fr: "Valable jusqu'au" }, k.dateFmt(d.valid_until)],
        [{ en: "Subject", fr: "Objet" }, d.subject || d.title, { span: 2 }],
        [{ en: "Payment", fr: "Paiement" }, paymentText(d.payment_terms_days, cfg)],
        [{ en: "Version", fr: "Version" }, Number(d.version) > 1 ? String(d.version) : null],
      ]),
      priceTable(price, cfg),
      s.summary(totals.cells, {
        label: s.inCurrency({ en: "Total", fr: "Total TTC" }, unitOf(price.ccy, cfg)),
        value: totals.total,
        words: cfg.show && cfg.show.words === false ? null : s.amountInWords(totals.amount, price.ccy, cfg, decimals),
      }),
      price.at_cost ? s.text(null, [{ label: AT_COST, text: pick(price.at_cost, cfg) }]) : null,
      s.pair([
        cfg.show && cfg.show.notes === false ? null : s.text(SECTION_TITLE.notes, [{ typed: d.notes }]),
        s.text(SECTION_TITLE.terms, [{ typed: d.terms }]),
      ]),
      acceptBlock(d, cfg),
      signatures(d, cfg, entity),
    ],
    foot: { verify: signed ? null : verify },
  }, cfg, entity);
}

const sampleParty = { name: "CIMENCAM SA", lines: ["Douala, Cameroun", "NIU P012345678"] };
const sampleData = {
  number: "DEV-2026-0042", date: "2026-07-27", valid_until: "2026-08-27", currency: "XAF",
  title: "Sea freight and clearance, Douala to N'Djamena", party: sampleParty, payment_terms_days: 30,
  lines: [
    { label: "Sea freight, 40ft container", qty: 2, unit: 450000, tax: 19.25, amount: 900000, client_heading_code: "FREIGHT_CARRIER", client_heading_en: "Freight & Carrier Charges", client_heading_fr: "Fret et Frais du Transporteur", client_heading_sort: 30 },
    { label: "Customs disbursement", qty: 1, unit: 320000, tax: 0, tax_rate: null, amount: 320000, is_disbursement: true, client_heading_code: "CUSTOMS_FORMALITIES", client_heading_en: "Customs Formalities", client_heading_fr: "Formalités Douanières", client_heading_sort: 10 },
  ],
  family_billing: { FREIGHT_CARRIER: "LINES" },
  totals: { service_ht: 1220000, vat_total: 173250, total_ttc: 1393250 },
  notes: "Prices include:\n- port handling in Douala\n- one customs declaration\n\nNot included:\n1. demurrage after 10 free days\n2. inspection fees",
  terms: "Disbursements are invoiced at cost, on receipts.",
  contact: { name: "Sales Desk", email: "sales@example.com", phone: null },
};

module.exports = { build, pricing, priceRows, totalRows, atCostWhy, lineName, sampleData, TITLE, SECTION_TITLE };
