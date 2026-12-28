/**
 * THE DEPOSIT INVOICE: what a client is asked to pay before the work, for one
 * operations file (BIL-01, D9), on the approved design (sheet.js).
 *
 *   facts            who pays, the date, the file, the quotation it is asked on
 *   the shipment     as it stood the day it was issued
 *   the amount       what is asked, and what it pays for: disbursements first,
 *                    then our services (D10)
 *   the money        each payment recorded on it, once there is one, and what is
 *                    left to pay
 *   bank details     while something is still to pay
 *
 * ── THE VAT ────────────────────────────────────────────────────────────────
 *
 * A deposit that pays disbursements alone has none. On the part that pays for
 * services, it is declared the day the money arrives, for a company that counts
 * it on its deposits, and with the final invoice for any other. So an unpaid
 * paper names no VAT amount, which would read as owed already: it says when it
 * is declared. Paid, it prints the VAT that was declared.
 *
 * Nobody signs it but us, by hand: what the client agreed to is the quotation.
 */
"use strict";

const { rounding } = require("@praxis/shared");
const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const { shipmentBlock } = require("./shipment-block");
const { addressee, subjectOf, fileOf } = require("./invoice-document");
const samples = require("./sample-records");

const { L } = s;
const DEPOSIT = L("Facture d'acompte", "Deposit Invoice");
const PAID = L("PAYÉE", "PAID");
const CANCELLED = L("ANNULÉE", "CANCELLED");

const ORDER = L("L'acompte couvre d'abord les débours, sans TVA, puis nos prestations.", "The deposit covers the disbursements first, without VAT, then our services.");
const ONLY_DISBURSEMENTS = L("L'acompte couvre des débours, sans TVA.", "The deposit covers disbursements, without VAT.");
const ON_PAYMENT = L("La TVA sur nos prestations est déclarée à la réception du paiement.", "The VAT on our services is declared when the payment is received.");
const ON_FINAL = L("La TVA sur nos prestations figure sur la facture finale.", "The VAT on our services is on the final invoice.");
const DEDUCTED = L("L'acompte est déduit de la facture finale du dossier.", "The deposit is deducted from the final invoice of the file.");

/** What was received on it, added up as it prints. */
function receivedOn(d, ccy, cfg) {
  const decimals = k.decimalsOf(ccy, cfg);
  const list = (d.payments || []).filter(Boolean);
  const total = (key) => rounding.sumOf(list.map((x) => Number(x[key]) || 0), decimals);
  const amount = rounding.round(d.amount, decimals);
  const received = total("amount");
  return { list, amount, received, vat: total("vat"), left: Math.max(rounding.round(amount - received, decimals), 0) };
}

/** What the amount pays for, beside it. Nothing when the file has no accepted quotation to say it. */
function covered(c) {
  if (!c) return [];
  return [
    [L("Débours", "Disbursements"), c.disbursement],
    [L("Prestations, TVA comprise", "Services, VAT Included"), c.service],
    [L("Au-delà du devis", "Beyond the Quotation"), c.beyond],
  ].filter(([, amount]) => amount > 0);
}

/** The same in words: what is paid first, and when the VAT on the services is declared. */
function inWords(c, cfg) {
  const said = !c ? [] : c.service > 0 ? [c.disbursement > 0 ? ORDER : null, c.counted ? ON_PAYMENT : ON_FINAL] : [c.disbursement > 0 ? ONLY_DISBURSEMENTS : null];
  return [...said, DEDUCTED].filter(Boolean).map((w) => p.pick(w, cfg)).join(" ");
}

/** Each payment recorded on it, with the VAT declared in it when there is some. */
function moneyList(paid, ccy, cfg) {
  if (!paid.list.length) return null;
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const figure = (v) => k.figure(v, ccy, cfg);
  return s.table([
    { key: "number", label: L("Reçu", "Receipt") },
    { key: "on", label: L("Reçu le", "Received On"), code: true, ink: true },
    paid.vat > 0 ? { key: "before", label: inUnit(L("Hors TVA", "Before VAT")), num: true } : null,
    paid.vat > 0 ? { key: "vat", label: inUnit(L("TVA", "VAT")), num: true } : null,
    { key: "amount", label: inUnit(L("Montant", "Amount")), num: true },
  ], paid.list.map((x) => ({
    number: x.number || "", on: k.dateFmt(x.received_on), before: figure(x.amount - (x.vat || 0)), vat: figure(x.vat || 0), amount: figure(x.amount),
  })), { label: L("Paiements reçus", "Payments Received"), grow: false });
}

const build = p.paper(DEPOSIT, (d, cfg, entity) => {
  const ccy = p.currencyOf(d, cfg);
  const paid = receivedOn(d, ccy, cfg);
  const block = shipmentBlock(d, cfg, { paper: "DEPOSIT_INVOICE" });
  const unit = p.unitOf(ccy, cfg);
  return [
    s.facts([
      addressee(L("Facturé à", "Bill To"), d, cfg),
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Devis", "Quotation"), d.quotation_ref, { mono: true }],
      subjectOf(d, cfg, block),
      ...fileOf(d, block),
    ], block ? { widths: [4, 2, 3, 0, 3] } : {}),
    block,
    s.summary(covered(d.covers).map(([label, amount]) => [s.inCurrency(label, unit), k.figure(amount, ccy, cfg)]), {
      label: s.inCurrency(L("Montant de l'acompte", "Deposit Amount"), unit), value: k.figure(paid.amount, ccy, cfg), words: p.inWords(paid.amount, d, ccy, cfg),
    }),
    s.text(L("Ce que l'acompte couvre", "What the Deposit Covers"), [{ text: inWords(d.covers, cfg) }]),
    moneyList(paid, ccy, cfg),
    paid.received > 0 && paid.left > 0 ? s.summary([[s.inCurrency(L("Déjà reçu", "Received So Far"), unit), k.figure(paid.received, ccy, cfg)]], {
      label: s.inCurrency(L("Reste à payer", "Left to Pay"), unit), value: k.figure(paid.left, ccy, cfg),
    }) : null,
    paid.left > 0 && !d.cancelled ? p.bankDetails(d, cfg, entity) : null,
    p.wordsBlock(d, cfg),
    p.signatures(d, cfg, entity, { alone: true }),
  ];
}, { stamp: (d) => (d.cancelled ? CANCELLED : receivedOn(d, "XAF", {}).left > 0 ? null : PAID) });

const sampleData = {
  number: "DI-2026-0007", date: "2026-07-06", currency: "XAF", file_ref: "DOS-2026-0001", quotation_ref: "DEV-2026-0042",
  party: samples.CLIENT, party_address: samples.CLIENT_ADDRESS, shipment: samples.shipment(),
  amount: 500000, amount_in_words: 500000, covers: { disbursement: 320000, service: 180000, beyond: 0, counted: false }, payments: [],
};

module.exports = { build, sampleData, DEPOSIT, receivedOn };
