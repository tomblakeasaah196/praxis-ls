/**
 * THE PRO FORMA: an accepted quotation, as a paper to pay on (BIL-01, D9).
 *
 *   the letterhead, "Pro Forma Invoice" and the quotation's own number
 *   facts            who pays, the date, the day they accepted, the operations file
 *   the shipment     the quotation's own block
 *   the prices       the quotation's own table and total (quotation-document.js),
 *                    so the two papers cannot say two prices
 *   the deposit      what is asked now and what it leaves for the final invoice
 *   bank details     the account to pay into (priced-document.bankDetails)
 *
 * It books nothing and nobody signs it but us, by hand. What the client agreed
 * to is the quotation, signed or proved there.
 *
 * ── WHAT THE DEPOSIT PAYS ──────────────────────────────────────────────────
 *
 * Disbursements first, then our services (D10). The order decides the VAT that
 * is declared when the money arrives (finance/proforma/deposit-vat.js), so the
 * paper says it, on a quotation that has both.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const quotation = require("./quotation-document");
const { shipmentBlock } = require("./shipment-block");
const { addressee } = require("./invoice-document");
const { CLIENT, CLIENT_ADDRESS } = require("./sample-records");

const { L } = s;
const PRO_FORMA = L("Facture pro forma", "Pro Forma Invoice");

const FIRST = L("Votre paiement couvre d'abord les débours, puis nos prestations.", "Your payment covers the disbursements first, then our services.");

/** What the figure asked for is, in words, by how it was chosen. */
const SAID = {
  PERCENT: (d) => L(`${d.percent.toLocaleString("fr-FR")} % du total.`, `${d.percent}% of the total.`),
  DISBURSEMENTS: () => L("Tous les débours. Nos prestations se paient sur la facture finale.", "All the disbursements. Our services are paid on the final invoice."),
  TOTAL: () => L("La totalité du prix.", "The full total."),
};

/** The deposit: a figure to pay now, or the words that none is agreed yet. */
function depositBlock(d, price, cfg) {
  const asked = d.deposit || {};
  const order = asked.disbursements > 0 && asked.services > 0 && asked.basis !== "DISBURSEMENTS" ? p.pick(FIRST, cfg) : null;
  if (asked.amount === null || asked.amount === undefined) {
    return s.facts([[L("Acompte", "Deposit"), p.pick(L("À convenir", "To be discussed"), cfg), { sub: order, span: 4 }]]);
  }
  const unit = p.unitOf(price.ccy, cfg);
  const said = SAID[asked.basis] ? p.pick(SAID[asked.basis](asked), cfg) : null;
  return s.summary(asked.left > 0 ? [[s.inCurrency(L("Reste pour la facture finale", "Left for the Final Invoice"), unit), k.figure(asked.left, price.ccy, cfg)]] : [], {
    label: s.inCurrency(L("À payer maintenant", "To Pay Now"), unit),
    value: k.figure(asked.amount, price.ccy, cfg),
    words: [said, order].filter(Boolean).join(" ") || null,
  });
}

const build = p.paper(PRO_FORMA, (d, cfg, entity) => {
  const price = quotation.pricing(d, cfg);
  // The shipment is the quotation's, and so is what its block leaves out.
  const block = shipmentBlock(d, cfg, { paper: "QUOTATION" });
  return [
    s.facts([
      addressee(L("Facturé à", "Bill To"), d, cfg),
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Devis accepté le", "Quotation Accepted On"), k.dateFmt(d.accepted_on)],
      [L("Objet", "Subject"), block ? d.title : d.subject || d.title, { span: 2 }],
      [L("Dossier", "File"), d.file_ref, { mono: true }],
      [L("Facture finale payable", "Final Invoice Payable"), quotation.paymentText(d.payment_terms_days, cfg)],
    ]),
    block,
    quotation.priceTable(price, cfg),
    quotation.totalBlock(price, d, cfg),
    depositBlock(d, price, cfg),
    p.bankDetails(d, cfg, entity),
    p.wordsBlock(d, cfg),
    p.signatures(d, cfg, entity, { alone: true }),
  ];
});

const { family_billing, lines, totals, shipment, title, payment_terms_days, notes } = quotation.sampleData;
const sampleData = {
  number: "DEV-2026-0042", date: "2026-07-29", accepted_on: "2026-07-28", currency: "XAF", file_ref: "DOS-2026-0001",
  party: CLIENT, party_address: CLIENT_ADDRESS, family_billing, lines, totals, shipment, title, payment_terms_days, notes,
  deposit: { basis: "PERCENT", percent: 50, amount: 696625, left: 696625, disbursements: 320000, services: 1073250 },
};

module.exports = { build, sampleData, PRO_FORMA };
