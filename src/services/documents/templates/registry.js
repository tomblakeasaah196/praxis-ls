/**
 * Template registry (doc/DOCUMENT_TEMPLATES_PLAN.md §5). One entry per docType:
 *   { docType, title, module, build(data, cfg, entity, verify), sampleData, fields, load? }
 * `build` composes the kit into HTML; `sampleData` gives an empty tenant a preview;
 * `load(client, id)` fetches a real record (added per doc; invoice is the exemplar);
 * `fields` documents the doc-specific beautify knobs surfaced by the Studio.
 * Phase 1 = the six core finance/commercial documents.
 */
"use strict";

const { rounding } = require("@praxis/shared");
const k = require("./kit");
const { groupLines } = require("./client-headings");
const { withVat, vatRows } = require("./vat-amounts");
const { partsOf, rowsReaching, takenOff } = require("./printed-amounts");
const { madeOf } = require("./client-totals");
const costingDocument = require("./costing-document");
const orgChartDocument = require("./org-chart-document");
const quotationDocument = require("./quotation-document");
const transitOrderDocument = require("./transit-order-document");
const deliveryNoteDocument = require("./delivery-note-document");
const payslipDocument = require("./payslip");
const salaryAdvanceAgreement = require("./salary-advance-agreement");
const accountOpening = require("./account-opening");
const employmentContract = require("./employment-contract");
const conversationCertificate = require("./conversation-certificate");
const documentFacts = require("./document-facts");

const has = (v) => v !== undefined && v !== null;
/** The day an invoice or a credit note is dated: its own, else the day it was posted (see the loader). */
const datedOn = (d) => k.dateFmt(d.date || d.posted_on);
// The empty-value marker in a cell, not copy.
const NONE = "—";
/** An amount taken off what stands above it. Nothing at all prints "0", never "-0" (E2E-101). */
const less = (amount, ccy, cfg) => {
  const v = rounding.round(Number(amount) || 0, k.decimalsOf(ccy, cfg));
  return `${v > 0 ? "-" : ""}${k.money(v || 0, ccy, cfg)}`;
};

/* ── shared column sets ──────────────────────────────────────────────────── */
const LINE_COLS = [
  { key: "label", label: { fr: "Désignation", en: "Description" } },
  { key: "qty", label: { fr: "Qté", en: "Qty" }, num: true },
  { key: "unit", label: { fr: "P.U.", en: "Unit" }, num: true },
  { key: "tax", label: { fr: "TVA", en: "VAT" }, num: true },
  { key: "amount", label: { fr: "Montant HT", en: "Amount" }, num: true },
];

/** Format a raw line into display strings (money/qty). VAT is an amount, never a rate (vat-amounts.js). */
function fmtLines(lines = [], ccy, cfg = {}) {
  return lines.map((l) => ({
    label: l.label,
    qty: has(l.qty) ? String(l.qty) : "",
    unit: has(l.unit) ? k.money(l.unit, ccy, cfg) : "",
    tax: has(l.vat) ? k.money(l.vat, ccy, cfg) : "",
    amount: k.money(has(l.amount) ? l.amount : (Number(l.qty || 1) * Number(l.unit || 0)), ccy, cfg),
  }));
}

/**
 * The VAT rate a line is taxed at: its own tax code's rate (`tax_rate`) when
 * the loader supplied one, else the legacy `tax`.
 *
 * Why two fields. `tax` is part of the signed canonical payload (v1), which
 * must never change — and the invoice and quotation loaders have always put
 * 19.25 there for every taxable line, and the quotation even on disbursements.
 * Correcting `tax` would make every signed document with an exempt or
 * pass-through line read as AMENDED. So the true rate travels beside it as a
 * field the hash does not read, and only the page uses it.
 */
function displayLines(lines = []) {
  return (Array.isArray(lines) ? lines : []).map((l) =>
    l && l.tax_rate !== undefined ? { ...l, tax: l.tax_rate } : l);
}

/**
 * The priced table and what its total is made of, from one reading of the lines
 * so they agree and add up (printed-amounts.js): `table` is the line table,
 * `subtotal` the total before VAT, `vat` one row for each rate charged, `made`
 * everything above the grand total of a paper a client reads (client-totals.js).
 * The VAT column goes when the document does not know each line's VAT
 * (vat-amounts.js).
 */
function pricedLines(data, ccy, cfg, { grouped = false } = {}) {
  const t = data.totals || {};
  const decimals = k.decimalsOf(ccy, cfg);
  const inMoney = (rows) => rows.map((r) => [r.label, k.money(r.amount, ccy, cfg)]);
  const p = partsOf(data.lines, { services: t.service_ht, passedOn: t.disbursement_total, vat: t.vat_total, total: t.total_ttc }, decimals);
  const known = withVat(data.lines, { total: p.vat, decimals });
  const lines = displayLines(known || data.lines);
  // `grouped`: one printed line per client heading (14130, QUO-02). The data,
  // and the signature over it, stays the detailed lines. `family_order`
  // (meeting 6, G2) is the order this document chose; absent, the registry's.
  const shown = grouped ? groupLines(lines, cfg.language, data.client_headings, data.family_order) : lines;
  return {
    table: k.lineTable(known ? LINE_COLS : LINE_COLS.filter((c) => c.key !== "tax"), fmtLines(rowsReaching(shown, p.ht, decimals), ccy, cfg), cfg),
    subtotal: k.money(p.ht, ccy, cfg),
    vat: inMoney(vatRows(known, p.vat, { decimals })),
    made: inMoney(madeOf({ lines: known || data.lines, services: p.services, passedOn: p.passedOn, vatTotal: p.vat, decimals })),
  };
}

/**
 * Shared builder for the line-item + totals family (invoice / proforma /
 * credit note). `opts`: { title, meta, totalsRows(data, ccy, cfg, priced),
 * notesLabel, words?, received? }: `priced` carries the rows of `pricedLines`
 * above, and `words` adds the amount-in-words block (the legacy PO and invoice
 * both carried it; see kit.wordsBlock), under the title it gives or the kit's.
 * `received` is a paper somebody sent us: it comes from them, to us.
 */
function lineDoc(opts) {
  return (data, cfg, entity, verify) => {
    const ccy = data.currency || cfg.base_currency || "XAF";
    const words = opts.words && cfg.show && cfg.show.words !== false && has(data.amount_in_words)
      ? k.wordsBlock(data.amount_in_words, ccy, cfg, data.currency_decimals ?? k.decimalsOf(ccy, cfg), opts.words === true ? undefined : opts.words)
      : "";
    const signers = opts.signers ? opts.signers(data) : null;
    const sig = signers && signers.length ? k.signerBlock(signers, cfg) : k.signatureBlock(cfg);
    const priced = pricedLines(data, ccy, cfg, { grouped: opts.grouped });
    const us = { name: entity.legal_name, lines: [entity.address, entity.niu && `NIU ${entity.niu}`] };
    const them = { name: data.party && data.party.name, lines: (data.party && data.party.lines) || [] };
    const number = data.draft ? k.t({ fr: "Brouillon", en: "Draft" }, cfg.language) : data.number;
    const body = [
      k.standardHead(entity, cfg, { title: opts.title, number, meta: opts.meta(data) }),
      k.parties(opts.received
        ? [{ label: opts.partyLabel, ...them }, { label: { fr: "Facturé à", en: "Billed to" }, ...us }]
        : [{ label: { fr: "Émetteur", en: "From" }, ...us }, { label: opts.partyLabel || { fr: "Client", en: "Bill to" }, ...them }], cfg),
      priced.table,
      k.totals(opts.totalsRows(data, ccy, cfg, priced), cfg),
      words,
      cfg.show && cfg.show.notes && data.notes ? k.section({ fr: "Notes", en: "Notes" }, `<div class="box">${k.esc(data.notes).replace(/\n/g, "<br>")}</div>`, cfg) : "",
      cfg.show && cfg.show.bank ? k.bankBlock(entity, cfg) : "",
      k.termsBlock(cfg),
      sig,
      k.standardFoot(entity, cfg, verify),
    ].join("");
    return k.shell(k.t(opts.title, cfg.language) + " " + (number || ""), body, cfg);
  };
}

/* ── sample data (shared shape) ──────────────────────────────────────────── */
const sampleParty = { name: "CIMENCAM SA", lines: ["Douala, Cameroun", "NIU P012345678", "contact@cimencam.cm"] };
// Each carries its client heading (14130), so the grouped invoice and quotation
// previews show families rather than one "Other Charges" line.
const FREIGHT = { client_heading_code: "FREIGHT_CARRIER", client_heading_fr: "Fret et Frais du Transporteur", client_heading_en: "Freight & Carrier Charges", client_heading_sort: 30 };
const PORT = { client_heading_code: "PORT_TERMINAL", client_heading_fr: "Frais Portuaires et de Terminal", client_heading_en: "Port & Terminal Charges", client_heading_sort: 40 };
const CUSTOMS = { client_heading_code: "CUSTOMS_FORMALITIES", client_heading_fr: "Formalités Douanières", client_heading_en: "Customs Formalities", client_heading_sort: 10 };
const sampleLines = [
  { label: "Transit maritime, conteneur 40'", qty: 2, unit: 450000, tax: 19.25, amount: 900000, ...FREIGHT },
  { label: "Manutention portuaire", qty: 1, unit: 180000, tax: 19.25, amount: 180000, ...PORT },
  { label: "Débours douane (avance)", qty: 1, unit: 320000, tax: 0, amount: 320000, is_disbursement: true, ...CUSTOMS },
];
const sampleTotals = { service_ht: 1080000, disbursement_total: 320000, vat_total: 207900, total_ttc: 1607900 };

/* ── the six templates ───────────────────────────────────────────────────── */
/** Who a procedure speaks to, in words. The column holds a code. */
function sopAppliesTo(d, cfg = {}) {
  const fr = cfg.language === "fr";
  if (d.scope === "DEPARTMENT" && d.department) return d.department;
  if (d.scope === "DEPARTMENT") return fr ? "Un département" : "One department";
  if (d.scope === "OPERATIONS") return fr ? "Toute personne qui effectue la tâche" : "Whoever performs the task";
  if (d.scope === "COMPANY") return fr ? "Tout le personnel" : "All staff";
  return d.scope;
}

/** A procedure's section, spaced to sit inside its box. */
const sopProse = (html) => String(html || "")
  .replace(/<p>/g, '<p style="margin:0 0 6px">')
  .replace(/<(ul|ol)>/g, '<$1 style="margin:0 0 6px;padding-left:18px">');

/**
 * The client's advance deducted when the invoice was posted, and what it leaves
 * to pay: `{ advance, left }`, or null without one. Each figure as it prints, so
 * the total less the advance is what is left.
 */
function advanceOf(d, ccy, cfg) {
  const [total, advance] = [(d.totals || {}).total_ttc, d.advance_received].map((v) => rounding.round(v, k.decimalsOf(ccy, cfg)));
  return advance > 0 ? { advance, left: Math.max(total - advance, 0) } : null;
}

/**
 * Both under the total (INV-08), which stays what was billed and what a
 * signature covers. Money received since is not here: the paper stays what was
 * issued, and the client's statement follows it.
 */
function afterAdvance(d, ccy, cfg) {
  const off = advanceOf(d, ccy, cfg);
  return off ? [
    [{ fr: "Avance reçue", en: "Advance received" }, less(off.advance, ccy, cfg)],
    [{ fr: "Reste à payer", en: "Left to pay" }, k.money(off.left, ccy, cfg), { grand: true }],
  ] : [];
}

const TEMPLATES = {
  FINAL_INVOICE: {
    docType: "FINAL_INVOICE",
    title: { fr: "Facture", en: "Invoice" },
    module: "finance/final_invoice",
    fields: ["payment terms", "PAID watermark"],
    build: lineDoc({
      // Printed by client heading (14130, meeting 5; one line each, QUO-02): the
      // client reads "Customs Formalities", not the six lines behind it.
      grouped: true,
      title: { fr: "Facture", en: "Invoice" },
      meta: (d) => [[{ fr: "Date", en: "Date" }, datedOn(d)], [{ fr: "Échéance", en: "Due" }, k.dateFmt(d.due)], [{ fr: "Dossier", en: "File" }, d.file_ref]],
      totalsRows: (d, ccy, cfg, { made }) => [
        ...made,
        [{ fr: "Total TTC", en: "Total" }, k.money(d.totals.total_ttc, ccy, cfg), { grand: true }],
        ...afterAdvance(d, ccy, cfg),
      ],
      // The legacy invoice printed "ARRÊTÉE LA PRÉSENTE FACTURE À LA SOMME DE :"
      // (printfi.php): kept, in the document's one language. What is written out
      // is what was billed, never what an advance leaves to pay.
      words: { fr: "Arrêtée la présente facture à la somme de :", en: "Amount in words" },
    }),
    sampleData: { number: "FCT-2026-0001", date: "2026-07-27", due: "2026-08-26", file_ref: "SBX-2026-0001", party: sampleParty, lines: sampleLines, totals: sampleTotals, advance_received: 500000, amount_in_words: sampleTotals.total_ttc, currency: "XAF" },
  },

  PROFORMA_ADVANCE: {
    docType: "PROFORMA_ADVANCE",
    title: { fr: "Facture proforma", en: "Proforma" },
    module: "finance/proforma",
    fields: ["validity note", "advance %"],
    build: lineDoc({
      title: { fr: "Facture proforma", en: "Proforma invoice" },
      meta: (d) => [[{ fr: "Date", en: "Date" }, k.dateFmt(d.date)], [{ fr: "Valable jusqu'au", en: "Valid until" }, k.dateFmt(d.valid_until)], [{ fr: "Acompte", en: "Advance" }, has(d.advance_pct) ? `${d.advance_pct}%` : ""]],
      totalsRows: (d, ccy, cfg, { made }) => [
        ...made,
        [{ fr: "Total TTC", en: "Total" }, k.money(d.totals.total_ttc, ccy, cfg), { grand: true }],
        has(d.advance_pct) ? [{ fr: `Acompte ${d.advance_pct}%`, en: `Advance ${d.advance_pct}%` }, k.money(d.totals.total_ttc * (d.advance_pct / 100), ccy, cfg)] : null,
      ],
    }),
    sampleData: { number: "PRO-2026-0007", date: "2026-07-27", valid_until: "2026-08-10", advance_pct: 40, party: sampleParty, lines: sampleLines, totals: sampleTotals, currency: "XAF" },
  },

  QUOTATION: {
    docType: "QUOTATION",
    title: { fr: "Devis", en: "Quotation" },
    module: "commercial/quotation",
    fields: ["the worksheet's lines by family", "notes", "terms", "accept / e-sign CTA"],
    // One document (E2E-11, 17/12/2026): the lines, each family printed its
    // own way (its lines, one total or one price), the totals, the notes and
    // the terms. One row per family (14130, QUO-02).
    build: (data, cfg, entity, verify) => quotationDocument.build(data, cfg, entity, verify),
    sampleData: quotationDocument.sampleData,
  },

  CREDIT_NOTE: {
    docType: "CREDIT_NOTE",
    title: { fr: "Avoir", en: "Credit note" },
    module: "finance/credit_note",
    fields: ["reason", "red accent"],
    // Its amounts carry no sign, in its lines as in its total: the title and
    // "Credit total" say which way the money goes, as the screen and the email
    // that carries it do. Its lines are the families of the invoice it corrects,
    // so the client finds the same words on both papers (25/12/2026).
    build: lineDoc({
      grouped: true,
      title: { fr: "Avoir", en: "Credit note" },
      meta: (d) => [
        [{ fr: "Date", en: "Date" }, datedOn(d)], [{ fr: "Facture d'origine", en: "Original invoice" }, d.original_ref],
        [{ fr: "Dossier", en: "File" }, d.file_ref], [{ fr: "Motif", en: "Reason" }, d.reason],
      ],
      totalsRows: (d, ccy, cfg, { made }) => [
        ...made,
        [{ fr: "Total avoir TTC", en: "Credit total" }, k.money(d.totals.total_ttc, ccy, cfg), { grand: true }],
      ],
      words: { fr: "Arrêté le présent avoir à la somme de :", en: "Amount in words" },
    }),
    sampleData: { number: "AVR-2026-0003", date: "2026-07-27", original_ref: "FCT-2026-0001", file_ref: "SBX-2026-0001", reason: "Remise commerciale", party: sampleParty, lines: [sampleLines[0]], totals: { service_ht: 900000, vat_total: 173250, total_ttc: 1073250 }, amount_in_words: 1073250, currency: "XAF" },
  },

  PAYMENT_RECEIPT: {
    docType: "PAYMENT_RECEIPT",
    title: { fr: "Reçu de paiement", en: "Payment receipt" },
    module: "finance/smart_receivables",
    fields: ["PAID stamp (default watermark)"],
    build: (data, cfg, entity, verify) => {
      const ccy = data.currency || cfg.base_currency || "XAF";
      const c = { ...cfg, watermark: cfg.watermark || "PAID" };
      const body = [
        k.standardHead(entity, c, { title: { fr: "Reçu de paiement", en: "Payment receipt" }, number: data.number, meta: [[{ fr: "Date", en: "Date" }, k.dateFmt(data.date)], [{ fr: "Mode", en: "Method" }, data.method]] }),
        k.parties([{ label: { fr: "Reçu de", en: "Received from" }, name: data.party && data.party.name, lines: (data.party && data.party.lines) || [] }], c),
        k.section({ fr: "Montant reçu", en: "Amount received" }, `<div class="box" style="font-size:22px;font-weight:700">${k.money(data.amount, ccy, c)}</div>`, c),
        (data.allocations && data.allocations.length)
          ? k.section({ fr: "Imputation", en: "Applied to" }, k.lineTable(
            [{ key: "label", label: { fr: "Facture", en: "Invoice" } }, { key: "amount", label: { fr: "Montant", en: "Amount" }, num: true }],
            data.allocations.map((a) => ({ label: a.label, amount: k.money(a.amount, ccy, c) })), c), c)
          : data.invoice_ref ? k.section({ fr: "Imputation", en: "Applied to" }, `<div class="box">${k.esc(data.invoice_ref)}</div>`, c) : "",
        k.signatureBlock(c),
        k.standardFoot(entity, c, verify),
      ].join("");
      return k.shell("Receipt " + (data.number || ""), body, c);
    },
    sampleData: { number: "REC-2026-0021", date: "2026-07-27", method: "Virement / Bank transfer", amount: 1607900, invoice_ref: "FCT-2026-0001", party: sampleParty, currency: "XAF" },
  },

  /* ── Phase 2 — operations & procurement ──────────────────────────────────── */
  /**
   * BON DE COMMANDE — the supplier-facing PO, rebuilt to the legacy print
   * (print-po.php): payment terms + place of delivery in the meta block, the
   * full totals ladder (HT / VAT / TTC / withholding / advance / NET PAYABLE)
   * the legacy printed, the amount in words, and the remarks box. Every extra
   * row is conditional — a PO with no withholding prints none.
   */
  PURCHASE_ORDER: {
    docType: "PURCHASE_ORDER", title: { fr: "Bon de commande", en: "Purchase order" }, module: "procurement/purchase_order", fields: ["supplier terms", "delivery address", "payment terms", "withholding", "net payable", "amount in words"],
    build: (data, cfg, entity, verify) => {
      const ccy = data.currency || cfg.base_currency || "XAF";
      const terms = data.payment_means
        ? `${data.pay_days > 0 ? `${data.pay_days} ${cfg.language === "fr" ? "jours" : "days"}` : (cfg.language === "fr" ? "immédiat" : "immediate")} (${data.payment_means})`
        : "";
      const priced = pricedLines(data, ccy, cfg);
      const off = [data.air_rate > 0 ? data.totals.withholding : 0, data.adv_paid > 0 ? data.adv_paid : 0];
      const [withheld, advance] = has(data.totals.net_payable) ? takenOff(data.totals.total_ttc, off, data.totals.net_payable, k.decimalsOf(ccy, cfg)) : off;
      const body = [
        k.standardHead(entity, cfg, { title: { fr: "Bon de commande", en: "Purchase order" }, number: data.number, meta: [
          [{ fr: "Date", en: "Date" }, k.dateFmt(data.date)],
          [{ fr: "Livraison", en: "Delivery" }, k.dateFmt(data.delivery_on)],
          [{ fr: "Échéance", en: "Due" }, k.dateFmt(data.due_on)],
          [{ fr: "Conditions de paiement", en: "Payment terms" }, terms || ""],
          [{ fr: "Lieu de livraison", en: "Place of delivery" }, data.delivery_location],
        ].filter((m) => m[1]) }),
        k.parties([
          { label: { fr: "Fournisseur", en: "Supplier" }, name: data.party && data.party.name, lines: (data.party && data.party.lines) || [] },
          { label: { fr: "Destinataire", en: "Ship to" }, name: data.ship_to || entity.legal_name, lines: [data.delivery_location].filter(Boolean) },
        ], cfg),
        priced.table,
        k.totals([
          [{ fr: "Total HT", en: "Subtotal" }, priced.subtotal],
          ...priced.vat,
          [{ fr: "Total TTC", en: "Total" }, k.money(data.totals.total_ttc, ccy, cfg), { grand: true }],
          has(data.air_rate) && data.air_rate > 0 ? [{ fr: `Retenue à la source ${data.air_rate}%`, en: `Withholding ${data.air_rate}%` }, less(withheld, ccy, cfg)] : null,
          has(data.adv_paid) && data.adv_paid > 0 ? [{ fr: "Acompte versé", en: "Advance paid" }, less(advance, ccy, cfg)] : null,
          has(data.totals.net_payable) ? [{ fr: "Net à payer", en: "Net payable" }, k.money(data.totals.net_payable, ccy, cfg), { grand: true }] : null,
        ], cfg),
        cfg.show && cfg.show.words !== false && has(data.amount_in_words) ? k.wordsBlock(data.amount_in_words, ccy, cfg, data.currency_decimals ?? k.decimalsOf(ccy, cfg)) : "",
        data.remarks ? k.section({ fr: "Observations", en: "Remarks" }, `<div class="box">${k.esc(data.remarks).replace(/\n/g, "<br>")}</div>`, cfg) : "",
        k.termsBlock(cfg),
        k.signerBlock([
          { label: { fr: "Émis par", en: "Issued by" }, name: data.issuer_name, title: data.issuer_title },
          { label: { fr: "Approuvé par", en: "Approved by" }, name: data.approver_name, title: data.approver_title },
        ], cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("PO " + (data.number || ""), body, cfg);
    },
    sampleData: { number: "BC-2026-0031", date: "2026-07-27", delivery_on: "2026-08-05", due_on: "2026-08-19", payment_means: "BANK", pay_days: 14, delivery_location: "Entrepôt Douala", party: { name: "Établissements TENOR", lines: ["Douala, Cameroun", "NIU M042116033580Q"] }, lines: sampleLines.slice(0, 2), totals: { service_ht: 1080000, vat_total: 207900, total_ttc: 1287900, withholding: 54000, net_payable: 1233900 }, air_rate: 5, adv_paid: 0, amount_in_words: 1233900, currency: "XAF", remarks: "Livraison en deux tranches." },
  },

  SUPPLIER_INVOICE: {
    docType: "SUPPLIER_INVOICE", title: { fr: "Facture fournisseur", en: "Supplier invoice" }, module: "procurement/supplier_invoice", fields: ["COPY watermark", "amount in words"],
    // Our copy of the supplier's bill: from them, to us, and in the order it is
    // paid (INV-06): the total with VAT, the tax we withhold, what they receive.
    build: (data, cfg, entity, verify) => lineDoc({
      title: { fr: "Facture fournisseur", en: "Supplier invoice" }, partyLabel: { fr: "Fournisseur", en: "Supplier" }, received: true,
      meta: (d) => [[{ fr: "Date", en: "Date" }, k.dateFmt(d.date)], [{ fr: "N° fournisseur", en: "Supplier ref" }, d.supplier_ref], [{ fr: "Échéance", en: "Due" }, k.dateFmt(d.due)], [{ fr: "PO", en: "PO" }, d.po_ref]],
      totalsRows: (d, ccy, _cfg, { subtotal, vat }) => [
        [{ fr: "Total HT", en: "Subtotal" }, subtotal],
        ...vat,
        [{ fr: "Total TTC", en: "Total" }, k.money(d.totals.total_ttc, ccy, cfg), { grand: true }],
        ...(Number(d.totals.wht_total) > 0 ? [
          [{ fr: "Retenue à la source", en: "Tax withheld" }, less(takenOff(d.totals.total_ttc, [d.totals.wht_total], d.totals.net_payable, k.decimalsOf(ccy, cfg))[0], ccy, cfg)],
          [{ fr: "Net à payer", en: "Amount to pay" }, k.money(d.totals.net_payable, ccy, cfg), { grand: true }],
        ] : []),
      ],
      words: true,
      signers: (d) => [{ label: { fr: "Comptabilisé par", en: "Posted by" }, name: d.posted_by_name, title: d.posted_by_title }],
    })(data, { ...cfg, watermark: cfg.watermark || "COPY" }, entity, verify),
    sampleData: { number: "FF-2026-0088", date: "2026-07-27", due: "2026-08-26", supplier_ref: "INV-9921", po_ref: "BC-2026-0031", party: { name: "SDV Cameroun", lines: ["Douala", "NIU M042116033580Q"] }, lines: sampleLines.slice(0, 2), totals: { service_ht: 1080000, vat_total: 207900, wht_total: 54000, total_ttc: 1287900, net_payable: 1233900 }, amount_in_words: 1233900, currency: "XAF" },
  },

  PURCHASE_REQUEST: {
    docType: "PURCHASE_REQUEST", title: { fr: "Demande d'achat", en: "Purchase request" }, module: "procurement/purchase_request", fields: ["approver signatures"],
    build: lineDoc({
      title: { fr: "Demande d'achat", en: "Purchase request" }, partyLabel: { fr: "Demandeur", en: "Requested by" },
      meta: (d) => [[{ fr: "Date", en: "Date" }, k.dateFmt(d.date)], [{ fr: "Service", en: "Department" }, d.department]],
      totalsRows: (d, ccy, cfg) => [[{ fr: "Total estimé", en: "Estimated total" }, k.money(d.totals.total_ttc, ccy, cfg), { grand: true }]],
      signers: (d) => [{ label: { fr: "Demandé par", en: "Requested by" }, name: d.requester_name, title: d.requester_title }],
    }),
    sampleData: { number: "DA-2026-0014", date: "2026-07-27", department: "Opérations", party: { name: "Jean Mballa", lines: ["Chef de quai"] }, lines: sampleLines.slice(0, 2).map(({ tax: _tax, ...l }) => l), totals: { total_ttc: 1080000 }, currency: "XAF" },
  },

  /*
   * The two papers of an operations file, on the approved design: each in its
   * own file, with what it must always say (delivery-note-document.js,
   * transit-order-document.js).
   */
  DELIVERY_NOTE: {
    docType: "DELIVERY_NOTE", title: { fr: "Bon de livraison", en: "Delivery note" }, module: "operations/delivery_note",
    fields: ["containers and seals", "partial-delivery position", "reservations", "received by", "signatory box"],
    /*
     * The covering note. It asks for the ONE thing this document exists to get
     * back (a signed copy with the client's reserves on it) because a delivery
     * note that comes back unsigned is stationery, and an email that does not
     * say what to do with the attachment is how that happens.
     */
    email: {
      subject: {
        fr: "Bon de livraison {number}[[, dossier {dossier_ref}]]",
        en: "Delivery note {number}[[, file {dossier_ref}]]",
      },
      body: {
        fr: "Madame, Monsieur,\n\n"
          + "Veuillez trouver ci-joint le bon de livraison {number}[[ relatif au dossier {dossier_ref}]].\n\n"
          + "Nous vous remercions de bien vouloir contrôler la marchandise à la réception, puis de nous "
          + "retourner un exemplaire signé et cacheté en y portant vos éventuelles réserves.\n\n"
          + "Cordialement,\n{entity_name}",
        en: "Dear Sir or Madam,\n\n"
          + "Please find attached delivery note {number}[[ for file {dossier_ref}]].\n\n"
          + "Kindly check the goods on receipt, then return a signed and stamped copy to us, noting any "
          + "reservations on it.\n\n"
          + "Kind regards,\n{entity_name}",
      },
    },
    build: (data, cfg, entity, verify) => deliveryNoteDocument.build(data, cfg, entity, verify),
    sampleData: deliveryNoteDocument.sampleData,
  },

  TRANSIT_ORDER: {
    docType: "TRANSIT_ORDER", title: { fr: "Ordre de transit", en: "Transit order" }, module: "operations/transit_order",
    fields: ["shipment facts", "customs regime", "insurance & surveyor", "attached documents", "signatory box"],
    /*
     * The covering note. This document is an AUTHORISATION (nothing can be
     * declared until it comes back signed) so the email says that plainly and
     * names the consequence, rather than "please find attached". The clerk
     * reading it is deciding whether to action it today or on Monday.
     */
    email: {
      subject: {
        fr: "Ordre de transit {number}[[, dossier {dossier_ref}]]: signature requise",
        en: "Transit order {number}[[, file {dossier_ref}]]: signature required",
      },
      body: {
        fr: "Madame, Monsieur,\n\n"
          + "Veuillez trouver ci-joint l'ordre de transit {number}[[ relatif au dossier {dossier_ref}]].\n\n"
          + "Nous vous prions de bien vouloir nous le retourner signé et cacheté : il constitue notre "
          + "autorisation d'engager les formalités de dédouanement pour votre compte, qui ne peuvent "
          + "commencer sans lui.\n\n"
          + "Nous restons à votre disposition pour toute précision.\n\n"
          + "Cordialement,\n{entity_name}",
        en: "Dear Sir or Madam,\n\n"
          + "Please find attached transit order {number}[[ for file {dossier_ref}]].\n\n"
          + "Please return it to us signed and stamped: it is our authority to begin the customs "
          + "formalities on your behalf, and they cannot start without it.\n\n"
          + "Do let us know if anything needs clarifying.\n\n"
          + "Kind regards,\n{entity_name}",
      },
    },
    build: (data, cfg, entity, verify) => transitOrderDocument.build(data, cfg, entity, verify),
    sampleData: transitOrderDocument.sampleData,
  },

  /* ── Owner Q16 — the cash-request voucher ─────────────────────────────────
   *
   * DEMANDE DE FONDS. The legacy printed this as an internal finance voucher
   * with a requisitioner grid, a beneficiary and VALIDATED / APPROVED /
   * RECEIVED signature boxes (cash-request.php #print-area). The first rebuild
   * carried the same facts as real data rather than as one hard-coded MD
   * signature image, which was the important half. What it still could not do:
   *
   * · IT SHOWED THE CLAIM WITH NO SIGHT OF THE BUDGET. A cash request is a
   *   DRAW against an approved costing (12771) — the sheet IS the file's
   *   budget — and the approving authority was asked to sign "2 650 000" with
   *   no way to know whether the file had it. Every line now carries Budget /
   *   Claimed / Remaining after, and the block is omitted entirely on an
   *   overhead request, which has no costing and would otherwise print three
   *   empty columns.
   *
   * · IT PRINTED THE ENUM. `PARTIALLY_DISBURSED`, on an A4 page, at a person.
   *   `status_words` is a {fr, en} pair now and the template picks a side —
   *   the costing's lesson, and the same words the register uses on screen.
   *
   * · ITS SIGNATURE BOXES WERE RULED LINES. Three decisions are recorded in
   *   the database (raised, approved, disbursed) and none of them reached the
   *   paper. They print as seals now, with the ruled boxes kept as the
   *   fallback for a voucher nobody has signed yet — a DRAFT taken to a desk
   *   review has nobody to seal it, and a page with neither seals nor lines
   *   cannot be signed at all.
   *
   * · A PART-PAID REQUEST PRINTED AS THOUGH NOTHING HAD MOVED. The payments
   *   table closes that: what was released, when, and what is still to run.
   *
   * · THE JUSTIFICATION TICK WAS INVISIBLE. Whoever takes cash against a
   *   ticked line owes a receipt back (Q17), and that obligation belongs on
   *   the paper they sign, not only on the screen they raised it from. It is a
   *   dagger on the description and one sentence at the foot — the same
   *   grammar the costing uses for (PT) débours, and it costs no column.
   */
  CASH_REQUEST: {
    docType: "CASH_REQUEST", title: { fr: "Demande de fonds", en: "Cash request" }, module: "costing/cash_request",
    fields: ["budget columns", "requisitioner grid", "payments", "seals", "justification marks", "VAT totals"],
    build: (data, cfg, entity, verify) => {
      const lang = cfg.language;
      const ccy = data.currency || cfg.base_currency || "XAF";
      const t = data.totals || {};
      const seals = Array.isArray(data.seals) ? data.seals : [];
      const title = { fr: "Demande de fonds", en: "Cash request" };
      const METHOD_LABEL = {
        CASH: { fr: "Espèces", en: "Cash" }, BANK: { fr: "Virement bancaire", en: "Bank transfer" },
        CHEQUE: { fr: "Chèque", en: "Cheque" }, MOMO: { fr: "Mobile money", en: "Mobile money" },
      };
      const CATEGORY_LABEL = { OPS: { fr: "Opérations", en: "Operations" }, OVH: { fr: "Frais généraux", en: "Overhead" } };

      const meta = [
        [{ fr: "Date", en: "Date" }, k.dateFmt(data.date)],
        [{ fr: "Statut", en: "Status" }, data.status_words ? k.t(data.status_words, lang) : data.status],
        [{ fr: "Dossier", en: "File" }, data.dossier_ref],
        // The legacy's COSTING REF row, kept: this voucher draws on that sheet,
        // and the reader who queries a figure needs to know which one.
        data.costing_ref
          ? [{ fr: "Chiffrage", en: "Costing" }, data.costing_revision > 1 ? `${data.costing_ref} · rév. ${data.costing_revision}` : data.costing_ref]
          : null,
        [{ fr: "Catégorie", en: "Category" }, data.category ? k.t(CATEGORY_LABEL[data.category] || { fr: data.category, en: data.category }, lang) : null],
        [{ fr: "Centre de coût", en: "Cost centre" }, data.cost_center],
        [{ fr: "Bénéficiaire", en: "Beneficiary" }, data.beneficiary],
        data.method ? [{ fr: "Mode de paiement", en: "Payment method" }, k.t(METHOD_LABEL[data.method] || { fr: data.method, en: data.method }, lang)] : null,
      ].filter((m) => m && m[1]);

      /*
       * THE REQUISITIONER. The legacy's grid — name, matricule, department,
       * job title — and one of the few parts of that screen worth copying: a
       * cashier at a window matches a face to a row, and a bare name does not
       * do that. Empty facets are dropped by `factsGrid`, so a request raised
       * by a user with no employee record prints the name alone rather than
       * three dashes.
       */
      const r = data.requisitioner || {};
      const reqCells = [
        // The NAME is not here: `parties` above already carries it, in bold,
        // with their contact. Printing it twice on one page is how a reader
        // learns that this grid is padding — the costing's facts block makes
        // the same omission for the same reason.
        [{ fr: "Matricule", en: "Staff no." }, r.staff_no],
        [{ fr: "Service", en: "Department" }, r.department],
        [{ fr: "Fonction", en: "Job title" }, r.job_title],
      ].filter((c) => c[1]);

      // §3.5 — the method's own fields print on the voucher (the cashier pays
      // against what is written here, not against a memory of the form).
      const md = data.method_details || {};
      const methodLines = Object.entries(md)
        .map(([key, v]) => `<div>${k.esc(key.replace(/_/g, " "))}: <strong>${k.esc(String(v))}</strong></div>`)
        .join("");

      /*
       * THE LINES. The budget three appear only when there is a budget to show
       * — an overhead request has no costing, and three columns of dashes on
       * its voucher would teach the reader to skip the block on the ones that
       * do have it.
       */
      const rows = Array.isArray(data.lines) ? data.lines : [];
      const hasBudget = rows.some((l) => l.budget);
      /*
       * The VAT column appears only when a line actually carries a rate.
       *
       * A cash request claims the costing's own TTC figures, so lines raised
       * since that changed have no rate of their own and the column would be a
       * strip of blanks down an A4 page. Requests approved before it keep
       * theirs, because that is what was approved and what was signed.
       */
      const hasVat = rows.some((l) => has(l.tax) && Number(l.tax) > 0);
      const cols = [
        { key: "label", label: { fr: "Désignation", en: "Description" } },
        { key: "qty", label: { fr: "Qté", en: "Qty" }, num: true },
        { key: "unit", label: { fr: "P.U. (TTC)", en: "Unit (TTC)" }, num: true },
      ].concat(hasVat ? [{ key: "vat", label: { fr: "TVA", en: "VAT" }, num: true }] : []).concat([
        { key: "claim", label: { fr: "Demandé (TTC)", en: "Requested (TTC)" }, num: true },
      ]).concat(hasBudget ? [
        { key: "budget", label: { fr: "Budget", en: "Budget" }, num: true },
        { key: "committed", label: { fr: "Déjà engagé", en: "Claimed" }, num: true },
        { key: "after", label: { fr: "Reste après", en: "Remaining after" }, num: true },
      ] : []);

      const lineRows = rows.map((l) => {
        const amount = has(l.amount) ? Number(l.amount) : Number(l.qty || 1) * Number(l.unit || 0);
        const vatAmount = has(l.tax) && Number(l.tax) > 0 ? (amount * Number(l.tax)) / 100 : null;
        const b = l.budget || null;
        return {
          // A dagger marks the obligation, explained once at the foot. The
          // (PT) mark works the same way on the costing.
          label: (l.justification_required ? "‡ " : "") + String(l.label || ""),
          qty: has(l.qty) ? String(l.qty) : "",
          unit: has(l.unit) ? k.money(l.unit, ccy, cfg) : "",
          vat: vatAmount === null ? "" : k.money(vatAmount, ccy, cfg),
          claim: k.money(has(l.claim) ? l.claim : amount, ccy, cfg),
          budget: b ? k.money(b.approved, ccy, cfg) : "—",
          committed: b ? k.money(b.committed, ccy, cfg) : "—",
          // A negative balance is the whole point of printing the column: it is
          // the figure the approver must refuse (assertFundable enforces it).
          after: b ? k.money(b.after, ccy, cfg) : "—",
        };
      });

      const totalsRows = [
        // Same rule as the column: three rows saying one thing is how a reader
        // learns to skip a totals block.
        hasVat ? [{ fr: "Sous-total", en: "Subtotal" }, k.money(t.subtotal, ccy, cfg)] : null,
        hasVat ? [{ fr: "TVA", en: "VAT" }, k.money(t.vat_total, ccy, cfg)] : null,
        [{ fr: "TOTAL À PAYER", en: "TOTAL PAYABLE" }, k.money(t.total_payable, ccy, cfg), { grand: true }],
        // Only once anything has moved: on an unpaid voucher these two rows
        // would restate the total twice and say nothing.
        Number(data.paid_total) > 0 ? [{ fr: "Déjà décaissé", en: "Already disbursed" }, k.money(data.paid_total, ccy, cfg)] : null,
        Number(data.paid_total) > 0 ? [{ fr: "Reste à décaisser", en: "Balance to disburse" }, k.money(data.balance, ccy, cfg)] : null,
      ];

      /*
       * THE PAYMENTS. A voucher paid in tranches is read to answer "how much is
       * left", so the balance runs down the column rather than being left for
       * the reader to subtract. Each row says whether the cash was acknowledged
       * — the third signature (Q13) — because an unacknowledged tranche is the
       * one the treasurer chases.
       */
      const paymentsHtml = Array.isArray(data.payments) && data.payments.length
        ? k.section({ fr: "Décaissements", en: "Disbursements" }, k.lineTable([
          { key: "no", label: { fr: "N°", en: "No." } },
          { key: "paid_on", label: { fr: "Date", en: "Date" } },
          { key: "amount", label: { fr: "Montant", en: "Amount" }, num: true },
          { key: "balance", label: { fr: "Solde", en: "Balance" }, num: true },
          { key: "received", label: { fr: "Reçu le", en: "Acknowledged" } },
        ], data.payments.map((p) => ({
          no: String(p.no),
          paid_on: k.dateFmt(p.paid_on),
          amount: k.money(p.amount, ccy, cfg),
          balance: k.money(p.balance, ccy, cfg),
          received: p.received_at
            ? `${k.dateFmt(p.received_at)}${p.received_ack_kind === "WET_SCAN" ? " " + k.t({ fr: "(papier)", en: "(paper)" }, lang) : ""}`
            : k.t({ fr: "En attente", en: "Pending" }, lang),
        })), cfg), cfg)
        : "";

      /*
       * THE SEALS. Three, in the order the voucher passed through them, and
       * titled so each names the decision it records rather than simply saying
       * three people signed. `signStrip` because a bare `.seal` is 88mm wide,
       * so three of them stack one per row and spend half a page.
       *
       * Validation is deliberately absent: the owner's rule is that validating
       * is a visa, not a signature (Q20). Finance checks the funds; the three
       * signatories are the requestor, the approver and the disburser.
       */
      const sealHtml = seals.length
        ? k.signStrip(seals.map((sig) => ({
          title: sig.reason || { fr: "Signature", en: "Signature" },
          html: k.sealBlock({ ...sig, reason: null }, cfg, { titled: true, narrow: seals.length > 1 }),
        })), cfg)
        : `<div class="sig">`
          + `<div class="b"><div class="ln">${k.t({ fr: "DEMANDÉ PAR", en: "REQUESTED BY" }, lang)}</div></div>`
          + `<div class="b"><div class="ln">${k.t({ fr: "APPROUVÉ PAR", en: "APPROVED BY" }, lang)}</div></div>`
          + `<div class="b"><div class="ln">${k.t({ fr: "DÉCAISSÉ PAR", en: "DISBURSED BY" }, lang)}</div></div>`
          + `</div>`;

      /*
       * REMARKS — the obligations first, then the requester's own note. A
       * reader who meets "‡" in the description finds, at the foot of the page,
       * the sentence that says what it costs them; an over-budget claim finds
       * the account its author had to write to submit it at all.
       */
      const notes = [];
      if (rows.some((l) => l.justification_required)) {
        notes.push(k.t({
          fr: "‡ Pièce justificative obligatoire : le porteur des fonds doit rapporter le reçu du tiers pour cette ligne avant clôture.",
          en: "‡ Supporting document required: whoever takes the cash must bring back the third-party receipt for this line before the request can be closed.",
        }, lang));
      }
      if (data.over_budget_reason) {
        notes.push(`${k.t({ fr: "Dépassement de budget", en: "Over budget" }, lang)}: ${k.esc(data.over_budget_reason)}`);
      }
      if (data.settlement_reason) {
        notes.push(`${k.t({ fr: "Soldée à moindre montant", en: "Settled short" }, lang)}: ${k.esc(data.settlement_reason)}`);
      }
      if (data.rejection_reason) {
        notes.push(`${k.t({ fr: "Motif du rejet", en: "Rejected because" }, lang)}: ${k.esc(data.rejection_reason)}`);
      }
      const remarksHtml = notes.length || data.remarks
        ? k.section({ fr: "Remarques", en: "Remarks" },
          `<div class="box">${notes.map((n) => `<div>${n}</div>`).join("")}${
            data.remarks
              ? `<div style="margin-top:${notes.length ? "2.5mm" : "0"}">${k.esc(data.remarks).replace(/\n/g, "<br>")}</div>`
              : ""
          }</div>`, cfg)
        : "";

      const body = [
        k.standardHead(entity, cfg, { title, number: data.number, meta }),
        k.parties([{ label: { fr: "Demandeur", en: "Requested by" }, name: data.party && data.party.name, lines: (data.party && data.party.lines) || [] }], cfg),
        reqCells.length ? k.ruledBlock({ fr: "Demandeur", en: "Requisitioner" }, k.factsGrid(reqCells, cfg, { cols: 3 }), cfg, { bare: true }) : "",
        methodLines ? k.section({ fr: "Détails du paiement", en: "Payment details" }, `<div class="box">${methodLines}</div>`, cfg) : "",
        k.lineTable(cols, lineRows, cfg),
        k.totals(totalsRows, cfg),
        cfg.show && cfg.show.words !== false && has(data.amount_in_words)
          ? k.wordsBlock(data.amount_in_words, ccy, cfg, data.currency_decimals ?? k.decimalsOf(ccy, cfg))
          : "",
        data.purpose ? k.section({ fr: "Objet", en: "Purpose" }, `<div class="box">${k.esc(data.purpose)}</div>`, cfg) : "",
        data.overhead_justification
          ? k.section({ fr: "Justification (frais généraux)", en: "Justification (overhead)" }, `<div class="box">${k.esc(data.overhead_justification)}</div>`, cfg)
          : "",
        paymentsHtml,
        remarksHtml,
        sealHtml,
        // One QR per page (§3.12a): a seal already carries it.
        k.standardFoot(entity, cfg, seals.length ? null : verify, { provenance: k.t(title, lang) }),
      ].join("");
      return k.shell("Cash request " + (data.number || ""), body, cfg);
    },
    sampleData: {
      number: "DF-2026-0007", date: "2026-07-27", status: "APPROVED",
      status_words: { fr: "À décaisser", en: "To disburse" },
      dossier_ref: "SBX-2026-0001", costing_ref: "CST-2026-0012", costing_revision: 2,
      category: "OPS", amount: 2848000, method: "BANK",
      method_details: { bank: "Afriland First Bank", account: "10005-00012-98765432101-77" },
      requisitioner: { name: "Jean Mballa", staff_no: "SLAS-137", department: "Opérations", job_title: "Chef de quai" },
      lines: [
        { label: "Port charges", qty: 1, unit: 150000, tax: null, justification_required: true, amount: 150000, claim: 150000, budget: { approved: 150000, committed: 0, remaining: 150000, after: 0 } },
        { label: "Customs duties", qty: 1, unit: 2500000, tax: null, justification_required: true, amount: 2500000, claim: 2500000, budget: { approved: 2500000, committed: 0, remaining: 2500000, after: 0 } },
        { label: "Terminal handling charges", qty: 1, unit: 198000, tax: null, justification_required: false, amount: 198000, claim: 198000, budget: { approved: 198000, committed: 0, remaining: 198000, after: 0 } },
      ],
      totals: { subtotal: 2848000, vat_total: 0, total_payable: 2848000 },
      payments: [{ no: 1, paid_on: "2026-07-28", amount: 1000000, balance: 1848000, received_at: "2026-07-28", received_ack_kind: "IN_APP" }],
      paid_total: 1000000, balance: 1848000,
      amount_in_words: 2848000,
      beneficiary: "DHL Global Forwarding",
      remarks: "Joindre les factures acquittées au dossier.",
      party: { name: "Jean Mballa", lines: ["jean.mballa@candidat.example"] },
      seals: [], currency: "XAF",
    },
  },

  /* ── Owner Q16 C — the payment receipt ────────────────────────────────────
   *
   * One receipt per instalment, signed by TWO: the disbursing authority who
   * released the cash and the person who took it. The voucher is signed by
   * three and says what was APPROVED; this says what actually changed hands,
   * on a date, and what is still to run.
   *
   * The balance is the figure the holder reads before signing, so it is the
   * figure the page is built around — a small three-row ledger under the
   * amount rather than a line buried in a totals block.
   */
  CASH_PAYMENT_RECEIPT: {
    docType: "CASH_PAYMENT_RECEIPT", title: { fr: "Reçu de décaissement", en: "Cash payment receipt" }, module: "costing/cash_request",
    fields: ["instalment", "balance to run", "two seals", "approval date"],
    build: (data, cfg, entity, verify) => {
      const lang = cfg.language;
      const ccy = data.currency || cfg.base_currency || "XAF";
      const seals = Array.isArray(data.seals) ? data.seals : [];
      const title = { fr: "Reçu de décaissement", en: "Payment receipt" };
      const METHOD_LABEL = {
        CASH: { fr: "Espèces", en: "Cash" }, BANK: { fr: "Virement bancaire", en: "Bank transfer" },
        CHEQUE: { fr: "Chèque", en: "Cheque" }, MOMO: { fr: "Mobile money", en: "Mobile money" },
      };

      const meta = [
        [{ fr: "Date", en: "Date" }, k.dateFmt(data.date)],
        [{ fr: "Demande de fonds", en: "Cash request" }, data.request_number],
        // The authority this payment was made under. A receipt that cannot cite
        // it is a receipt for cash nobody approved.
        [{ fr: "Approuvée le", en: "Approved on" }, data.request_approved_at ? k.dateFmt(data.request_approved_at) : null],
        [{ fr: "Dossier", en: "File" }, data.dossier_ref],
        Number(data.instalment_count) > 1
          ? [{ fr: "Tranche", en: "Instalment" }, `${data.instalment_no} / ${data.instalment_count}`]
          : null,
        data.method ? [{ fr: "Mode de paiement", en: "Payment method" }, k.t(METHOD_LABEL[data.method] || { fr: data.method, en: data.method }, lang)] : null,
        [{ fr: "Compte", en: "Account" }, data.treasury_account],
      ].filter((m) => m && m[1]);

      const ledger = k.totals([
        [{ fr: "Total de la demande", en: "Request total" }, k.money(data.request_total, ccy, cfg)],
        [{ fr: "Décaissé à ce jour", en: "Disbursed to date" }, k.money(data.paid_to_date, ccy, cfg)],
        [{ fr: "Reste à décaisser", en: "Balance to disburse" }, k.money(data.balance, ccy, cfg), { grand: true }],
      ], cfg);

      /*
       * TWO seals, not three (owner Q16). The requestor's signature is already
       * on the request itself; what this document adds is who released the cash
       * and who took it. Ruled boxes stay as the fallback for the paper path —
       * a cash window at 06:00 is a paper transaction and always will be, which
       * is why this doc type allows a wet signature where the costing does not.
       */
      const sealHtml = seals.length
        ? k.signStrip(seals.map((sig) => ({
          title: sig.reason || { fr: "Signature", en: "Signature" },
          html: k.sealBlock({ ...sig, reason: null }, cfg, { titled: true, narrow: seals.length > 1 }),
        })), cfg)
        : `<div class="sig">`
          + `<div class="b"><div class="ln">${k.t({ fr: "DÉCAISSÉ PAR", en: "DISBURSED BY" }, lang)}</div></div>`
          + `<div class="b"><div class="ln">${k.t({ fr: "REÇU PAR", en: "RECEIVED BY" }, lang)}</div></div>`
          + `</div>`;

      const body = [
        k.standardHead(entity, cfg, { title, number: data.number, meta }),
        k.parties([{
          label: { fr: "Reçu par", en: "Received by" },
          name: data.party && data.party.name,
          lines: (data.party && data.party.lines) || [],
        }].concat(data.beneficiary ? [{ label: { fr: "Bénéficiaire", en: "Beneficiary" }, name: data.beneficiary, lines: [] }] : []), cfg),
        k.section({ fr: "Montant décaissé", en: "Amount disbursed" },
          `<div class="box" style="font-size:20px;font-weight:700">${k.money(data.amount, ccy, cfg)}</div>`, cfg),
        cfg.show && cfg.show.words !== false && has(data.amount_in_words)
          ? k.wordsBlock(data.amount_in_words, ccy, cfg, data.currency_decimals ?? k.decimalsOf(ccy, cfg))
          : "",
        ledger,
        data.memo ? k.section({ fr: "Objet", en: "Memo" }, `<div class="box">${k.esc(data.memo)}</div>`, cfg) : "",
        sealHtml,
        k.standardFoot(entity, cfg, seals.length ? null : verify, { provenance: k.t(title, lang) }),
      ].join("");
      return k.shell("Payment receipt " + (data.number || ""), body, cfg);
    },
    sampleData: {
      number: "DF-2026-0007 / R1", instalment_no: 1, instalment_count: 2,
      date: "2026-07-28", request_number: "DF-2026-0007", request_approved_at: "2026-07-27",
      dossier_ref: "SBX-2026-0001", amount: 1000000, request_total: 2848000,
      paid_to_date: 1000000, balance: 1848000, amount_in_words: 1000000,
      method: "CASH", treasury_account: "Caisse principale", beneficiary: "DHL Global Forwarding",
      memo: "Première tranche, droits de douane",
      party: { name: "Jean Mballa", lines: ["SLAS-137", "Chef de quai"] },
      seals: [], currency: "XAF",
    },
  },

  /* ── §3.3 — the costing worksheet document ────────────────────────────────
   *
   * WHAT THIS PAGE HAD TO STOP DOING.
   *
   * The legacy sheet prints an estimate whose footer is exactly Subtotal (HT) /
   * VAT / Total Estimate — no margin, no sell price (§2.2). That part was
   * right and is kept. Almost everything around it was not:
   *
   * · IT NAMED NOBODY. No client, no service, no vessel, no B/L. A pricer
   *   prices the SHIPMENT, and the sheet showed a table of charges floating
   *   free of the thing being shipped. Facts come from the SSDC now, and an
   *   empty facet is omitted rather than printed as a dash — a page of dashes
   *   reads as a broken render, not as a file with less on it.
   *
   * · IT PRINTED THE ENUM. `SUBMITTED_FOR_VALIDATION`, on an A4 document, at a
   *   person. `status_words` is a {fr, en} pair and the template picks a side.
   *
   * · ITS VAT COLUMN WAS A PERCENTAGE. "19,25%" on a line, and one VAT figure
   *   at the foot: the reader could see the rate and the total but never the
   *   tax on the line in front of them, so a mispriced line could only be
   *   found with a calculator. There is a VAT AMOUNT column now.
   *
   * · DÉBOURS WERE INVISIBLE UNTIL THE FOOTER. A pass-through charge is
   *   re-billed at cost and carries no VAT of ours; the supplier's own VAT
   *   inside it is disclosed and enters no total. Both are on the line now,
   *   and the débours sub-total sits inside the totals block rather than
   *   trailing it.
   *
   * · A PER-CONTAINER CHARGE HAD NO BOX. Demurrage is one line per container
   *   type, so the sheet printed "Demurrage" twice with two different amounts
   *   and no way to tell which was the 40' (D10). The equipment is part of the
   *   description now.
   *
   * The LETTERHEAD is untouched: it comes from the entity's letterhead tab
   * through `standardHead`, and this rebuilds only the body.
   */
  COSTING: {
    docType: "COSTING", title: { fr: "Chiffrage", en: "Costing" },
    module: "costing/costing",
    fields: ["shipment facts", "VAT amount per line", "débours sub-total", "remarks", "seals"],
    // The sheet's layout lives in its own module: a page engine (≤17 lines on
    // one page, then 12 + continuation pages), one language, one box per approver.
    build: (data, cfg, entity, verify) => costingDocument.build(data, cfg, entity, verify),
    sampleData: {
      number: "CST-2026-0012", date: "2026-07-27", dossier_ref: "SBX-2026-0001",
      status: "SUBMITTED_FOR_APPROVAL",
      status_words: { fr: "À approuver", en: "To approve" },
      client: "CIMENCAM SA",
      party: { name: "CIMENCAM SA", lines: ["NIU P012345678", "RCCM RC/DLA/2004/B/1234"] },
      client_block: {
        code: "SLAS-CL-0004", niu: "P012345678", rccm: "RC/DLA/2004/B/1234",
        address: "Zone Industrielle de Bonabéri, Douala, CM", po_box: "1323",
        phone: "+237 233 39 11 11", email: "logistics@cimencam.example", attn: "Marie Ngo Bassa · Logistics Manager",
      },
      service: { fr: "Fret maritime import", en: "Sea freight import" },
      carrier: "Maersk", incoterm: "CIF", bl_mawb: "MAEU123456",
      pol: "Antwerp", pod: "Douala", eta: "2026-08-14",
      shipment: null,
      lines: [
        { label: "Ocean freight", label_i18n: { en: "Ocean freight", fr: "Fret maritime" }, item_code: "#E014", qty: 2, unit: 500000, tax: 19.25, is_disbursement: false, amount: 1000000 },
        { label: "Demurrage", label_i18n: { en: "Demurrage", fr: "Surestaries" }, item_code: "#D077", container_type: "45'HC", container: { en: "45' HC", fr: "45' HC" }, qty: 1, unit: 100000, tax: null, is_disbursement: true, upstream_vat: 19250, amount: 100000 },
        { label: "Customs duties & taxes", label_i18n: { en: "Customs duties & taxes", fr: "Droits et taxes de douane" }, item_code: "#-1047", qty: 1, unit: 320000, tax: null, is_disbursement: true, upstream_vat: null, amount: 320000 },
      ],
      // Débours VAT is in the total now (12768): HT 1,420,000; VAT 211,750
      // (192,500 service + 19,250 on the débours); TTC 1,631,750.
      totals: { total_ht: 1420000, vat_total: 211750, total_ttc: 1631750, disbursement_total: 420000, upstream_vat_total: 19250 },
      amount_in_words: 1631750,
      exchange_rate: 1,
      seals: [],
      prepared_by: "Jean Mballa",
      approvals: [{ kind: "APPROVE", by_line_manager: false, role: "Operations Manager", name: null, title: null, at: null }],
      currency: "XAF",
      remarks: "Carrier rate confirmed on 25/07, valid for 14 days.",
    },
  },

  /**
   * The Budget Reconciliation statement (MOD-76, owner decision Q19).
   *
   * What the legacy print engine could never carry, and what this MUST carry:
   * the variance REASONS and the proof documents per line. A statement showing
   * −12 000 with no sentence explaining it is the document that generates the
   * email asking why — so the reason is a column, and the proofs are named.
   *
   * The grades line (Q17) follows the same rule: one verdict per question, each
   * labelled with it, because one number would tell somebody something untrue.
   * Whether the file made money is NOT printed: the paper is handed to people
   * whose role does not show them margins (Field Visibility).
   *
   * Signatures print the chain Q6 defined — Operations PREPARED, Finance
   * SETTLED — with the dates they did it, so the paper reads the same
   * separation of duties the screen does.
   */
  RECONCILIATION_STATEMENT: {
    docType: "RECONCILIATION_STATEMENT",
    title: { fr: "Réconciliation budgétaire", en: "Budget reconciliation statement" },
    module: "costing/dossier_reconciliation",
    fields: ["variance reasons", "proof list per line", "prepared/settled signatures"],
    build: (data, cfg, entity, verify) => {
      const lang = cfg.language;
      const ccy = data.currency || cfg.base_currency || "XAF";
      const t = data.totals || {};
      const signed = (v) => `${v > 0 ? "+" : ""}${k.money(v, ccy, cfg)}`;

      const meta = [
        [{ fr: "Dossier", en: "File" }, data.dossier_ref],
        [{ fr: "Statut", en: "Status" }, data.status_words ? k.t(data.status_words, lang) : data.status],
        data.revision > 1 ? [{ fr: "Révision", en: "Revision" }, String(data.revision)] : null,
        [{ fr: "Date d'édition", en: "Generated" }, k.dateFmt(data.date)],
        data.settled_at ? [{ fr: "Soldée le", en: "Settled" }, k.dateFmt(data.settled_at)] : null,
      ].filter((m) => m && m[1]);

      const cols = [
        { key: "label", label: { fr: "Ligne", en: "Line" } },
        { key: "budget", label: { fr: "Budget", en: "Budget" }, num: true },
        { key: "disbursed", label: { fr: "Décaissé", en: "Disbursed" }, num: true },
        { key: "actual", label: { fr: "Réel", en: "Actual" }, num: true },
        { key: "variance", label: { fr: "Écart", en: "Variance" }, num: true },
        { key: "detail", label: { fr: "Raison & justificatifs", en: "Reason & proofs" } },
      ];
      const rows = (data.lines || []).map((l) => ({
        label: [l.item_code ? `${l.item_code} · ` : "", l.label].join(""),
        budget: k.money(l.budget_ttc, ccy, cfg),
        disbursed: k.money(l.disbursed, ccy, cfg),
        actual: k.money(l.actual_ttc, ccy, cfg),
        variance: signed(Number(l.variance) || 0),
        // The cell a bare −12 000 used to leave empty: why it moved, and what
        // proves it. Both, because a reason with no paper is a claim and a
        // paper with no reason is an attachment.
        detail: [
          l.variance_reason || "",
          (l.proofs || []).length
            ? k.t({ fr: "Justificatifs : ", en: "Proofs: " }, lang) + l.proofs.join(" · ")
            : l.justification_required && Number(l.actual_ttc) > 0
              ? k.t({ fr: "justificatif manquant", en: "proof missing" }, lang)
              : "",
        ].filter(Boolean).join(" — "),
      }));

      const totalsRows = [
        [{ fr: "Budget (TTC)", en: "Budget (TTC)" }, k.money(t.budget_ttc, ccy, cfg)],
        [{ fr: "Décaissé", en: "Disbursed" }, k.money(t.disbursed, ccy, cfg)],
        [{ fr: "Réel (TTC)", en: "Actual (TTC)" }, k.money(t.actual_ttc, ccy, cfg), { grand: true }],
        [{ fr: "Écart", en: "Variance" }, signed(Number(t.variance) || 0)],
        has(t.returned) && Number(t.returned) > 0
          ? [{ fr: "Restitué à la caisse", en: "Returned to the vault" }, k.money(t.returned, ccy, cfg)]
          : null,
        has(t.outstanding) && Number(t.outstanding) > 0
          ? [{ fr: "Reste à justifier", en: "Cash to account for" }, k.money(t.outstanding, ccy, cfg)]
          : null,
      ];

      // The three grades, each labelled with its QUESTION (Q17) — never one
      // number claiming to be the file.
      const gradeLines = data.grade_sentences || [];
      const gradesHtml = gradeLines.length
        ? k.section({ fr: "Lecture du dossier", en: "How the file reads" },
          `<div class="box">${gradeLines.map((s) => `<div>${k.esc(s)}</div>`).join("")}</div>`, cfg)
        : "";

      const body = [
        k.standardHead(entity, cfg, { title: TEMPLATES.RECONCILIATION_STATEMENT.title, number: data.number, meta }),
        k.parties([{ label: { fr: "Client", en: "Client" }, name: data.party && data.party.name, lines: (data.party && data.party.lines) || [] }], cfg),
        k.lineTable(cols, rows, cfg),
        k.totals(totalsRows, cfg),
        gradesHtml,
        data.note ? k.section({ fr: "Note", en: "Note" }, `<div class="box">${k.esc(data.note)}</div>`, cfg) : "",
        k.signerBlock([
          { label: { fr: "Préparé par (Opérations)", en: "Prepared by (Operations)" }, name: data.prepared_by_name, title: data.prepared_at ? k.dateFmt(data.prepared_at) : null },
          { label: { fr: "Soldé par (Finance)", en: "Settled by (Finance)" }, name: data.settled_by_name, title: data.settled_at ? k.dateFmt(data.settled_at) : null },
        ], cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell(k.t(TEMPLATES.RECONCILIATION_STATEMENT.title, lang) + " " + (data.number || ""), body, cfg);
    },
    sampleData: {
      number: "REC-SBX-2026-0001-r1", date: "2026-07-31", dossier_ref: "SBX-2026-0001",
      status: "SETTLED", status_words: { fr: "Soldée", en: "Settled" }, revision: 1,
      currency: "XAF",
      party: { name: "CIMENCAM SA", lines: ["NIU P012345678"] },
      lines: [
        { item_code: "PORT", label: "Port charges", budget_ttc: 150000, disbursed: 150000, actual_ttc: 162000, variance: -12000, variance_reason: "Network outage at customs held the container an extra day.", proofs: ["port-invoice.pdf", "receipt-scan.jpg"], justification_required: true },
        { item_code: "CUST", label: "Customs duties", budget_ttc: 2500000, disbursed: 2500000, actual_ttc: 2480000, variance: 20000, variance_reason: null, proofs: ["customs-receipt.pdf"], justification_required: true },
        { item_code: "DEM", label: "Demurrage 2d", budget_ttc: 160000, disbursed: 160000, actual_ttc: 80000, variance: 80000, variance_reason: null, proofs: [], justification_required: false },
      ],
      totals: { budget_ttc: 2810000, disbursed: 2810000, actual_ttc: 2722000, variance: 88000, returned: 88000, outstanding: 0 },
      grades: { execution: { key: "OVER_BUDGET", label: "Over budget", percent: 0.4 }, accountability: { key: "ACCOUNTED", label: "Fully accounted for", amount: 0 } },
      grade_sentences: [
        "Did we execute to plan? Over budget: 12 000 past the allowance, reason on file.",
        "Is the cash accounted for? Yes: everything not spent came back to the vault.",
        "Did the file make money? No accepted quotation on file, so the margin question does not arise.",
      ],
      prepared_by_name: "Jean Mballa", prepared_at: "2026-07-30",
      settled_by_name: "Alice Ngo", settled_at: "2026-07-31",
    },
  },

  REGIE_ADVANCE: {
    docType: "REGIE_ADVANCE", title: { fr: "Régie d'avances", en: "Cash advance (régie)" }, module: "costing/regie", fields: ["float ledger"],
    build: (data, cfg, entity, verify) => {
      const body = [
        k.standardHead(entity, cfg, { title: { fr: "Régie d'avances", en: "Cash advance" }, number: data.number, meta: [[{ fr: "Date", en: "Date" }, k.dateFmt(data.date)]] }),
        k.parties([{ label: { fr: "Régisseur", en: "Float holder" }, name: data.party && data.party.name, lines: (data.party && data.party.lines) || [] }], cfg),
        k.section({ fr: "Montant de l'avance", en: "Advance amount" }, `<div class="box" style="font-size:20px;font-weight:700">${k.money(data.amount, data.currency || cfg.base_currency || "XAF", cfg)}</div>`, cfg),
        data.purpose ? k.section({ fr: "Objet", en: "Purpose" }, `<div class="box">${k.esc(data.purpose)}</div>`, cfg) : "",
        k.signatureBlock(cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("Régie " + (data.number || ""), body, cfg);
    },
    sampleData: { number: "RG-2026-0004", date: "2026-07-27", amount: 1000000, purpose: "Menues dépenses de quai", party: { name: "Alice Ngo", lines: ["Caisse Douala"] }, currency: "XAF" },
  },

  /* ── Phase 4 — HR & remaining operational documents ──────────────────────── */
  // The bulletin de paie lives in its own file (14790): it is the one HR
  // document with a fit model and a statutory table, and it is long enough
  // that reading it inside this registry would cost more than it saves.
  PAYSLIP: payslipDocument,
  // What an employee signs when they ask for an advance from My HR (14810).
  SALARY_ADVANCE_AGREEMENT: salaryAdvanceAgreement,
  // The Account Opening Form B2B (15620): the blank form for paper and the
  // signed application, in English, French or German. Its own file, for the
  // same reason as the two above, and because its words are in three languages.
  ACCOUNT_OPENING: accountOpening.ACCOUNT_OPENING,

  /**
   * The employment document, in ONE language (14402).
   *
   * ── WHY THE TITLE IS NOT A {fr, en} PAIR LIKE EVERY OTHER TEMPLATE'S ──────
   *
   * `k.t` prints a pair as "Contrat de travail / Employment contract" whenever
   * it is handed a language it does not recognise, and the contract a tenant
   * was holding on 11 Oct 2026 had exactly that across its heading, its party
   * labels and its meta line, over articles written in English. Every other
   * template survives that: an invoice with both labels is ugly. A CONTRACT
   * with both is a document whose own heading cannot say which language the
   * agreement is in.
   *
   * So this template never builds a pair. `TITLE` resolves the document's kind
   * and language to one string before `standardHead` sees it, and there is
   * nothing left for a slash to join. English is Title Case because it names
   * the document; French is sentence case, which is correct French typography
   * and the house rule.
   *
   * ── ONE TEMPLATE, FOUR KINDS ──────────────────────────────────────────────
   *
   * `hr_contract.kind` is one of four and they all render here. A termination
   * letter titled "Employment Contract" is not a cosmetic error, so the title
   * follows the kind rather than the doc type.
   */
  // The contract engine's page (14830): contract, internship, consultancy,
  // amendment and the three letters. See employment-contract.js.
  EMPLOYMENT_CONTRACT: employmentContract,

  SOP_DOCUMENT: {
    docType: "SOP_DOCUMENT", title: { fr: "Procédure opérationnelle", en: "Standard operating procedure" }, module: "hr/sop_onboarding", fields: ["sections", "review date"],
    build: (d, cfg, entity, verify) => {
      // Same section-per-heading shape as EMPLOYMENT_CONTRACT: the body is
      // markdown cut at its `##` headings, so what a person edited on screen is
      // what the printed procedure is divided into.
      // `html` is the section with its bold and its lists, already escaped by
      // the loader; printing `body` showed the asterisks.
      const secs = (d.sections || []).map((a) => k.section({ fr: a.title, en: a.title }, `<div class="box">${sopProse(a.html) || k.esc(a.body).replace(/\n/g, "<br>")}</div>`, cfg)).join("");
      const meta = [
        [{ fr: "S'applique à", en: "Applies to" }, sopAppliesTo(d, cfg)],
        [{ fr: "Version", en: "Version" }, d.version],
        [{ fr: "En vigueur", en: "Effective" }, k.dateFmt(d.effective_on)],
        [{ fr: "Révision", en: "Review" }, k.dateFmt(d.review_on)],
      ];
      const body = [
        k.standardHead(entity, cfg, { title: { fr: d.title, en: d.title }, number: d.number, meta: meta }),
        secs,
        // A procedure is issued, not agreed between two parties — so it carries
        // an owner's sign-off rather than the two-party block a contract uses.
        k.signatureBlock({ ...cfg, show: { ...cfg.show, signature: true } }),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("SOP " + (d.number || ""), body, cfg);
    },
    sampleData: { number: "SOP-2026-0004", title: "Container loading at the quay", scope: "Operations", version: 2, effective_on: "2026-09-01", review_on: "2027-09-01", sections: [{ title: "Purpose", body: "To set out how a container is loaded, sealed and released at the Douala quay." }, { title: "Scope", body: "Applies to whoever is performing this operation, whatever their department." }, { title: "Procedure", body: "1. Confirm the booking reference against the transit order.\n2. Inspect the container and record its condition." }], currency: "XAF" },
  },

  GRN: {
    docType: "GRN", title: { fr: "Bon de réception entrepôt", en: "Warehouse goods receipt" }, module: "wms/inbound", fields: ["QA sign-off"],
    build: (d, cfg, entity, verify) => {
      const col = [{ key: "item", label: { fr: "Article", en: "Item" } }, { key: "ordered", label: { fr: "Commandé", en: "Ordered" }, num: true }, { key: "received", label: { fr: "Reçu", en: "Received" }, num: true }, { key: "condition", label: { fr: "État", en: "Condition" } }];
      const body = [
        k.standardHead(entity, cfg, { title: { fr: "Bon de réception", en: "Goods-received note" }, number: d.number, meta: [[{ fr: "Date", en: "Date" }, k.dateFmt(d.date)], [{ fr: "Réf. commande", en: "PO ref" }, d.po_ref], [{ fr: "Contrôle QA", en: "QA" }, d.qa_status]] }),
        k.parties([{ label: { fr: "Fournisseur", en: "Supplier" }, name: d.supplier, lines: [] }], cfg),
        k.lineTable(col, d.lines || [], cfg),
        k.signatureBlock(cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("GRN " + (d.number || ""), body, cfg);
    },
    sampleData: { number: "BR-2026-0044", date: "2026-07-27", po_ref: "BC-2026-0031", qa_status: "Conforme / Passed", supplier: "SDV Cameroun", lines: [{ item: "Ciment 50kg", ordered: "500", received: "500", condition: "Bon" }, { item: "Palettes bois", ordered: "24", received: "22", condition: "2 endommagées" }], currency: "XAF" },
  },

  /**
   * BON DE RÉCEPTION (procurement) — the goods-received note MOD-61 issues
   * against a PO (10720). Distinct from the WMS inbound GRN: it names the
   * supplier, the PO it settles, and the received lines with their condition,
   * so a partial delivery is a document, not a checkbox. `condition` shows as
   * the QA note beside each line.
   */
  GOODS_RECEIVED: {
    docType: "GOODS_RECEIVED", title: { fr: "Bon de réception", en: "Goods-received note" }, module: "procurement/goods_received", fields: ["received lines", "condition", "note"],
    build: (d, cfg, entity, verify) => {
      const col = [
        { key: "item", label: { fr: "Article", en: "Item" } },
        { key: "ordered", label: { fr: "Commandé", en: "Ordered" }, num: true },
        { key: "received", label: { fr: "Reçu", en: "Received" }, num: true },
        { key: "condition", label: { fr: "État", en: "Condition" } },
      ];
      const body = [
        k.standardHead(entity, cfg, { title: { fr: "Bon de réception", en: "Goods-received note" }, number: d.number, meta: [
          [{ fr: "Date", en: "Date" }, k.dateFmt(d.date)],
          [{ fr: "Commande", en: "PO" }, d.po_ref],
          [{ fr: "Facture fournisseur", en: "Supplier invoice" }, d.supplier_invoice_ref],
        ].filter((m) => m[1]) }),
        k.parties([{ label: { fr: "Fournisseur", en: "Supplier" }, name: d.supplier, lines: (d.supplier_lines || []).filter(Boolean) }], cfg),
        k.lineTable(col, d.lines || [], cfg),
        d.note ? k.section({ fr: "Note", en: "Note" }, `<div class="box">${k.esc(d.note)}</div>`, cfg) : "",
        k.signerBlock([
          { label: { fr: "Reçu par", en: "Received by" }, name: d.received_by_name, title: d.received_by_title },
        ], cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("GRN " + (d.number || ""), body, cfg);
    },
    sampleData: { number: "SLAS-GRN-2026-0044", date: "2026-07-27", po_ref: "BC-2026-0031", supplier_invoice_ref: "INV-9921", supplier: "Établissements TENOR", supplier_lines: ["Douala, Cameroun", "NIU M042116033580Q"], lines: [{ item: "Ciment 50kg", ordered: "500", received: "500", condition: "Bon" }, { item: "Palettes bois", ordered: "24", received: "22", condition: "2 endommagées" }], note: "Réception partielle : 2 palettes manquantes à réclamer.", received_by_name: "Jean Mballa", received_by_title: "Chef de quai", currency: "XAF" },
  },

  TRIP_SHEET: {
    docType: "TRIP_SHEET", title: { fr: "Feuille de route", en: "Trip sheet" }, module: "fleet/dispatch", fields: ["odometer out/in"],
    build: (d, cfg, entity, verify) => {
      const body = [
        k.standardHead(entity, cfg, { title: { fr: "Feuille de route", en: "Trip sheet" }, number: d.number, meta: [[{ fr: "Date", en: "Date" }, k.dateFmt(d.date)]] }),
        k.parties([{ label: { fr: "Véhicule", en: "Vehicle" }, name: d.vehicle, lines: [] }, { label: { fr: "Chauffeur", en: "Driver" }, name: d.driver, lines: [] }], cfg),
        k.section({ fr: "Itinéraire", en: "Route" }, `<div class="box">${k.esc(d.origin || "")} → ${k.esc(d.destination || "")}</div>`, cfg),
        k.totals([
          [{ fr: "Km départ", en: "Odometer out" }, String(d.odometer_out ?? "")],
          [{ fr: "Km retour", en: "Odometer in" }, String(d.odometer_in ?? "")],
          [{ fr: "Distance", en: "Distance" }, d.distance === null || d.distance === undefined ? "" : `${d.distance} km`, { grand: true }],
        ], cfg),
        k.signatureBlock(cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("Trip sheet " + (d.number || ""), body, cfg);
    },
    sampleData: { number: "FR-2026-0033", date: "2026-07-27", vehicle: "LT-4471", driver: "Paul Ekambi", origin: "Port de Douala", destination: "Yaoundé", odometer_out: 128450, odometer_in: 128712, distance: 262, currency: "XAF" },
  },

  WORK_ORDER: {
    docType: "WORK_ORDER", title: { fr: "Ordre de réparation", en: "Work order" }, module: "fleet/work-orders", fields: ["parts & labour"],
    build: (d, cfg, entity, verify) => {
      const ccy = d.currency || cfg.base_currency || "XAF";
      const col = [{ key: "label", label: { fr: "Pièce / Main d'œuvre", en: "Part / labour" } }, { key: "qty", label: { fr: "Qté", en: "Qty" }, num: true }, { key: "unit", label: { fr: "P.U.", en: "Unit" }, num: true }, { key: "total", label: { fr: "Total", en: "Total" }, num: true }];
      const rows = (d.parts || []).map((p) => ({ label: p.label, qty: String(p.qty), unit: k.money(p.unit_cost, ccy, cfg), total: k.money(Number(p.qty) * Number(p.unit_cost), ccy, cfg) }));
      const body = [
        k.standardHead(entity, cfg, { title: { fr: "Ordre de réparation", en: "Work order" }, number: d.number, meta: [[{ fr: "Date", en: "Date" }, k.dateFmt(d.date)], [{ fr: "Statut", en: "Status" }, d.status]] }),
        k.parties([{ label: { fr: "Véhicule", en: "Vehicle" }, name: d.vehicle, lines: [d.description].filter(Boolean) }], cfg),
        k.lineTable(col, rows, cfg),
        k.totals([[{ fr: "Coût total", en: "Total cost" }, k.money(d.cost, ccy, cfg), { grand: true }]], cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("Work order " + (d.number || ""), body, cfg);
    },
    sampleData: { number: "OR-2026-0021", date: "2026-07-27", status: "Terminé / Done", vehicle: "LT-4471", description: "Révision 20 000 km", parts: [{ label: "Plaquettes de frein", qty: 1, unit_cost: 45000 }, { label: "Main d'œuvre (2h)", qty: 2, unit_cost: 15000 }], cost: 75000, currency: "XAF" },
  },

  CYCLE_COUNT_SHEET: {
    docType: "CYCLE_COUNT_SHEET", title: { fr: "Feuille d'inventaire", en: "Cycle-count sheet" }, module: "wms/cycle-count", fields: ["variance"],
    build: (d, cfg, entity, verify) => {
      const col = [{ key: "item", label: { fr: "Article", en: "Item" } }, { key: "expected", label: { fr: "Théorique", en: "Expected" }, num: true }, { key: "counted", label: { fr: "Compté", en: "Counted" }, num: true }, { key: "variance", label: { fr: "Écart", en: "Variance" }, num: true }];
      const body = [
        k.standardHead(entity, cfg, { title: { fr: "Feuille d'inventaire", en: "Cycle-count sheet" }, number: d.number, meta: [[{ fr: "Date", en: "Date" }, k.dateFmt(d.date)], [{ fr: "Emplacement", en: "Location" }, d.location]] }),
        k.lineTable(col, (d.lines || []).map((l) => ({ item: l.item, expected: String(l.expected), counted: String(l.counted), variance: String(l.counted - l.expected) })), cfg),
        k.signatureBlock(cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("Count sheet " + (d.number || ""), body, cfg);
    },
    sampleData: { number: "INV-2026-0009", date: "2026-07-27", location: "Zone A · Allée 3", lines: [{ item: "Ciment 50kg", expected: 500, counted: 498 }, { item: "Palettes", expected: 40, counted: 40 }], currency: "XAF" },
  },

  DUNNING_LETTER: {
    docType: "DUNNING_LETTER", title: { fr: "Lettre de relance", en: "Dunning letter" }, module: "finance/smart_receivables", fields: ["tone by ageing"],
    build: (d, cfg, entity, verify) => {
      const ccy = d.currency || cfg.base_currency || "XAF";
      const col = [{ key: "invoice", label: { fr: "Facture", en: "Invoice" } }, { key: "date", label: { fr: "Date", en: "Date" } }, { key: "days", label: { fr: "Retard (j)", en: "Days late" }, num: true }, { key: "amount", label: { fr: "Montant", en: "Amount" }, num: true }];
      const rows = (d.invoices || []).map((i) => ({ invoice: i.ref, date: k.dateFmt(i.date), days: String(i.days_late), amount: k.money(i.amount, ccy, cfg) }));
      const body = [
        k.standardHead(entity, cfg, { title: { fr: "Lettre de relance", en: "Dunning letter" }, number: d.number, meta: [[{ fr: "Date", en: "Date" }, k.dateFmt(d.date)]] }),
        k.parties([{ label: { fr: "À l'attention de", en: "To" }, name: d.client, lines: d.client_lines || [] }], cfg),
        `<p style="margin:14px 2px">${k.esc(d.body || "")}</p>`,
        k.lineTable(col, rows, cfg),
        k.totals([[{ fr: "Total dû", en: "Total due" }, k.money(d.total, ccy, cfg), { grand: true }]], cfg),
        k.signatureBlock(cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("Dunning " + (d.number || ""), body, cfg);
    },
    sampleData: { number: "REL-2026-0011", date: "2026-07-27", client: "CIMENCAM SA", client_lines: ["Douala, Cameroun"], body: "Sauf erreur de notre part, les factures ci-dessous demeurent impayées à ce jour. Nous vous prions de bien vouloir procéder à leur règlement dans les meilleurs délais.", invoices: [{ ref: "FCT-2026-0001", date: "2026-06-15", days_late: 42, amount: 1607900 }], total: 1607900, currency: "XAF" },
  },

  /*
   * The letter to a bank naming who may sign on an account (meeting 5, 21 Sep
   * 2026 — "generate the bank authorisation letter from the signatories").
   * Built from the treasury account and its ACTIVE signatories, so the letter
   * and the Signatories tab cannot disagree about who signs, up to what, and
   * whether alone or jointly.
   */
  BANK_AUTHORISATION: {
    docType: "BANK_AUTHORISATION", title: { fr: "Lettre d'autorisation de signature", en: "Signatory authorisation letter" }, module: "master/treasury_account", fields: ["signatories", "account"],
    build: (d, cfg, entity, verify) => {
      const lang = cfg.language;
      const ccy = d.currency || cfg.base_currency || "XAF";
      const col = [
        { key: "name", label: { fr: "Nom", en: "Name" } },
        { key: "role", label: { fr: "Fonction", en: "Role" } },
        { key: "mode", label: { fr: "Signature", en: "Signing" } },
        { key: "limit", label: { fr: "Plafond", en: "Limit" }, num: true },
        { key: "from", label: { fr: "À compter du", en: "From" } },
      ];
      const rows = (d.signatories || []).map((s) => ({
        name: s.full_name,
        role: s.role_title || "—",
        mode: s.rule_type === "JOINT_REQUIRED"
          ? k.t({ fr: "Conjointe", en: "Joint" }, lang)
          : k.t({ fr: "Seule", en: "Sole" }, lang),
        limit: s.limit_amount === null || s.limit_amount === undefined || s.limit_amount === "" ? k.t({ fr: "Sans plafond", en: "No limit" }, lang) : k.money(s.limit_amount, s.currency || ccy, cfg),
        from: k.dateFmt(s.effective_from),
      }));
      const account = [
        d.account_label,
        d.account_number && `${k.t({ fr: "Compte n°", en: "Account no." }, lang)} ${d.account_number}`,
        d.iban && `IBAN ${d.iban}`,
        d.swift_bic && `SWIFT ${d.swift_bic}`,
        d.currency,
      ].filter(Boolean).map(k.esc).join(" · ");
      const joint = (d.signatories || []).some((s) => s.rule_type === "JOINT_REQUIRED");
      const text = lang === "fr"
        ? `Madame, Monsieur,<br><br>Nous vous prions de bien vouloir noter que les personnes désignées ci-dessous sont habilitées à signer, au nom de ${k.esc(d.holder || entity.legal_name || "")}, tout ordre de paiement, chèque ou virement sur le compte ci-dessus, dans les limites et selon les modalités indiquées.${joint ? " Les opérations marquées « conjointe » requièrent la signature de deux personnes habilitées." : ""} Cette liste annule et remplace toute autorisation antérieure pour ce compte.`
        : `Dear Sir or Madam,<br><br>Please note that the persons named below are authorised to sign, on behalf of ${k.esc(d.holder || entity.legal_name || "")}, any payment order, cheque or transfer on the account above, within the limits and on the terms shown.${joint ? " Operations marked \"joint\" require the signatures of two authorised persons." : ""} This list cancels and replaces any earlier authorisation on this account.`;
      const body = [
        k.standardHead(entity, cfg, { title: { fr: "Lettre d'autorisation de signature", en: "Signatory authorisation letter" }, number: d.number, meta: [[{ fr: "Date", en: "Date" }, k.dateFmt(d.date)]] }),
        k.parties([{ label: { fr: "À l'attention de", en: "To" }, name: d.bank_name, lines: [d.branch].filter(Boolean) }], cfg),
        k.section({ fr: "Compte", en: "Account" }, `<div class="box">${account || NONE}</div>`, cfg),
        `<p style="margin:14px 2px">${text}</p>`,
        k.section({ fr: "Signataires habilités", en: "Authorised signatories" }, k.lineTable(col, rows, cfg), cfg),
        `<p style="margin:14px 2px">${lang === "fr" ? "Veuillez agréer, Madame, Monsieur, l'expression de nos salutations distinguées." : "Yours faithfully,"}</p>`,
        k.signerBlock([{ label: { fr: "Pour la société, représentant légal", en: "For the company, legal representative" }, name: d.signed_by || "" }], cfg),
        k.standardFoot(entity, cfg, verify),
      ].join("");
      return k.shell("Bank authorisation " + (d.account_number || ""), body, cfg);
    },
    sampleData: {
      number: "AUT-2026-0001", date: "2026-09-27", bank_name: "Afriland First Bank", branch: "Agence Akwa, Douala",
      account_label: "Compte courant principal", account_number: "10005 00001 01234567801 45", iban: "CM21 10005 00001 01234567801 45", swift_bic: "CCEICMCX", currency: "XAF",
      holder: "SMART LOGISTICS AND SERVICES LTD",
      signatories: [
        { full_name: "Jean Mballa", role_title: "Gérant", rule_type: "SINGLE_SIGNATURE", limit_amount: null, currency: "XAF", effective_from: "2026-01-01" },
        { full_name: "Aïcha Ndongo", role_title: "Directrice financière", rule_type: "JOINT_REQUIRED", limit_amount: 25000000, currency: "XAF", effective_from: "2026-03-15" },
      ],
    },
  },

  COMMS_CERTIFIED_EXPORT: conversationCertificate,
};

/* ── Phase 3 — statements, reports & tax filings ─────────────────────────────
 * Reports are data-shaped (not record-based). A generic renderer turns any
 * producer output into a branded, legible statement: arrays → tables, nested
 * objects → sections, scalars → a key/value summary. High-value statements can
 * get bespoke layouts later; this makes every report brand-uniform now. RBAC
 * masking is already applied by the producers before the data reaches here. */
const humanize = (s) => String(s).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const isNum = (v) => typeof v === "number";

/*
 * A TYPED COLUMN, NOT EVERY NUMBER AS MONEY (DT-11). The generic report sheet
 * printed `jours_retard: 42` as "42 XAF" and `commandes: 3` as "3 XAF". A key
 * now says what it holds: a count or a number of days prints as a plain
 * figure, a rate as it came, an ISO day as dd/mm/yyyy, and only what is left
 * is an amount. A report can name its own columns in `types`, which wins.
 */
const COUNT_KEY = /(^|_)(count|nb|qty|quantity|commandes|orders|jours|days|jours_retard|days_overdue|lines|lignes|items|n)($|_)/i;
const RATE_KEY = /(^|_)(taux|rate|pct|percent|ratio)($|_)/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;
function kindOf(key, value, types) {
  if (types && types[key]) return types[key];
  if (typeof value === "string" && ISO_DAY.test(value)) return "date";
  if (!isNum(value)) return "text";
  if (RATE_KEY.test(key)) return "rate";
  if (COUNT_KEY.test(key)) return "count";
  return "money";
}
function cellText(kind, value, cfg) {
  if (value === undefined || value === null) return "";
  if (kind === "money") return k.xaf(value, cfg);
  if (kind === "count") return k.figure(value, "XAF", cfg);
  if (kind === "rate") return `${value}%`;
  if (kind === "date") return k.dateFmt(value);
  return String(value);
}

function arrayTable(arr, cfg, types) {
  if (!Array.isArray(arr) || !arr.length) return `<div class="muted">${NONE}</div>`;
  const keys = Object.keys(arr[0]);
  // Typed by the first row that has a value: a file nobody billed has no margin
  // rate, and as the first row it made a whole column of rates plain text.
  const first = (kk) => (arr.find((r) => r[kk] !== null && r[kk] !== undefined) || {})[kk];
  const kinds = Object.fromEntries(keys.map((kk) => [kk, kindOf(kk, first(kk), types)]));
  const cols = keys.map((kk) => ({ key: kk, label: humanize(kk), num: ["money", "count", "rate"].includes(kinds[kk]) }));
  const rows = arr.map((r) => { const o = {}; for (const kk of keys) o[kk] = cellText(kinds[kk], r[kk], cfg); return o; });
  return k.lineTable(cols, rows, cfg);
}
function kvBox(pairs) {
  return `<table class="totals" style="width:360px;margin-left:0">${pairs.map((p) => `<tr><td class="muted">${k.esc(p[0])}</td><td class="num">${k.esc(p[1])}</td></tr>`).join("")}</table>`;
}
function autoBlocks(data, cfg, types) {
  if (Array.isArray(data)) return arrayTable(data, cfg, types);
  if (data && typeof data === "object") {
    const out = [];
    const scalars = [];
    for (const [key, val] of Object.entries(data)) {
      if (val === null || val === undefined || key === "period") continue;
      if (Array.isArray(val)) out.push(k.section(humanize(key), arrayTable(val, cfg, types), cfg));
      else if (typeof val === "object") out.push(k.section(humanize(key), autoBlocks(val, cfg, types), cfg));
      else scalars.push([humanize(key), cellText(kindOf(key, val, types), val, cfg)]);
    }
    if (scalars.length) out.unshift(kvBox(scalars));
    return out.join("");
  }
  return `<div class="box">${k.esc(String(data))}</div>`;
}
/**
 * A report's period as a person reads it: an ISO day day-first, a range as
 * "from to", and a period code ("2026-07") as written.
 */
function periodText(p) {
  if (!p) return "";
  const day = (v) => (typeof v === "string" && ISO_DAY.test(v) ? k.dateFmt(v) : String(v));
  if (typeof p !== "object") return day(p);
  if (p.period_code) return String(p.period_code);
  if (p.from && p.to) return `${day(p.from)} - ${day(p.to)}`;
  return day(p.from || p.as_of || "");
}
function reportBuild(title, types) {
  return (data, cfg, entity, verify) => {
    const periodStr = periodText(data && data.period);
    const meta = [[{ fr: "Édité le", en: "Generated" }, k.dateFmt(new Date())], periodStr ? [{ fr: "Période", en: "Period" }, periodStr] : null].filter(Boolean);
    const body = [k.standardHead(entity, cfg, { title: title, meta: meta }), autoBlocks(data, cfg, types), k.standardFoot(entity, cfg, verify)].join("");
    return k.shell(k.t(title, cfg.language), body, cfg);
  };
}

// [docType, title, module, sampleData]
const REPORT_SPECS = [
  ["income_statement", { fr: "Compte de résultat", en: "Income statement" }, "vault/report", { period: { period_code: "2026-07" }, produits: [{ compte: "70 Ventes", montant: 18500000 }, { compte: "75 Autres produits", montant: 900000 }], charges: [{ compte: "60 Achats", montant: 6200000 }, { compte: "64 Charges de personnel", montant: 4100000 }], result: 9100000 }],
  ["balance_sheet", { fr: "Bilan", en: "Balance sheet" }, "vault/report", { period: { as_of: "2026-07-31" }, actif: [{ poste: "Immobilisations", montant: 12000000 }, { poste: "Créances clients", montant: 4600000 }, { poste: "Trésorerie", montant: 5200000 }], passif: [{ poste: "Capital", montant: 10000000 }, { poste: "Résultat", montant: 9100000 }, { poste: "Dettes fournisseurs", montant: 2700000 }] }],
  ["trial_balance", { fr: "Balance générale", en: "Trial balance" }, "vault/report", { period: { period_code: "2026-07" }, rows: [{ account: "411 Clients", debit: 4600000, credit: 0 }, { account: "401 Fournisseurs", debit: 0, credit: 2700000 }, { account: "70 Ventes", debit: 0, credit: 18500000 }], totals: { debit: 23100000, credit: 23100000 } }],
  ["cash_flow", { fr: "Flux de trésorerie (TAFIRE)", en: "Cash flow (TAFIRE)" }, "vault/report", { period: { period_code: "2026-07" }, exploitation: 7200000, investissement: -3000000, financement: 1000000, variation_tresorerie: 5200000 }],
  ["receivables_ageing", { fr: "Balance âgée clients", en: "Receivables ageing" }, "vault/report", { period: { as_of: "2026-07-31" }, buckets: [{ tranche: "Courant", montant: 2100000 }, { tranche: "1-30 j", montant: 900000 }, { tranche: "31-60 j", montant: 600000 }, { tranche: "60+ j", montant: 1000000 }], total: 4600000 }],
  ["receivables_reminders", { fr: "Relances clients", en: "Dunning list" }, "vault/report", { period: { as_of: "2026-07-31" }, rows: [{ client: "CIMENCAM", facture: "FCT-2026-0001", jours_retard: 42, montant: 1607900 }] }],
  ["dossier_360", { fr: "Dossier 360°", en: "Operations file 360" }, "vault/report", { reference: "SBX-2026-0001", client: "CIMENCAM", statut: "En cours", marge: 620000, jalons: [{ jalon: "Arrivée navire", statut: "Fait" }, { jalon: "Dédouanement", statut: "En cours" }] }],
  ["cash_position", { fr: "Position de trésorerie", en: "Cash position" }, "vault/report", { period: { as_of: "2026-07-31" }, comptes: [{ compte: "Banque Afriland", solde: 4200000 }, { compte: "Mobile money", solde: 300000 }, { compte: "Caisse", solde: 700000 }], total: 5200000 }],
  ["procurement_spend", { fr: "Dépenses achats", en: "Procurement spend" }, "vault/report", { period: { period_code: "2026-07" }, rows: [{ fournisseur: "SDV Cameroun", commandes: 3, montant: 3200000 }, { fournisseur: "TENOR", commandes: 1, montant: 900000 }], total: 4100000 }],
  ["dossier_margin_portfolio", { fr: "Portefeuille des marges", en: "Margin portfolio" }, "vault/report", { period: { period_code: "2026-07" }, rows: [{ dossier: "SBX-2026-0001", facture_ht: 1607900, cout: 987900, marge: 620000, taux: "38.56%" }] }],
];
const TAX_SPECS = [
  ["VAT_RETURN", { fr: "Déclaration TVA", en: "VAT return" }, "finance/tax_declaration", { period: { period_code: "2026-07" }, tva_collectee: 3560000, tva_deductible: 1193000, net_a_payer: 2367000 }],
  ["DSF", { fr: "Déclaration Statistique et Fiscale", en: "DSF" }, "finance/tax_declaration", {
    period: { period_code: "2026" }, chiffre_affaires: 19400000, resultat: 9100000, impot_societes: 3003000,
    produits: [{ poste: "70 Ventes de services", montant: 18500000 }, { poste: "75 Autres produits", montant: 900000 }],
    charges: [{ poste: "60 Achats", montant: 6200000 }, { poste: "64 Charges de personnel", montant: 4100000 }],
    actif: [{ poste: "Immobilisations", montant: 12000000 }, { poste: "Créances clients", montant: 4600000 }, { poste: "Trésorerie", montant: 5200000 }],
    passif: [{ poste: "Capital", montant: 10000000 }, { poste: "Résultat net", montant: 9100000 }, { poste: "Dettes fournisseurs", montant: 2700000 }],
  }],
  ["CNPS_DECLARATION", { fr: "Déclaration CNPS (DIPE)", en: "CNPS declaration" }, "finance/tax_declaration", {
    period: { period_code: "2026-07" },
    rows: [
      { cnps_number: "CM-88231", employee_name: "Jean Mballa", gross: 850000, cnps_base: 750000, employee_pension: 31500, employer_pension: 31500, employer_family: 52500, employer_injury: 13125 },
      { cnps_number: "CM-90114", employee_name: "Alice Ngo", gross: 620000, cnps_base: 620000, employee_pension: 26040, employer_pension: 26040, employer_family: 43400, employer_injury: 10850 },
    ],
    totals: { gross: 1470000, cnps_base: 1370000, employee_pension: 57540, employer_pension: 57540, employer_family: 95900, employer_injury: 23975, total: 234955 },
  }],
];
// Columns a key name cannot type on its own. The rest are typed by kindOf.
const REPORT_TYPES = {
  dossier_margin_portfolio: { taux: "text" },
};
for (const [docType, title, moduleHint, sampleData] of [...REPORT_SPECS, ...TAX_SPECS]) {
  TEMPLATES[docType] = { docType, title, module: moduleHint, report: true, fields: ["branded statement"], build: reportBuild(title, REPORT_TYPES[docType]), sampleData };
}

/* ── Bespoke statutory forms (faithful Cameroon structure; refine to pixel-exact
 * against the DGI/CNPS master PDFs when available). They read both the live
 * producer output and the bundled sample via field fallbacks. ──────────────── */
const firstNum = (...xs) => { for (const x of xs) if (x !== undefined && x !== null) return Number(x); return 0; };
function formTable(rows, cfg) {
  return `<table class="items" style="max-width:560px"><tbody>${rows.map((r) => `<tr${r[2] ? ` style="background:${cfg.accent || "#F5821F"}0d"` : ""}><td${r[2] ? ' style="font-weight:700"' : ""}>${k.esc(r[0])}</td><td class="num"${r[2] ? ' style="font-weight:700"' : ""}>${k.xaf(r[1], cfg)}</td></tr>`).join("")}</tbody></table>`;
}

function vatReturnBuild(data, cfg, entity, verify) {
  const collected = firstNum(data.output_vat, data.tva_collectee);
  const deductible = firstNum(data.input_vat, data.tva_deductible);
  const net = data.net !== undefined ? Number(data.net) : (data.net_a_payer !== undefined ? Number(data.net_a_payer) : collected - deductible);
  const due = data.vat_due !== undefined ? Number(data.vat_due) : firstNum(data.net_a_payer, Math.max(net, 0));
  const credit = data.vat_credit !== undefined ? Number(data.vat_credit) : Math.max(-net, 0);
  const period = periodText(data.period);
  const meta = [[{ fr: "Régime", en: "Regime" }, "Réel / Actual"], period ? [{ fr: "Période", en: "Period" }, period] : null, entity.niu ? [{ fr: "NIU", en: "Tax ID" }, entity.niu] : null].filter(Boolean);
  const body = [
    k.standardHead(entity, cfg, { title: { fr: "Déclaration de TVA", en: "VAT return" }, meta: meta }),
    k.section({ fr: "Taux", en: "Rate" }, `<div class="box">TVA 19,25% : droit commun / standard rate</div>`, cfg),
    k.section({ fr: "Liquidation", en: "Computation" }, formTable([
      [k.t({ fr: "TVA collectée (aval)", en: "Output VAT (collected)" }, cfg.language), collected],
      [k.t({ fr: "TVA déductible (amont)", en: "Input VAT (deductible)" }, cfg.language), deductible],
      [k.t({ fr: "TVA nette", en: "Net VAT" }, cfg.language), net],
      [k.t({ fr: "TVA à payer", en: "VAT due" }, cfg.language), due, true],
      [k.t({ fr: "Crédit à reporter", en: "Credit carried forward" }, cfg.language), credit],
    ], cfg), cfg),
    k.standardFoot(entity, cfg, verify),
  ].join("");
  return k.shell("VAT return", body, cfg);
}

function cnpsBuild(data, cfg, entity, verify) {
  const totals = data.totals || {};
  const rows = data.rows || [];
  const cols = [
    { key: "cnps_number", label: { fr: "Matricule", en: "CNPS no." } },
    { key: "employee_name", label: { fr: "Nom", en: "Name" } },
    { key: "gross", label: { fr: "Salaire brut", en: "Gross" }, num: true },
    { key: "cnps_base", label: { fr: "Base plafonnée", en: "Capped base" }, num: true },
    { key: "employee_pension", label: { fr: "Pension sal. 4,2%", en: "Empl. pension" }, num: true },
    { key: "employer_pension", label: { fr: "Pension pat. 4,2%", en: "Empr. pension" }, num: true },
    { key: "employer_family", label: { fr: "Prest. fam. 7%", en: "Family" }, num: true },
    { key: "employer_injury", label: { fr: "Acc. travail", en: "Injury" }, num: true },
  ];
  const trows = rows.map((r) => { const o = {}; for (const c of cols) o[c.key] = c.num ? k.xaf(r[c.key], cfg) : (r[c.key] || ""); return o; });
  const period = data.period && (data.period.period_code || "");
  const meta = [entity.legal_name ? [{ fr: "Employeur", en: "Employer" }, entity.legal_name] : null, period ? [{ fr: "Période", en: "Period" }, period] : null].filter(Boolean);
  const body = [
    k.standardHead(entity, cfg, { title: { fr: "Déclaration CNPS (DIPE)", en: "CNPS declaration" }, meta: meta }),
    rows.length ? k.section({ fr: "Détail des cotisations", en: "Contributions detail" }, k.lineTable(cols, trows, cfg), cfg) : "",
    k.section({ fr: "Récapitulatif", en: "Summary" }, formTable([
      [k.t({ fr: "Pension, part salariale (4,2%)", en: "Pension, employee (4.2%)" }, cfg.language), firstNum(totals.employee_pension, data.part_salariale)],
      [k.t({ fr: "Pension, part patronale (4,2%)", en: "Pension, employer (4.2%)" }, cfg.language), firstNum(totals.employer_pension)],
      [k.t({ fr: "Prestations familiales (7%)", en: "Family benefits (7%)" }, cfg.language), firstNum(totals.employer_family)],
      [k.t({ fr: "Accidents du travail", en: "Work-injury" }, cfg.language), firstNum(totals.employer_injury)],
      [k.t({ fr: "TOTAL À VERSER", en: "TOTAL DUE" }, cfg.language), firstNum(totals.total, data.total_a_verser), true],
    ], cfg), cfg),
    `<p class="muted" style="margin-top:8px">${k.t({ fr: "Plafond mensuel", en: "Monthly ceiling" }, cfg.language)}: ${k.xaf(750000, cfg)}</p>`,
    k.standardFoot(entity, cfg, verify),
  ].join("");
  return k.shell("CNPS declaration", body, cfg);
}

function dsfBuild(data, cfg, entity, verify) {
  const ca = firstNum(data.chiffre_affaires, data.revenue, data.turnover);
  const result = firstNum(data.resultat, data.result, data.net_result);
  const isRate = data.is_rate !== undefined ? Number(data.is_rate) : 33; // Cameroon IS 30% + 10% CAC.
  const is = data.impot_societes !== undefined ? Number(data.impot_societes) : Math.round(Math.max(result, 0) * isRate / 100);
  const period = periodText(data.period);
  const meta = [
    entity.legal_name ? [{ fr: "Contribuable", en: "Taxpayer" }, entity.legal_name] : null,
    entity.niu ? [{ fr: "NIU", en: "Tax ID" }, entity.niu] : null,
    entity.rccm ? [{ fr: "RCCM", en: "Trade reg." }, entity.rccm] : null,
    period ? [{ fr: "Exercice", en: "Fiscal year" }, period] : null,
  ].filter(Boolean);
  const stmtCols = (labelPair) => [{ key: "poste", label: labelPair }, { key: "montant", label: { fr: "Montant", en: "Amount" }, num: true }];
  const mapStmt = (arr) => arr.map((r) => ({ poste: r.poste || r.compte || "", montant: k.xaf(firstNum(r.montant, r.amount), cfg) }));
  const produits = data.produits || [], charges = data.charges || [], actif = data.actif || [], passif = data.passif || [];
  const sections = [
    k.standardHead(entity, cfg, { title: { fr: "Déclaration Statistique et Fiscale (DSF)", en: "Statistical & tax return (DSF)" }, meta: meta }),
    k.section({ fr: "Cadre A : Identification", en: "Section A: Identification" }, `<div class="box">${k.t({ fr: "Régime du réel, Système comptable OHADA (SYSCOHADA révisé)", en: "Actual regime, OHADA accounting (revised SYSCOHADA)" }, cfg.language)}</div>`, cfg),
  ];
  if (produits.length || charges.length) {
    sections.push(k.section({ fr: "Cadre B : Compte de résultat", en: "Section B: Income statement" }, [
      produits.length ? k.lineTable(stmtCols({ fr: "Produits", en: "Income" }), mapStmt(produits), cfg) : "",
      charges.length ? k.lineTable(stmtCols({ fr: "Charges", en: "Expenses" }), mapStmt(charges), cfg) : "",
    ].join(""), cfg));
  }
  if (actif.length || passif.length) {
    sections.push(k.section({ fr: "Cadre C : Bilan", en: "Section C: Balance sheet" }, [
      actif.length ? k.lineTable(stmtCols({ fr: "Actif", en: "Assets" }), mapStmt(actif), cfg) : "",
      passif.length ? k.lineTable(stmtCols({ fr: "Passif", en: "Liabilities & equity" }), mapStmt(passif), cfg) : "",
    ].join(""), cfg));
  }
  sections.push(
    k.section({ fr: "Cadre D : Détermination de l'impôt", en: "Section D: Tax computation" }, formTable([
      [k.t({ fr: "Chiffre d'affaires", en: "Turnover" }, cfg.language), ca],
      [k.t({ fr: "Résultat de l'exercice", en: "Result for the year" }, cfg.language), result],
      [`${k.t({ fr: "Impôt sur les sociétés", en: "Corporate income tax" }, cfg.language)} (${isRate}%)`, is, true],
    ], cfg), cfg),
    `<p class="muted" style="margin-top:8px">${k.t({ fr: "Résumé structuré SYSCOHADA, à compléter sur la liasse officielle DGI.", en: "Structured SYSCOHADA summary, to file on the official DGI liasse." }, cfg.language)}</p>`,
    k.standardFoot(entity, cfg, verify),
  );
  return k.shell("DSF", sections.join(""), cfg);
}

/* ── The Certificate of Completion (SIGNATURE_ENGINEERING_GUIDE §6.7) ────────
 *
 * Written as a function rather than inline in TEMPLATES because it is the one
 * document in the registry whose CONTENT is an argument about evidence rather
 * than a business record — it has seven mandated sections, in a mandated
 * order, and each one is there because a dispute would ask for it.
 *
 * Two things it does that no other template does:
 *
 *   · It prints the FULL hashes. Everywhere else in this programme a digest is
 *     truncated to sixteen and labelled (§3.12), because an unlabelled
 *     fragment invites a reader to think it is the whole thing. Here the whole
 *     thing is the point: a reader is meant to be able to recompute it.
 *   · It carries NO verification block of its own. The certificate is not a
 *     signed document — it is the evidence ABOUT one — and printing a QR that
 *     resolved to the certificate itself would be a circle. It prints the
 *     SUBJECT document's code instead, in §6.7 item 6.
 */
function certificateBuild(d, cfg, entity) {
  const L = cfg.language === "en" ? "en" : "fr";
  const T = (fr, en) => k.t({ fr, en }, cfg.language);
  const rows = (pairs) => `<table class="items" style="width:100%"><tbody>${pairs
    .filter((p) => p && p[1] !== null && p[1] !== undefined && p[1] !== "")
    .map(([label, value, mono]) => `<tr><td style="width:38%;color:#6B7A90">${k.esc(label)}</td><td${mono ? ' style="font-family:monospace;word-break:break-all"' : ""}>${k.esc(value)}</td></tr>`)
    .join("")}</tbody></table>`;

  const when = (s) => (s && s.utc ? `${s.local || s.utc}${s.local ? ` (${s.utc})` : ""}` : "");

  const body = [
    k.standardHead(entity, cfg, { title: { fr: "Certificat d'exécution", en: "Certificate of completion" }, number: String(d.request_id || "").slice(0, 8).toUpperCase(), meta: [[{ fr: "Terminé le", en: "Completed" }, when(d.completed_at)],
        [{ fr: "Signatures", en: "Signatures" }, `${d.chain.signed} / ${d.chain.of}`]] }),

    // 1. Document identity.
    k.section({ fr: "1. Le document", en: "1. The document" }, rows([
      [T("Type", "Type"), d.document.doc_type],
      [T("Référence", "Reference"), d.document.reference],
      [T("Référence interne", "Internal reference"), d.document.entity_ref],
      [T("Version du format", "Payload version"), String(d.document.payload_version)],
      [T("Empreinte du contenu", "Content hash"), d.document.content_hash, true],
      [T("Empreinte du fichier", "Artifact hash"), d.document.artifact_hash, true],
    ]), cfg),

    d.document.as_signed
      ? k.section({ fr: "1b. Le document tel que signé", en: "1b. The document as signed" },
        rows(d.document.as_signed.fields.map((f) => [f.label, f.value])), cfg)
      : "",

    // 2. Every party, with the provenance of their address.
    k.section({ fr: "2. Les parties", en: "2. The parties" },
      d.parties.map((p) => `<div class="box" style="margin-bottom:8px">${rows([
        [T("Ordre", "Order"), `${p.sequence_no}: ${p.party_kind}`],
        [T("Nom", "Name"), [p.full_name, p.party_role].filter(Boolean).join(" · ")],
        [T("Adresse", "Address"), p.email],
        [T("Origine de l'adresse", "Provenance of the address"), p.source_words],
        [T("Saisie par", "Entered by"), p.override_by],
        [T("Motif de la saisie", "Reason given"), p.override_reason],
        [T("Statut", "Status"), p.status],
        [T("Motif du refus", "Decline reason"), p.decline_reason],
        [T("Envoyé", "Sent"), when(p.sent_at)],
        [T("Consulté", "Viewed"), when(p.viewed_at)],
        [T("Réglé", "Settled"), when(p.settled_at)],
      ])}</div>`).join(""), cfg),

    // 3. Every signing act — the evidence ACTUALLY collected.
    k.section({ fr: "3. Les actes de signature", en: "3. The signing acts" },
      d.acts.map((a) => `<div class="box" style="margin-bottom:8px">${rows([
        [T("Signataire", "Signer"), [a.signer_name, a.signer_role].filter(Boolean).join(" · ")],
        [T("Pour", "On behalf of"), a.party],
        [T("Identité", "Identity"), a.identity_words],
        [T("Méthode retenue", "Method offered"), a.preset_code],
        [T("Preuve recueillie", "Evidence collected"), a.assurance_level],
        [T("Motif", "Reason"), a.sign_reason],
        [T("Signé", "Signed"), when(a.signed_at)],
        [a.ip_masked ? T("Réseau (masqué)", "Network (masked)") : T("Adresse IP", "IP address"), a.ip],
        [T("Appareil", "Device"), a.device],
        [T("Empreinte signée", "Hash signed"), a.content_hash, true],
        [T("Code de vérification", "Verification code"), a.verify_code],
      ])}</div>`).join(""), cfg),

    // 4. The identity proof. The part a dispute turns on.
    k.section({ fr: "4. Preuve d'identité (codes e-mail)", en: "4. Identity proof (email codes)" },
      d.challenges.length
        ? d.challenges.map((c) => `<div class="box" style="margin-bottom:8px">${rows([
          [T("Partie", "Party"), c.party_name],
          [T("Envoyé à", "Sent to"), c.sent_to],
          [T("Envoyé", "Sent"), when(c.sent_at)],
          [T("Vérifié", "Verified"), when(c.verified_at)],
          [T("Tentatives", "Attempts"), String(c.attempts)],
          [T("Renvois", "Resends"), String(c.resends)],
          [T("Lié à l'empreinte", "Bound to hash"), c.bound_to_content_hash, true],
        ])}</div>`).join("")
        : `<div class="box">${k.esc(T("Aucun code n'a été requis pour cette chaîne.", "No emailed code was required for this chain."))}</div>`, cfg),

    // 5. The timeline, with correlation ids.
    k.section({ fr: "5. Journal des événements", en: "5. Event timeline" },
      k.lineTable(
        [{ key: "at", label: { fr: "Horodatage", en: "Timestamp" } },
          { key: "action", label: { fr: "Événement", en: "Event" } },
          { key: "actor", label: { fr: "Acteur", en: "Actor" } },
          { key: "request_id", label: { fr: "Corrélation", en: "Correlation" } }],
        d.timeline.map((e) => ({ at: when(e.at), action: e.action, actor: e.actor || "—", request_id: e.request_id || "—" })),
        cfg,
      ), cfg),

    // 6. How to re-check it independently, a decade from now.
    d.verification
      ? k.section({ fr: "6. Vérification indépendante", en: "6. Independent verification" }, rows([
        [T("Page de vérification", "Verification page"), d.verification.url],
        [T("Code", "Code"), d.verification.code],
        [T("Comment faire", "How"), d.verification.instructions],
      ]), cfg)
      : "",

    // 7. Who issued it.
    d.issuer
      ? k.section({ fr: "7. Émetteur", en: "7. Issuer" }, rows([
        [T("Raison sociale", "Legal name"), d.issuer.legal_name],
        ["RCCM", d.issuer.rccm],
        ["NIU", d.issuer.niu],
        [T("Adresse", "Address"), d.issuer.address],
      ]), cfg)
      : "",

    `<p class="muted" style="margin-top:14px;font-size:9.5px">${k.esc(T(
      `Document généré le ${when(d.generated_at)}. Il est produit une seule fois et archivé ; une régénération produirait un fichier différent.`,
      `Generated ${when(d.generated_at)}. Produced once and archived: a regenerated copy would be a different file.`,
    ))}</p>`,
    // No verify block: see the header. `null` rather than an omitted argument
    // so a reader sees the decision rather than an oversight.
    k.standardFoot(entity, cfg, null),
  ].join("");

  return k.shell(`Certificate ${String(d.request_id || "").slice(0, 8)}`, body, { ...cfg, language: L });
}

TEMPLATES.SIGNATURE_CERTIFICATE = {
  docType: "SIGNATURE_CERTIFICATE",
  title: { fr: "Certificat d'exécution", en: "Certificate of completion" },
  module: "vault/signature_request",
  fields: ["evidence sections (fixed)"],
  build: certificateBuild,
  sampleData: {
    request_id: "3f9c1a20-0000-0000-0000-000000000000",
    language: "en",
    completed_at: { utc: "2026-03-11 09:14:02 UTC", local: "11 Mar 2026, 10:14:02 WAT" },
    generated_at: { utc: "2026-03-11 09:14:05 UTC", local: "11 Mar 2026, 10:14:05 WAT" },
    chain: { signed: 2, of: 2 },
    document: {
      doc_type: "FINAL_INVOICE", reference: "FCT-2026-0001", entity_ref: "final_invoice:abc",
      payload_version: 1,
      content_hash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      artifact_hash: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      as_signed: { doc_type: "FINAL_INVOICE", title: "Invoice", fields: [{ key: "number", label: "Reference", value: "FCT-2026-0001" }], detail: null },
    },
    parties: [], acts: [], challenges: [], timeline: [],
    verification: { url: "https://smartls.praxisls.com/v/A4B7K92MXQ1P", code: "A4B7-K92M-XQ1P", instructions: "Enter this code on the issuer's verification page." },
    issuer: { legal_name: "SMART LOGISTICS SARL", rccm: "RC/DLA/2019/B/1234", niu: "M011912345678K", address: "Bonanjo, Douala" },
  },
};

/**
 * The Organisation chart (People & HR › Organisation, Download PDF). Prints
 * `employees.orgchart.assemble()`: the departments and every employee the
 * screen draws. Rendered on demand and not vaulted. See org-chart-document.js.
 */
TEMPLATES.ORG_CHART = {
  docType: "ORG_CHART",
  title: { fr: "Organigramme", en: "Organisation Chart" },
  module: "master/employees",
  fields: ["departments (fixed)", "reporting lines (fixed)"],
  build: (data, cfg, entity) => orgChartDocument.build(data, cfg, entity),
  sampleData: orgChartDocument.sampleData,
};

TEMPLATES.VAT_RETURN.build = vatReturnBuild;
TEMPLATES.VAT_RETURN.fields = ["official TVA layout"];
TEMPLATES.CNPS_DECLARATION.build = cnpsBuild;
TEMPLATES.CNPS_DECLARATION.fields = ["official DIPE layout"];
TEMPLATES.DSF.build = dsfBuild;
TEMPLATES.DSF.fields = ["SYSCOHADA structured layout"];

const list = () => Object.values(TEMPLATES).map((t) => ({ docType: t.docType, title: t.title, module: t.module, fields: t.fields || [], report: !!t.report }));
const get = (docType) => TEMPLATES[docType] || null;

/* ── The covering email ──────────────────────────────────────────────────── */

/**
 * The subject and body a document is emailed under.
 *
 * ── Why it lives beside the template ───────────────────────────────────────
 * Because it is the same document. The sheet and the note that carries it say
 * the same thing to the same person on the same day, and the one way to
 * guarantee they never contradict each other is to write them in one place.
 * The alternative — wording typed into a screen — drifts from the document the
 * first time a doc type changes shape, and nobody notices until a client is
 * told to sign something the attachment does not ask for.
 *
 * ── Monolingual, by the same rule as the sheet ─────────────────────────────
 * {fr,en} pairs resolved through `k.t`. A French document must not arrive under
 * an English subject line: that is the same defect as "Ordre de transit /
 * Transit order" on the page, wearing an envelope.
 *
 * ── The optional segment ───────────────────────────────────────────────────
 * `[[ … {token} … ]]` drops entirely when a token inside it is empty. A note
 * raised outside a file has no reference, and "concerne le dossier " with
 * nothing after it is worse than a sentence that never mentions one.
 */
const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
};

/** "July 2026" / "juillet 2026" from a "2026-07" period code. */
function monthText(code, language) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(code || ""));
  if (!m) return "";
  return `${MONTHS[language === "fr" ? "fr" : "en"][Number(m[2]) - 1] || m[2]} ${m[1]}`;
}

const EMAIL_TOKENS = (data = {}, entity = {}, language = "fr") => {
  const totals = data.totals || {};
  const ccy = data.currency || "XAF";
  const amount = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? "" : k.money(Number(v), ccy));
  const off = advanceOf(data, ccy);
  return {
    number: data.number || "",
    // An invoice names its file beside what its signature covers (`file_ref`).
    dossier_ref: data.dossier_ref || data.file_ref || "",
    date: k.dateFmt(data.date) || "",
    delivery_date: k.dateFmt(data.delivery_date) || "",
    delivery_on: k.dateFmt(data.delivery_on) || "",
    due: k.dateFmt(data.due) || "",
    valid_until: k.dateFmt(data.valid_until) || "",
    original_ref: data.original_ref || "",
    total: amount(totals.total_ttc ?? data.total),
    amount: amount(data.amount),
    // Only when an advance was deducted: what is left to pay is then not the total.
    ...(off ? { advance: amount(off.advance), left: amount(off.left) } : {}),
    period: monthText(data.period_code, language) || (data.period_from && data.period_to ? `${k.dateFmt(data.period_from)} ${language === "fr" ? "au" : "to"} ${k.dateFmt(data.period_to)}` : ""),
    // Whoever the document is addressed to, by the same reading the file name
    // and the View page use: a contract's `party` is a label, not a name.
    party_name: documentFacts.partyName(null, data) || "",
    entity_name: entity.legal_name || "",
  };
};

/**
 * The covering note of every other document the View page can send.
 *
 * Kept beside the two templates that carry their own (`email` on DELIVERY_NOTE
 * and TRANSIT_ORDER) rather than inside each entry, because three of these
 * types are modules of their own (payslip, contract). An employment contract is
 * not here on purpose: it is never emailed as a plain attachment, it goes out
 * through Send for Signature (EMP-04).
 *
 * Same rules as above: one language per note, no dashes, an optional segment
 * vanishes when its token is empty. A client or a supplier is greeted formally
 * (EML-01); only the payslip, which goes to a colleague, uses a name.
 */
const EMAIL_COPY = {
  FINAL_INVOICE: {
    subject: { fr: "Facture {number}[[, dossier {dossier_ref}]]", en: "Invoice {number}[[, file {dossier_ref}]]" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint la facture {number}[[ relative au dossier {dossier_ref}]][[, d'un montant de {total}]][[, payable au plus tard le {due}]].[[ Votre avance de {advance} est déduite : il reste {left} à payer.]]\n\n"
        + "Nous restons à votre disposition pour toute question.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached invoice {number}[[ for file {dossier_ref}]][[, for {total}]][[, due on {due}]].[[ Your advance of {advance} is deducted, which leaves {left} to pay.]]\n\n"
        + "Please let us know if you have any question.\n\nKind regards,\n{entity_name}",
    },
  },
  PROFORMA_ADVANCE: {
    subject: { fr: "Facture proforma {number}", en: "Proforma invoice {number}" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint la facture proforma {number}[[ d'un montant de {total}]][[, valable jusqu'au {valid_until}]].\n\n"
        + "Son règlement nous permet d'engager les opérations pour votre compte.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached proforma invoice {number}[[ for {total}]][[, valid until {valid_until}]].\n\n"
        + "Its payment lets us start the work on your behalf.\n\nKind regards,\n{entity_name}",
    },
  },
  QUOTATION: {
    subject: { fr: "Devis {number}", en: "Quotation {number}" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre devis {number}[[ d'un montant de {total}]][[, valable jusqu'au {valid_until}]].\n\n"
        + "Nous restons à votre disposition pour toute précision.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached our quotation {number}[[ for {total}]][[, valid until {valid_until}]].\n\n"
        + "We are happy to answer any question.\n\nKind regards,\n{entity_name}",
    },
  },
  CREDIT_NOTE: {
    subject: { fr: "Avoir {number}", en: "Credit note {number}" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint l'avoir {number}[[ d'un montant de {total}]][[, sur la facture {original_ref}]].\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached credit note {number}[[ for {total}]][[, against invoice {original_ref}]].\n\nKind regards,\n{entity_name}",
    },
  },
  PAYMENT_RECEIPT: {
    subject: { fr: "Reçu de paiement {number}", en: "Payment receipt {number}" },
    body: {
      fr: "Madame, Monsieur,\n\nNous vous remercions de votre règlement. Veuillez trouver ci-joint le reçu {number}[[ de {amount}]][[, reçu le {date}]].\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nThank you for your payment. Please find attached receipt {number}[[ for {amount}]][[, received on {date}]].\n\nKind regards,\n{entity_name}",
    },
  },
  PURCHASE_ORDER: {
    subject: { fr: "Bon de commande {number}", en: "Purchase order {number}" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre bon de commande {number}[[ d'un montant de {total}]][[, pour une livraison le {delivery_on}]].\n\n"
        + "Merci de nous confirmer sa bonne réception et la date de livraison.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached our purchase order {number}[[ for {total}]][[, for delivery on {delivery_on}]].\n\n"
        + "Please confirm that you received it, and the delivery date.\n\nKind regards,\n{entity_name}",
    },
  },
  PAYSLIP: {
    subject: { fr: "Votre bulletin de paie[[ de {period}]]", en: "Your payslip[[ for {period}]]" },
    body: {
      fr: "Bonjour[[ {party_name}]],\n\nVeuillez trouver ci-joint votre bulletin de paie[[ de {period}]].\n\n"
        + "Pour toute question, adressez-vous au service des ressources humaines.\n\nCordialement,\n{entity_name}",
      en: "Hello[[ {party_name}]],\n\nPlease find attached your payslip[[ for {period}]].\n\n"
        + "If you have any question about it, please contact Human Resources.\n\nKind regards,\n{entity_name}",
    },
  },
  DUNNING_LETTER: {
    subject: { fr: "Relance de paiement[[, {party_name}]]", en: "Payment reminder[[, {party_name}]]" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre relance au sujet des factures restant dues sur votre compte[[, pour un total de {total}]].\n\n"
        + "Si votre règlement est déjà parti, merci de ne pas tenir compte de ce message.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached our reminder about the invoices still open on your account[[, for a total of {total}]].\n\n"
        + "If you have already paid, please disregard this message, with our thanks.\n\nKind regards,\n{entity_name}",
    },
  },
};

/**
 * Fill one template string. Unknown tokens resolve to empty rather than
 * printing their own braces at a client — a typo in the wording above should
 * read as a missing word, not as machinery showing through.
 */
function fillCopy(text, tokens) {
  return String(text || "")
    // Optional segments first: the whole segment goes if any token in it is empty.
    .replace(/\[\[([\s\S]*?)\]\]/g, (_m, seg) => {
      const names = [...String(seg).matchAll(/\{(\w+)\}/g)].map((x) => x[1]);
      if (names.some((n) => !tokens[n])) return "";
      return seg;
    })
    .replace(/\{(\w+)\}/g, (_m, name) => tokens[name] || "")
    // Interpolation can leave doubled spaces where a token was empty.
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * The subject and body for one document, in one language.
 *
 * Returns null for a doc type with no wording of its own — the caller then
 * opens an empty composer, which is honest. Inventing a generic "Please find
 * attached" for a payslip would put our words on a document nobody wrote them
 * for.
 */
function emailCopy(docType, data = {}, { language = "fr", entity = {} } = {}) {
  const tpl = get(docType);
  const copy = (tpl && (tpl.email || EMAIL_COPY[docType])) || null;
  if (!copy) return null;
  const tokens = EMAIL_TOKENS(data, entity, language);
  return {
    subject: fillCopy(k.t(copy.subject, language), tokens),
    body: fillCopy(k.t(copy.body, language), tokens),
  };
}

module.exports = { TEMPLATES, list, get, emailCopy, fillCopy, periodText, kindOf, EMAIL_COPY };
