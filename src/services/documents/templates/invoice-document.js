/**
 * THE INVOICE AND THE CREDIT NOTE, on the approved design (priced-document.js).
 *
 * ── WHAT AN INVOICE MUST SAY ───────────────────────────────────────────────
 *
 * The tax code lists it (CGI 2022, art. 150), and each item has its one place:
 *
 *   who bills         name, address, NIU, RCCM: the letterhead
 *   who is billed     name, address, NIU, RCCM: Bill To
 *   when              the date, and the day it is due
 *   for what          the families of charges, and the shipment they belong to (shipment-block.js)
 *   how much          before VAT, the VAT at its rate, the total with it
 *
 * ── WHAT PRINTS AND WHAT IS SIGNED ─────────────────────────────────────────
 *
 * A signature covers the number, the dates, the client's name and numbers, the
 * detailed lines and the totals (canonical.js). The client's address, the
 * shipment, the file, the amount in words and the advance only print: they
 * travel under names of their own, so no signed invoice reads as changed.
 *
 * ── THE CREDIT NOTE ────────────────────────────────────────────────────────
 *
 * Its amounts carry no sign, in its rows as in its total: the title and "Credit
 * Total" say which way the money goes, as the screen and the email that carries
 * it do. Its rows are the families of the invoice it corrects, so the client
 * finds the same words on both papers (25/12/2026).
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const { shipmentBlock } = require("./shipment-block");
const { addressOnPaper } = require("./client-address");
const samples = require("./sample-records");

const { L, has } = s;
const INVOICE = L("Facture", "Invoice");
const CREDIT_NOTE = L("Avoir", "Credit Note");

/** The name as the record holds it; "—" is how a loader says it has none. */
const nameOf = (d) => (d.party && has(d.party.name) && d.party.name !== "—" ? d.party.name : null);

/** Who the paper is for: the name, the address, then the numbers the law asks for. */
function addressee(label, d, cfg) {
  const ids = s.underName((d.party || {}).lines);
  return [label, nameOf(d), { span: 2, sub: [addressOnPaper(d.party_address, cfg.language), ids].filter(has).join("\n") }];
}

/** The day it is dated: its own, else the day it was posted (see the loader). */
const datedOn = (d) => k.dateFmt(d.date || d.posted_on);

/**
 * What the header says of the shipment. With the `block` of its facts under it,
 * the file alone: each is said once. A paper issued before it had one (BIL-14)
 * says what it always did: the service with its route, and the bill of lading or
 * air waybill, under the name the file's own form gives it.
 */
const subjectOf = (d, cfg, block) => [L("Objet", "Subject"), d.subject && !block ? p.pick(d.subject, cfg) : null, { span: 2 }];
const fileOf = (d, block) => [
  [L("Dossier", "File"), d.file_ref, { mono: true }],
  [d.transport_ref_label || L("Titre de transport", "Transport Document"), block ? null : d.transport_ref, { mono: true }],
];

/**
 * What comes off the invoice. The VAT in it, declared when the money arrived, is
 * said apart (BIL-03). An invoice posted before it kept its deposits says
 * "Advance Received", as it always did. One that also takes off money the client
 * had paid on an invoice credited since says payments: not all of it was a
 * deposit (INV-54).
 */
const hasReceipt = (off) => off.deposits.some((r) => r.kind === "RECEIPT");
const offsOf = (off) => {
  if (off.vat > 0) {
    const deposits = off.deposits && hasReceipt(off) ? L("Paiements reçus hors TVA", "Payments Received Before VAT") : L("Acomptes reçus hors TVA", "Deposits Received Before VAT");
    const before = off.deposits ? deposits : L("Avance reçue hors TVA", "Advance Received Before VAT");
    return [[before, off.advance - off.vat], [L("TVA déjà déclarée", "VAT Already Declared"), off.vat]];
  }
  const deposits = off.deposits && hasReceipt(off) ? L("Paiements reçus", "Payments Received") : L("Acomptes reçus", "Deposits Received");
  return [[off.deposits ? deposits : L("Avance reçue", "Advance Received"), off.advance]];
};

/** Each deposit (or receipt) taken off, with the number it was given and what this invoice took of it (BIL-02). */
function depositList(d, off, money, cfg) {
  if (!off || !off.deposits) return null;
  const inUnit = (label) => s.inCurrency(label, p.unitOf(money.ccy, cfg));
  const figure = (v) => k.figure(v, money.ccy, cfg);
  const paid = hasReceipt(off);
  return s.table([
    { key: "number", label: paid ? L("Numéro du paiement", "Payment Number") : L("Numéro d'acompte", "Deposit Number") },
    { key: "received", label: L("Reçu le", "Received On"), code: true, ink: true },
    off.vat > 0 ? { key: "before", label: inUnit(L("Hors TVA", "Before VAT")), num: true } : null,
    off.vat > 0 ? { key: "vat", label: inUnit(L("TVA déjà déclarée", "VAT Already Declared")), num: true } : null,
    { key: "amount", label: inUnit(L("Montant", "Amount")), num: true },
  ], off.deposits.map((r) => ({
    number: r.number || "", received: k.dateFmt(r.received_on), before: figure(r.amount - r.vat), vat: figure(r.vat), amount: figure(r.amount),
  })), { label: paid ? L("Paiements déduits", "Payments Taken Off") : L("Acomptes déduits", "Deposits Taken Off"), grow: false });
}

const invoice = p.paper(INVOICE, (d, cfg, entity) => {
  const money = p.priced(d, cfg, { grouped: true });
  const off = p.advanceOf(d, money.ccy, cfg);
  const block = shipmentBlock(d, cfg, { paper: "FINAL_INVOICE" });
  return [
    s.facts([
      addressee(L("Facturé à", "Bill To"), d, cfg),
      [L("Date", "Date"), datedOn(d)],
      [L("Échéance", "Due"), k.dateFmt(d.due)],
      subjectOf(d, cfg, block),
      ...fileOf(d, block),
    ], block ? { widths: [5, 2, 2, 0, 3] } : {}),
    block,
    p.priceTable(money, cfg, { complete: true }),
    // What is written out is what was billed, never what an advance leaves to pay.
    p.totalBlock(money.made, money, cfg, { words: p.inWords(d.amount_in_words, d, money.ccy, cfg, "Arrêtée la présente facture à la somme de") }),
    // The advance deducted when it was posted (INV-08). Money received since is
    // not here: the paper stays what was issued, the client's statement follows it.
    depositList(d, off, money, cfg),
    off ? p.leftBlock(offsOf(off), off.left, money, cfg, { label: L("Reste à payer", "Left to Pay"), under: money.made.length }) : null,
    p.bankDetails(d, cfg, entity),
    p.wordsBlock(d, cfg),
    p.signatures(d, cfg, entity, { them: nameOf(d) }),
  ];
});

const creditNote = p.paper(CREDIT_NOTE, (d, cfg, entity) => {
  const money = p.priced(d, cfg, { grouped: true });
  const block = shipmentBlock(d, cfg, { paper: "CREDIT_NOTE" });
  return [
    s.facts([
      addressee(L("Client", "Client"), d, cfg),
      [L("Date", "Date"), datedOn(d)],
      [L("Facture d'origine", "Original Invoice"), d.original_ref, { mono: true }],
      [L("Motif", "Reason"), d.reason, { span: 2 }],
      ...fileOf(d, block),
    ]),
    block,
    p.priceTable(money, cfg, { complete: true }),
    p.totalBlock(money.made, money, cfg, {
      label: L("Total avoir TTC", "Credit Total"),
      words: p.inWords(d.amount_in_words, d, money.ccy, cfg, "Arrêté le présent avoir à la somme de"),
    }),
    p.wordsBlock(d, cfg),
    p.signatures(d, cfg, entity, { them: nameOf(d) }),
  ];
});

/* ── what the Studio shows a company that has none yet ─────────────────────── */

const FREIGHT = { client_heading_code: "FREIGHT_CARRIER", client_heading_fr: "Fret et Frais du Transporteur", client_heading_en: "Freight & Carrier Charges", client_heading_sort: 30 };
const PORT = { client_heading_code: "PORT_TERMINAL", client_heading_fr: "Frais Portuaires et de Terminal", client_heading_en: "Port & Terminal Charges", client_heading_sort: 40 };
const CUSTOMS = { client_heading_code: "CUSTOMS_FORMALITIES", client_heading_fr: "Formalités Douanières", client_heading_en: "Customs Formalities", client_heading_sort: 10 };
/** Each line carries its client heading (14130), so a preview shows families rather than one "Other Charges" row. */
const LINES = [
  { label: "Transit maritime, conteneur 40'", qty: 2, unit: 450000, tax: 19.25, amount: 900000, ...FREIGHT },
  { label: "Manutention portuaire", qty: 1, unit: 180000, tax: 19.25, amount: 180000, ...PORT },
  { label: "Débours douane (avance)", qty: 1, unit: 320000, tax: 0, amount: 320000, is_disbursement: true, ...CUSTOMS },
];
const TOTALS = { service_ht: 1080000, disbursement_total: 320000, vat_total: 207900, total_ttc: 1607900 };
const SHIPMENT = { file_ref: "DOS-2026-0001", shipment: samples.shipment() };

const invoiceSample = {
  number: "FCT-2026-0001", date: "2026-07-27", due: "2026-08-26", party: samples.CLIENT, party_address: samples.CLIENT_ADDRESS, ...SHIPMENT,
  lines: LINES, totals: TOTALS, advance_received: 500000,
  deposits: [{ number: "ACP-2026-0007", received_on: "2026-07-06", amount: 300000, vat: 0 }, { number: "ACP-2026-0011", received_on: "2026-07-20", amount: 200000, vat: 0 }],
  amount_in_words: 1607900, currency: "XAF",
};
const creditNoteSample = {
  number: "AVR-2026-0003", date: "2026-07-27", original_ref: "FCT-2026-0001", reason: "Remise commerciale",
  party: samples.CLIENT, party_address: samples.CLIENT_ADDRESS, ...SHIPMENT,
  lines: [LINES[0]], totals: { service_ht: 900000, disbursement_total: 0, vat_total: 173250, total_ttc: 1073250 }, amount_in_words: 1073250, currency: "XAF",
};

module.exports = { invoice, creditNote, invoiceSample, creditNoteSample, LINES, TOTALS, INVOICE, CREDIT_NOTE, addressee, nameOf, subjectOf, fileOf };
