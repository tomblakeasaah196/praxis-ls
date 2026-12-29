/**
 * WHAT ARRIVED AND WHAT IS THERE, on the approved design (priced-document.js):
 *
 *   GOODS_RECEIVED     what a supplier delivered against a purchase order (MOD-61, 10720)
 *   GRN                what came into the warehouse for an operations file
 *   CYCLE_COUNT_SHEET  what somebody counted, beside what the stock says
 *
 * No amount on any of them: they are read on a dock or in a warehouse.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;
const said = (v) => (has(v) && v !== "—" ? v : null);
/** A quantity as somebody counted it. */
const count = (v, cfg) => (has(v) && Number.isFinite(Number(v)) ? s.typedFigure(v, 4, cfg) : v);

const received = (d, cfg) => s.table([
  { key: "item", label: L("Article", "Item"), weight: 3 },
  { key: "ordered", label: L("Attendu", "Expected"), num: true },
  { key: "received", label: L("Reçu", "Received"), num: true },
  { key: "condition", label: L("État", "Condition"), weight: 2 },
], (d.lines || []).map((l) => ({ item: l.item, ordered: count(l.ordered, cfg), received: count(l.received, cfg), condition: l.condition })));

const goodsReceived = p.paper(L("Bon de réception", "Goods Received Note"), (d, cfg) => [
  s.facts([
    [L("Fournisseur", "Supplier"), said(d.supplier), { span: 2, sub: s.underName(d.supplier_lines) }],
    [L("Date", "Date"), k.dateFmt(d.date)],
    [L("Bon de commande", "Purchase Order"), d.po_ref, { mono: true }],
    [L("Facture fournisseur", "Supplier Invoice"), d.supplier_invoice_ref, { mono: true, span: 2 }],
  ]),
  received(d, cfg),
  s.text(L("Note", "Note"), [{ typed: d.note }]),
  p.signers([[L("Reçu par", "Received By"), d.received_by_name, d.received_by_title], p.outside([L("Livré par", "Delivered By")]), p.approver(d)], cfg, { seals: d.seals, signable: true }),
], { stamp: p.unapproved });

const QA = { HOLD: L("À contrôler", "To Be Checked"), PASSED: L("Conforme", "Passed"), REJECTED: L("Refusé", "Rejected") };
const warehouseReceipt = p.paper(L("Bon de réception entrepôt", "Warehouse Goods Receipt"), (d, cfg) => [
  s.facts([
    [L("Client", "Client"), said(d.client), { span: 2 }],
    [L("Date", "Date"), k.dateFmt(d.date)],
    [L("Contrôle qualité", "Quality Check"), QA[d.qa_status] ? p.pick(QA[d.qa_status], cfg) : d.qa_status],
    [L("Fournisseur", "Supplier"), said(d.supplier), { span: 2 }],
    [L("Dossier", "File"), d.file_ref, { mono: true }],
    [L("Bon de commande", "Purchase Order"), d.po_ref, { mono: true }],
    [L("Emplacement", "Location"), d.location, { span: 2 }],
  ]),
  received(d, cfg),
  s.text(L("Note", "Note"), [{ typed: d.note }]),
  p.signers([[L("Reçu par", "Received By")], [L("Contrôlé par", "Checked By")], p.approver(d)], cfg, { seals: d.seals, signable: true }),
], { stamp: p.unapproved });

const countSheet = p.paper(L("Feuille de comptage", "Count Sheet"), (d, cfg) => {
  const signed = (v) => (Number(v) > 0 ? `+${count(v, cfg)}` : count(v, cfg));
  const gap = (l) => (has(l.variance) ? l.variance : Number(l.counted || 0) - Number(l.expected || 0));
  return [
    s.facts([
      [L("Emplacement", "Location"), said(d.location), { span: 2 }],
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Compté par", "Counted By"), d.counted_by],
    ]),
    s.table([
      { key: "item", label: L("Article", "Item") },
      { key: "expected", label: L("Théorique", "Expected"), num: true },
      { key: "counted", label: L("Compté", "Counted"), num: true },
      { key: "variance", label: L("Écart", "Difference"), num: true },
    ], (d.lines || []).map((l) => ({ item: l.item, expected: count(l.expected, cfg), counted: count(l.counted, cfg), variance: signed(gap(l)) }))),
    p.signers([[L("Compté par", "Counted By"), d.counted_by], [L("Vérifié par", "Checked By")], p.approver(d)], cfg, { seals: d.seals, signable: true }),
  ];
}, { stamp: p.unapproved });

/* ── what the Studio shows a company that has none yet ─────────────────────── */

const LINES = [{ item: "Ciment, sacs de 50 kg", ordered: 500, received: 500, condition: "Bon" }, { item: "Palettes en bois", ordered: 24, received: 22, condition: "2 endommagées" }];
const goodsReceivedSample = {
  number: "BR-2026-0044", date: "2026-07-27", po_ref: "BC-2026-0031", supplier_invoice_ref: "INV-9921", supplier: samples.SUPPLIER.name, supplier_lines: samples.SUPPLIER.lines,
  lines: LINES, note: "Deux palettes à remplacer à la prochaine livraison.", received_by_name: samples.PERSON, received_by_title: "Magasinier", currency: "XAF",
};
const warehouseSample = {
  number: "RE-2026-0012", date: "2026-07-27", po_ref: "BC-2026-0031", file_ref: "OPS-2026-0001", client: samples.CLIENT.name, supplier: samples.SUPPLIER.name,
  qa_status: "PASSED", location: "Zone A", lines: LINES, currency: "XAF",
};
const countSample = {
  number: "INV-2026-0009", date: "2026-07-27", location: "Zone A", counted_by: samples.PERSON,
  lines: [{ item: "Ciment, sacs de 50 kg", expected: 500, counted: 498 }, { item: "Palettes en bois", expected: 40, counted: 40 }], currency: "XAF",
};

module.exports = { goodsReceived, warehouseReceipt, countSheet, goodsReceivedSample, warehouseSample, countSample };
