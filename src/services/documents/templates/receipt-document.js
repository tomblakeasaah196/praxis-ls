/**
 * WHAT A CLIENT IS GIVEN FOR THEIR MONEY, on the approved design (sheet.js):
 *
 *   PAYMENT_RECEIPT    a payment, and the invoices it pays
 *   PROFORMA_ADVANCE   money paid before the invoice, for one operations file
 *
 * ── AN ADVANCE IS A RECEIPT ────────────────────────────────────────────────
 *
 * The record is money the client has paid (MOD-50: Dr treasury / Cr advances).
 * It used to print as a "Proforma invoice" with a line and a total, under an
 * email asking for the payment that had just been made. It says what it is now:
 * received, from whom, when, how much, for which shipment. The next invoice of
 * the file deducts it and says so (INV-08). When its company counts VAT on its
 * deposits it says what the money covers, in the order it is shared: the
 * disbursements first, then the services and their VAT (BIL-03).
 *
 * ── IT STAYS WHAT WAS GIVEN ────────────────────────────────────────────────
 *
 * What has been deducted since is the business of the invoices and of the
 * client's statement, not of this paper: two prints of one receipt agree.
 * Amounts are in francs; a payment made in another currency says what was paid
 * in it as well.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const { shipmentBlock } = require("./shipment-block");
const { addressee, nameOf, subjectOf, fileOf } = require("./invoice-document");
const samples = require("./sample-records");

const { L } = s;
const PAYMENT = L("Reçu de paiement", "Payment Receipt");
const ADVANCE = L("Reçu d'avance", "Advance Receipt");
/** Across the page once the money is in the books and the receipt approved; a draft receipt proves nothing yet. */
const PAID = L("PAYÉ", "PAID");

/** What was paid in another currency: "3 000,00 EUR". Null when it was francs. */
const paidIn = (d, cfg) => (d.paid && Number(d.paid.amount) > 0 ? k.money(d.paid.amount, d.paid.currency, cfg) : null);

/** The amount, tinted, in figures and in words, with what it is made of beside it. */
const received = (label, cells, d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  return s.summary(cells.map(([name, amount]) => [name, k.figure(amount, ccy, cfg)]), {
    label: s.inCurrency(label, p.unitOf(ccy, cfg)), value: k.figure(d.amount, ccy, cfg), words: p.inWords(d.amount, d, ccy, cfg),
  });
};

const paymentReceipt = p.paper(PAYMENT, (d, cfg, entity) => {
  const ccy = p.currencyOf(d, cfg);
  const invoices = (d.allocations || []).filter(Boolean);
  const applied = invoices.reduce((n, a) => n + (Number(a.amount) || 0), 0);
  const left = Number(d.amount) - applied;
  // Only when its invoices belong to one file (see the loader).
  const block = shipmentBlock(d, cfg, { paper: "PAYMENT_RECEIPT" });
  return [
    s.facts([
      addressee(L("Reçu de", "Received From"), d, cfg),
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Mode de paiement", "Payment Method"), d.method_words ? p.pick(d.method_words, cfg) : d.method],
      [L("Montant versé", "Amount Paid"), paidIn(d, cfg)],
      ...(block ? fileOf(d, block) : []),
    ], block ? { widths: [5, 2, 2, 3, 3] } : {}),
    block,
    invoices.length ? s.table([
      { key: "label", label: L("Facture", "Invoice") },
      { key: "amount", label: s.inCurrency(L("Montant", "Amount"), p.unitOf(ccy, cfg)), num: true },
    ], invoices.map((a) => ({ label: a.label, amount: k.figure(a.amount, ccy, cfg) })), { label: L("Imputation", "Applied To"), grow: false }) : null,
    // Only a payment larger than the invoices it pays needs the two told apart.
    received(L("Montant reçu", "Amount Received"), invoices.length && left > 0 ? [
      [L("Imputé aux factures", "Applied to Invoices"), applied], [L("Reste à imputer", "Left on Account"), left],
    ] : [], d, cfg),
    p.signatures(d, cfg, entity, { alone: true }),
  ];
}, { stamp: (d) => (d.draft ? null : p.unapproved(d) || PAID) });

/** What the money covers, beside the amount (BIL-03): nothing on one whose company does not count VAT on its deposits. */
const covered = (c) => (c ? [
  [L("Débours", "Disbursements"), c.disbursement],
  [L("Services hors TVA", "Services Before VAT"), c.service_ht],
  [L("TVA", "VAT"), c.vat],
  [L("Au-delà du devis", "Beyond the Quotation"), c.beyond],
].filter(([, amount], i) => i < 3 || amount > 0) : []);
const ORDER = L(
  "L'avance couvre d'abord les débours, sans TVA, puis nos services avec leur TVA.",
  "The advance covers disbursements first, without VAT, then our services with their VAT.",
);

const advanceReceipt = p.paper(ADVANCE, (d, cfg, entity) => {
  const block = shipmentBlock(d, cfg, { paper: "PROFORMA_ADVANCE" });
  return [
    s.facts([
      addressee(L("Reçu de", "Received From"), d, cfg),
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Montant versé", "Amount Paid"), paidIn(d, cfg)],
      subjectOf(d, cfg, block),
      ...fileOf(d, block),
    ], block ? { widths: [5, 2, 2, 0, 3] } : {}),
    block,
    received(L("Avance reçue", "Advance Received"), covered(d.covers), d, cfg),
    d.covers ? s.text(L("Ce que l'avance couvre", "What the Advance Covers"), [{ text: p.pick(ORDER, cfg) }]) : null,
    p.signatures(d, cfg, entity, { them: nameOf(d) }),
  ];
}, { stamp: p.unapproved });

const party = { party: samples.CLIENT, party_address: samples.CLIENT_ADDRESS, currency: "XAF" };
const paymentSample = {
  number: "REC-2026-0021", date: "2026-07-27", method_words: L("Virement bancaire", "Bank Transfer"), amount: 1607900, invoice_ref: "FCT-2026-0001",
  allocations: [{ label: "FCT-2026-0001", amount: 1607900 }], file_ref: "DOS-2026-0001", shipment: samples.shipment(), ...party,
};
const advanceSample = {
  number: "AVC-2026-0007", date: "2026-07-27", amount: 500000, file_ref: "DOS-2026-0001", shipment: samples.shipment(),
  lines: [{ label: "Acompte", qty: 1, unit: 500000, amount: 500000 }], totals: { service_ht: 500000, vat_total: 0, total_ttc: 500000 }, ...party,
};

module.exports = { paymentReceipt, advanceReceipt, paymentSample, advanceSample, PAYMENT, ADVANCE };
