/**
 * WHAT WE BUY, on the approved design (priced-document.js):
 *
 *   PURCHASE_REQUEST   asked for inside the company, with an estimate
 *   PURCHASE_ORDER     sent to the supplier: what, for how much, when and where
 *   SUPPLIER_INVOICE   our copy of the bill the supplier sent us
 *
 * The lines print one by one: somebody counts them on delivery and checks them
 * against the bill. What comes off the total (a tax withheld, an advance) stands
 * under it, and the amount written out is what the supplier receives.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;
const ORDER = L("Bon de commande", "Purchase Order");
const BILL = L("Facture fournisseur", "Supplier Invoice");
const REQUEST = L("Demande d'achat", "Purchase Request");
/** Across our copy of a supplier's bill: the original is theirs. */
const COPY = L("COPIE", "COPY");

/** How a purchase is paid: the codes the order keeps. */
const MEANS = {
  BANK: L("par virement bancaire", "by bank transfer"), CASH: L("en espèces", "in cash"),
  MOBILE_MONEY: L("par mobile money", "by mobile money"), CHEQUE: L("par chèque", "by cheque"),
};

/** Who signed: us or the supplier, and whether it was the approval. */
const ours = (sig) => !has(sig.party) || sig.party === "INTERNAL";
const approves = (sig) => ["APPROVED_DISPATCH", "APPROVED_PAYMENT", "REVIEWED_ACCEPTED"].includes(sig.reasonCode);
const signedBySupplier = (d) => (Array.isArray(d.seals) ? d.seals : []).some((sig) => sig && !ours(sig));

const nameOf = (d) => (d.party && has(d.party.name) && d.party.name !== "—" ? d.party.name : null);
/** A company or a person, with what the record says of them under the name. */
const party = (label, d) => [label, nameOf(d), { span: 2, sub: ((d.party || {}).lines || []).filter(has).join("\n") }];

/** "14 days, by bank transfer": the days when there are some, then how. */
function paymentTerms(d, cfg) {
  const how = MEANS[d.payment_means];
  if (!how) return null;
  const days = Number(d.pay_days) > 0
    ? p.pick(L(`${Number(d.pay_days)} jours`, `${Number(d.pay_days)} days`), cfg)
    : p.pick(L("À réception", "On receipt"), cfg);
  return `${days}, ${p.pick(how, cfg)}`;
}

/** The total, and under it what comes off and what is left, with the words beside the amount they write out. */
function totals(d, money, cfg, offs, { left, label }) {
  const words = p.inWords(d.amount_in_words, d, money.ccy, cfg);
  const before = [{ label: L("Total HT", "Subtotal"), amount: money.subtotal }, ...money.vat];
  const off = p.leftBlock(offs, left, money, cfg, { label, words, under: before.length });
  return [p.totalBlock(before, money, cfg, { words: off ? null : words }), off];
}

const purchaseOrder = p.paper(ORDER, (d, cfg, entity) => {
  const money = p.priced(d, cfg);
  const t = d.totals || {};
  return [
    s.facts([
      party(L("Fournisseur", "Supplier"), d),
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Date de livraison", "Delivery Date"), k.dateFmt(d.delivery_on)],
      [L("Livrer à", "Deliver To"), d.ship_to || entity.legal_name, { span: 2, sub: d.delivery_location }],
      [L("Paiement", "Payment"), paymentTerms(d, cfg)],
      [L("Échéance", "Due"), k.dateFmt(d.due_on)],
    ]),
    p.priceTable(money, cfg),
    ...totals(d, money, cfg, [
      [L(`Retenue à la source ${s.typedFigure(d.air_rate, 4, cfg)} %`, `Tax Withheld ${s.typedFigure(d.air_rate, 4, cfg)}%`), Number(d.air_rate) > 0 ? t.withholding : 0],
      [L("Acompte versé", "Advance Paid"), d.adv_paid],
    ], { left: t.net_payable, label: L("Net à payer", "Net Payable") }),
    s.pair([
      s.text(L("Observations", "Remarks"), [{ typed: d.remarks }]),
      cfg.show && cfg.show.terms === false ? null : s.text(L("Conditions", "Terms"), [{ typed: cfg.terms }]),
    ]),
    p.signers([
      [L("Émis par", "Issued By"), d.issuer_name, d.issuer_title, (sig) => ours(sig) && !approves(sig)],
      [L("Approuvé par", "Approved By"), d.approver_name, d.approver_title, (sig) => ours(sig) && approves(sig)],
      signedBySupplier(d) ? [L("Pour le fournisseur", "For the Supplier"), null, null, (sig) => !ours(sig)] : null,
    ], cfg, { seals: d.seals, signable: true }),
  ];
});

const supplierInvoice = p.paper(BILL, (d, cfg, entity) => {
  const money = p.priced(d, cfg);
  const t = d.totals || {};
  return [
    s.facts([
      party(L("Fournisseur", "Supplier"), d),
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Échéance", "Due"), k.dateFmt(d.due)],
      [L("Facturé à", "Billed To"), entity.legal_name, { span: 2 }],
      [L("N° du fournisseur", "Supplier's Number"), d.supplier_ref, { mono: true }],
      [L("Bon de commande", "Purchase Order"), d.po_ref, { mono: true }],
      [L("Sans bon de commande", "No Purchase Order"), d.no_po ? p.pick(d.no_po, cfg) : null],
    ]),
    p.priceTable(money, cfg),
    ...totals(d, money, cfg, [[L("Retenue à la source", "Tax Withheld"), t.wht_total]], { left: t.net_payable, label: L("Net à payer", "Amount to Pay") }),
    p.wordsBlock(d, cfg),
    p.signers([[L("Comptabilisé par", "Posted By"), d.posted_by_name, d.posted_by_title]], cfg, { seals: d.seals }),
  ];
}, { stamp: COPY });

const purchaseRequest = p.paper(REQUEST, (d, cfg) => {
  const money = p.priced(d, cfg);
  return [
    s.facts([
      party(L("Demandeur", "Requested By"), { party: { name: nameOf(d) || d.requester_name, lines: [d.requester_title] } }),
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Service", "Department"), d.department],
    ]),
    p.priceTable(money, cfg),
    p.totalBlock([], money, cfg, { label: L("Total estimé", "Estimated Total") }),
    s.text(L("Motif", "Reason"), [{ typed: d.reason }]),
    p.wordsBlock(d, cfg),
    p.signers([
      [L("Demandé par", "Requested By"), d.requester_name, d.requester_title, (sig) => !approves(sig)],
      [L("Approuvé par", "Approved By"), d.approver_name, d.approver_title, approves],
    ], cfg, { seals: d.seals, signable: true }),
  ];
});

/* ── what the Studio shows a company that has none yet ─────────────────────── */

const LINES = [
  { label: "Transport Douala, Yaoundé", qty: 2, unit: 450000, tax: 19.25, amount: 900000 },
  { label: "Manutention", qty: 1, unit: 180000, tax: 19.25, amount: 180000 },
];
const orderSample = {
  number: "BC-2026-0031", date: "2026-07-27", delivery_on: "2026-08-05", due_on: "2026-08-19", payment_means: "BANK", pay_days: 14, delivery_location: "Entrepôt de Douala",
  party: samples.SUPPLIER, lines: LINES, currency: "XAF", air_rate: 2.2, adv_paid: 0,
  totals: { service_ht: 1080000, vat_total: 207900, total_ttc: 1287900, withholding: 23760, net_payable: 1264140 }, amount_in_words: 1264140,
  remarks: "Livraison en semaine, de 8 h à 16 h.",
};
const billSample = {
  number: "FF-2026-0088", date: "2026-07-27", due: "2026-08-26", supplier_ref: "INV-9921", po_ref: "BC-2026-0031", party: samples.SUPPLIER,
  lines: LINES, currency: "XAF", totals: { service_ht: 1080000, vat_total: 207900, wht_total: 23760, total_ttc: 1287900, net_payable: 1264140 }, amount_in_words: 1264140,
};
const requestSample = {
  number: "DA-2026-0014", date: "2026-07-27", department: "Opérations", party: { name: samples.PERSON, lines: ["Opérations"] }, requester_name: samples.PERSON, requester_title: "Chef de quai",
  lines: LINES.map(({ tax: _tax, ...l }) => l), totals: { total_ttc: 1080000 }, reason: "Remplacement avant la haute saison", currency: "XAF",
};

module.exports = { purchaseOrder, supplierInvoice, purchaseRequest, orderSample, billSample, requestSample };
