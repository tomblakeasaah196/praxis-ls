/**
 * The quotation, printed (end-to-end test 17/12/2026, rows E2E-11 and E2E-12;
 * owner: "We were supposed to get just the quotation worksheet here", "No more
 * Full Proposal. We have just the commercial terms").
 *
 * ── ONE DOCUMENT ───────────────────────────────────────────────────────────
 *
 *   the letterhead, the client, the title
 *   the price table, family by family, then the totals
 *   Notes            as typed: bullets print as bullets, numbering as numbers
 *   Terms            the validity date, the payment days, the terms text
 *   How to Accept    how to say yes, and who to talk to
 *
 * The Full Proposal's sections (Your Needs, Our Solution, Scope of Services,
 * Case Stories) are gone. A quotation stored with them prints without them;
 * its old Terms words were copied to `terms` by migration 15550.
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
 * ── ONE LANGUAGE PER SHEET ─────────────────────────────────────────────────
 *
 * `cfg.language` is the sheet's one language: English or French, never both
 * (LNG-01). Dates are day-first through `k.dateFmt`; nothing here prints a
 * dash a client reads.
 */
"use strict";

const k = require("./kit");
const { groupLines, resolveHeading, familyRank } = require("./client-headings");
const { listHtml } = require("./list-text");
const { quotation: shared } = require("@praxis/shared");

const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";

const TITLE = { en: "Quotation", fr: "Devis" };
const DRAFT = { en: "Draft", fr: "Brouillon" };

/** Section titles: English chrome in Title Case, French in sentence case. */
const SECTION_TITLE = {
  pricing: { en: "Pricing", fr: "Tarification" },
  notes: { en: "Notes", fr: "Notes" },
  terms: { en: "Terms", fr: "Conditions" },
  next_steps: { en: "How to Accept", fr: "Pour accepter" },
};

const COLS = [
  { key: "label", label: { en: "Description", fr: "Désignation" } },
  { key: "qty", label: { en: "Qty", fr: "Qté" }, num: true },
  { key: "unit", label: { en: "Unit Price", fr: "Prix unitaire" }, num: true },
  { key: "amount", label: { en: "Amount", fr: "Montant HT" }, num: true },
  { key: "tax", label: { en: "VAT", fr: "TVA" }, num: true },
];

const lang2 = (cfg) => (cfg.language === "fr" ? "fr" : "en");
const tr = (pair, cfg) => k.t(pair, lang2(cfg));
const colon = (cfg) => (lang2(cfg) === "fr" ? " : " : ": ");

const modeOf = (billing, key) => {
  const m = billing && typeof billing === "object" ? billing[key] : null;
  return shared.FAMILY_MODES.includes(m) ? m : shared.DEFAULT_FAMILY_MODE;
};

const taxText = (tax, cfg) => (has(tax) ? `${String(tax).replace(".", lang2(cfg) === "fr" ? "," : ".")}%` : "");
/** A quantity as typed: whole numbers whole, at most three decimals, grouped the reader's way. */
const qtyText = (qty, cfg) => {
  const n = Number(qty);
  if (!Number.isFinite(n)) return "";
  return new Intl.NumberFormat(lang2(cfg) === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 3 }).format(n);
};

/**
 * The price table's rows, family by family, in the document's family order:
 * `{ kind: "family" | "line" | "group", label, qty, unit, amount, tax }`.
 * Exported because the parity test reads the same rows.
 */
function priceRows(data, cfg) {
  const lang = lang2(cfg);
  const registry = data.client_headings || [];
  const rank = familyRank(data.family_order);
  const display = (data.lines || []).map((l) => (l && l.tax_rate !== undefined ? { ...l, tax: l.tax_rate } : l));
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
        rows.push({ kind: "line", label: l.label, qty: Number(l.qty), unit: Number(l.unit || 0), amount, tax: l.is_disbursement ? null : l.tax });
      }
    } else {
      for (const g of groupLines(f.lines, lang, registry, null)) {
        rows.push({ kind: "group", label: g.label, qty: null, unit: null, amount: g.amount, tax: g.tax });
      }
    }
  }
  return rows;
}

/** The priced rows and the totals ladder, built once from the record. */
function pricing(data, cfg) {
  const ccy = data.currency || cfg.base_currency || "XAF";
  const rows = priceRows(data, cfg).map((r) => ({
    kind: r.kind,
    label: r.label,
    qty: r.kind === "line" ? qtyText(r.qty, cfg) : "",
    unit: r.kind === "line" ? k.money(r.unit, ccy, cfg) : "",
    amount: r.kind === "family" ? "" : k.money(r.amount, ccy, cfg),
    tax: r.kind === "family" ? "" : taxText(r.tax, cfg),
  }));
  const t = data.totals || {};
  const totals = [
    [{ fr: "Total HT", en: "Subtotal" }, k.money(t.service_ht, ccy, cfg)],
    [{ fr: "TVA", en: "VAT" }, k.money(t.vat_total, ccy, cfg)],
    [{ fr: "Total TTC", en: "Total" }, k.money(t.total_ttc, ccy, cfg), { grand: true }],
  ];
  return { rows, totals, ccy };
}

function priceTable(rows, cfg) {
  const th = COLS.map((c) => `<th class="${c.num ? "num" : ""}">${tr(c.label, cfg)}</th>`).join("");
  const body = rows.map((r) => (r.kind === "family"
    ? `<tr class="q-fam"><td colspan="${COLS.length}">${k.esc(r.label)}</td></tr>`
    : `<tr class="${r.kind === "line" ? "q-line" : ""}">${COLS.map((c) => `<td class="${c.num ? "num" : ""}">${k.esc(r[c.key])}</td>`).join("")}</tr>`)).join("");
  return `<table class="items"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

function termsHtml(data, cfg) {
  const lines = [];
  if (data.valid_until) {
    lines.push(`${tr({ en: "Valid until", fr: "Valable jusqu'au" }, cfg)}${colon(cfg)}${k.esc(k.dateFmt(data.valid_until))}`);
  }
  if (data.payment_terms_days !== null && data.payment_terms_days !== undefined) {
    const n = Number(data.payment_terms_days);
    lines.push(n === 0
      ? `${tr({ en: "Payment", fr: "Paiement" }, cfg)}${colon(cfg)}${tr({ en: "on receipt of invoice", fr: "à réception de facture" }, cfg)}`
      : `${tr({ en: "Payment", fr: "Paiement" }, cfg)}${colon(cfg)}${n} ${tr({ en: "days from invoice", fr: "jours à compter de la facture" }, cfg)}`);
  }
  return [lines.length ? `<p class="q-p">${lines.join("<br>")}</p>` : "", listHtml(data.terms, { cls: "q-p" })].join("");
}

function nextStepsHtml(data, cfg) {
  const how = data.share_open
    ? tr({ en: "Accept or decline this quotation from the link you received, where you can also download it. Acceptance is signed online.", fr: "Acceptez ou déclinez ce devis depuis le lien reçu, où vous pouvez aussi le télécharger. L'acceptation se signe en ligne." }, cfg)
    : tr({ en: "To accept this quotation, sign and return it, or reply to the email it came with.", fr: "Pour accepter ce devis, signez-le et retournez-le, ou répondez au courriel qui l'accompagne." }, cfg);
  const c = data.contact || {};
  const who = [c.name, c.email, c.phone].filter(has).map(k.esc).join(" · ");
  return `<p class="q-p">${how}</p>${who ? `<p class="q-p">${tr({ en: "Your contact", fr: "Votre contact" }, cfg)}${colon(cfg)}${who}</p>` : ""}`;
}

const STYLE = () => `<style>
  .q-cover { padding: 14px 0 6px; }
  .q-cover h1 { font-size: 22px; line-height: 1.2; margin: 0 0 4px; }
  .q-p { margin: 0 0 8px; }
  ul.q-p, ol.q-p { margin: 0 0 8px; padding-left: 20px; }
  ul.q-p ul.q-p, ul.q-p ol.q-p, ol.q-p ol.q-p, ol.q-p ul.q-p { margin: 2px 0 2px; }
  ul.q-p li, ol.q-p li { margin: 0 0 2px; }
  .q-pricing { break-inside: avoid; }
  table.items tr.q-fam td { font-weight: 600; padding-top: 10px; border-bottom: 0; }
  table.items tr.q-line td:first-child { padding-left: 18px; }
  .q-notes, .q-terms { break-inside: avoid; }
</style>`;

/**
 * Build the sheet. `data` is template.service loadRecord's QUOTATION record:
 * the signed fields (number, date, valid_until, party, lines, totals) plus the
 * document's own (title, notes, terms, payment days, family billing, contact).
 */
function build(data, cfg, entity, verify) {
  const d = data || {};
  const { rows, totals } = pricing(d, cfg);
  const meta = [
    [{ fr: "Date", en: "Date" }, k.dateFmt(d.date)],
    d.valid_until ? [{ fr: "Valable jusqu'au", en: "Valid until" }, k.dateFmt(d.valid_until)] : null,
    d.version && Number(d.version) > 1 ? [{ fr: "Version", en: "Version" }, String(d.version)] : null,
  ].filter(Boolean);
  const number = has(d.number) ? d.number : tr(DRAFT, cfg);

  const parts = [
    STYLE(),
    k.standardHead(entity, cfg, { title: TITLE, number, meta }),
    has(d.title) ? `<div class="q-cover"><h1 class="accent">${k.esc(d.title)}</h1></div>` : "",
    k.parties([
      { label: { fr: "Émetteur", en: "From" }, name: entity.legal_name, lines: [entity.address, entity.niu && `NIU ${entity.niu}`] },
      { label: { fr: "À l'attention de", en: "Prepared for" }, name: d.party && d.party.name, lines: (d.party && d.party.lines) || [] },
    ], cfg),
    k.section(SECTION_TITLE.pricing, `<div class="q-pricing">${priceTable(rows, cfg)}${k.totals(totals, cfg)}</div>`, cfg),
  ];
  const notes = listHtml(d.notes, { cls: "q-p" });
  if (notes) parts.push(k.section(SECTION_TITLE.notes, `<div class="q-notes">${notes}</div>`, cfg));
  const terms = termsHtml(d, cfg);
  if (terms) parts.push(k.section(SECTION_TITLE.terms, `<div class="q-terms">${terms}</div>`, cfg));
  parts.push(k.section(SECTION_TITLE.next_steps, nextStepsHtml(d, cfg), cfg));

  // A quotation accepted by signature carries the client's seal, and the seal
  // carries the QR (one per page, §3.12a), so the footer then prints none.
  const seals = Array.isArray(d.seals) ? d.seals : [];
  parts.push(
    seals.length ? seals.map((sig) => k.sealBlock(sig, cfg, { titled: true })).join("") : k.signatureBlock(cfg),
    k.standardFoot(entity, cfg, seals.length ? null : verify),
  );
  return k.shell(`${tr(TITLE, cfg)} ${has(d.number) ? d.number : ""}`.trim(), parts.join(""), cfg);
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

module.exports = { build, pricing, priceRows, sampleData, TITLE, SECTION_TITLE };
