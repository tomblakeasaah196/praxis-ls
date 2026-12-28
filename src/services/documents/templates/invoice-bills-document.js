/**
 * JUSTIFICATIFS DE LA FACTURE: the page between an invoice and its bills in the
 * package a client is sent (BIL-05, owner, 28/12/2026: "so they can do a
 * tickback"). On the approved design, from the same parts as the invoice.
 *
 * It follows the invoice: the same families, in the same order, under the same
 * names. Under each, what the client pays back, the bills that prove it, for
 * how much, on which pages, and the note we wrote where a bill calls it by
 * another name. A charge without a bill says why, in the same place.
 *
 * The bills behind our own services are named when we chose to join them, and
 * never with an amount: it would be our cost.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;
const TITLE = L("Justificatifs de la facture", "Supporting Bills");

/** "4", "4-6". */
const pagesText = (b) => (b.from ? (b.to > b.from ? `${b.from}-${b.to}` : String(b.from)) : "");

function rowsOf(d, cfg, ccy) {
  const lang = cfg.language === "fr" ? "fr" : "en";
  const fig = (v) => (v === null || v === undefined ? "" : k.figure(v, ccy, cfg));
  const billRow = (b, withAmount) => ({ n: String(b.n), label: b.name, note: b.note, pages: pagesText(b), amount: withAmount ? fig(b.amount) : "", indent: 1 });
  const rows = [];
  let family = null;
  for (const c of d.charges || []) {
    const name = c.family && c.family[lang];
    if (name && name !== family) rows.push({ kind: "group", label: name });
    family = name || family;
    rows.push({ kind: c.repaid ? "soft" : null, label: c.label[lang], billed: c.repaid ? fig(c.billed) : "" });
    for (const b of c.bills) rows.push(billRow(b, c.repaid));
    if (has(c.reason)) rows.push({ label: p.pick(c.bills.length ? L("Précision", "Note") : L("Sans justificatif", "No bill"), cfg), note: c.reason, indent: 1 });
  }
  if ((d.others || []).length) {
    rows.push({ kind: "group", label: p.pick(L("Autres documents", "Other Documents"), cfg) });
    for (const b of d.others) rows.push(billRow(b, false));
  }
  return rows;
}

const build = p.paper(TITLE, (d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const repaid = (d.charges || []).filter((c) => c.repaid);
  const sumOf = (list) => list.reduce((n, v) => n + Number(v || 0), 0);
  return [
    s.facts([
      [L("Client", "Client"), d.party && d.party.name, { span: 2 }],
      [L("Facture", "Invoice"), d.number, { mono: true }],
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Dossier", "File"), d.file_ref, { mono: true, span: 2 }],
    ]),
    s.table([
      { key: "n", label: L("N°", "No."), code: true, ink: true },
      { key: "label", label: L("Charge et justificatif", "Charge and Bill") },
      { key: "pages", label: L("Pages", "Pages"), num: true },
      { key: "amount", label: inUnit(L("Justifié", "On the Bill")), num: true },
      { key: "billed", label: inUnit(L("Facturé", "Invoiced")), num: true },
    ], rowsOf(d, cfg, ccy), { empty: L("Aucun justificatif", "No bill") }),
    repaid.length ? s.summary([[L("Justificatifs", "Bills"), k.figure(d.count || 0, "XAF", cfg)], [inUnit(L("Total des justificatifs", "Total of the Bills")), k.figure(sumOf(repaid.flatMap((c) => c.bills.map((b) => b.amount))), ccy, cfg)]], {
      label: inUnit(L("Débours refacturés", "Charges Paid for You")), value: k.figure(sumOf(repaid.map((c) => c.billed)), ccy, cfg),
    }) : null,
    s.text(null, [{ text: p.pick(L(
      "Chaque débours de la facture est justifié par les documents qui suivent. Les numéros de page sont ceux de ce fichier.",
      "Each charge we paid for you is proved by the documents that follow. The page numbers are those of this file.",
    ), cfg) }]),
  ];
});

const PORT = { en: "Port & Terminal Charges", fr: "Frais Portuaires et de Terminal" };
const CUSTOMS = { en: "Customs Formalities", fr: "Formalités Douanières" };
const sampleData = {
  number: "FCT-2026-0001", date: "2026-07-27", party: samples.CLIENT, file_ref: "DOS-2026-0001", currency: "XAF", count: 3,
  charges: [
    { family: CUSTOMS, label: { en: "Customs duties", fr: "Droits de douane" }, repaid: true, billed: 2480000, reason: null,
      bills: [{ n: 1, name: "DOUANE-2026-118", from: 3, to: 3, amount: 2480000, note: null }] },
    { family: PORT, label: { en: "Terminal handling", fr: "Manutention au terminal" }, repaid: true, billed: 162000, reason: null,
      bills: [
        { n: 2, name: "TERM-4471", from: 4, to: 5, amount: 90000, note: "Le terminal l'appelle « THC import »." },
        { n: 3, name: "TERM-4502", from: 6, to: 6, amount: 72000, note: null },
      ] },
    { family: PORT, label: { en: "Gate pass", fr: "Bon de sortie" }, repaid: true, billed: 5000, bills: [], reason: "Le guichet du port ne délivre pas de reçu pour ce montant." },
  ],
  others: [],
};

module.exports = { build, sampleData, TITLE };
