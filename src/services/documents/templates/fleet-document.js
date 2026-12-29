/**
 * THE VEHICLES, on the approved design (priced-document.js):
 *
 *   TRIP_SHEET  a vehicle out on the road: who drives it, for which file, the kilometres
 *   WORK_ORDER  its repair or its service: the parts, the work and what they cost
 */
"use strict";

const { rounding } = require("@praxis/shared");
const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;
const said = (v) => (has(v) && v !== "—" ? v : null);
const km = (v, cfg) => (has(v) ? `${s.typedFigure(v, 1, cfg)} km` : null);

const tripSheet = p.paper(L("Feuille de route", "Trip Sheet"), (d, cfg) => [
  s.facts([
    [L("Véhicule", "Vehicle"), said(d.vehicle), { mono: true }],
    [L("Chauffeur", "Driver"), said(d.driver)],
    [L("Départ", "Out"), k.dateFmt(d.date)],
    [L("Retour", "Back"), k.dateFmt(d.returned_on)],
    [L("Client", "Client"), said(d.client), { span: 2 }],
    [L("Dossier", "File"), d.file_ref, { mono: true, span: 2 }],
    [L("De", "From"), d.origin, { span: 2 }],
    [L("À", "To"), d.destination, { span: 2 }],
  ]),
  s.summary([
    [L("Compteur au départ", "Odometer Out"), km(d.odometer_out, cfg)],
    [L("Compteur au retour", "Odometer In"), km(d.odometer_in, cfg)],
  ], { label: L("Distance", "Distance"), value: km(d.distance, cfg) || p.pick(L("À relever au retour", "To be read on return"), cfg) }),
  // Written by hand on the road: the driver has no screen there.
  s.text(L("Observations", "Remarks"), [{ typed: d.note }], { reserve: 30 }),
  p.signers([[L("Chauffeur", "Driver"), said(d.driver)], [L("Autorisé par", "Authorised By")], p.approver(d)], cfg, { seals: d.seals, signable: true }),
], { stamp: p.unapproved });

const STATUS = { OPEN: L("Ouvert", "Open"), IN_PROGRESS: L("En cours", "In Progress"), DONE: L("Terminé", "Done"), CANCELLED: L("Annulé", "Cancelled") };
const KIND = { PREVENTIVE: L("Entretien", "Service"), CORRECTIVE: L("Réparation", "Repair") };

const workOrder = p.paper(L("Ordre de réparation", "Work Order"), (d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const word = (table, code) => (table[code] ? p.pick(table[code], cfg) : code);
  return [
    s.facts([
      [L("Véhicule", "Vehicle"), said(d.vehicle), { mono: true }],
      [L("Nature", "Kind"), word(KIND, d.kind)],
      [L("Statut", "Status"), word(STATUS, d.status)],
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Travaux", "Work"), d.description, { span: 3 }],
      [L("Terminé le", "Done On"), k.dateFmt(d.closed_on)],
    ]),
    s.table([
      { key: "label", label: L("Pièce ou main-d'œuvre", "Part or Labour") },
      { key: "qty", label: L("Qté", "Qty"), num: true },
      { key: "unit", label: inUnit(L("Prix unitaire", "Unit Price")), num: true },
      { key: "total", label: inUnit(L("Montant", "Amount")), num: true },
    ], (d.parts || []).map((l) => ({
      label: l.label, qty: s.typedFigure(l.qty, 4, cfg), unit: s.unitFigure(l.unit_cost, cfg, ccy),
      total: k.figure(rounding.sumOf([Number(l.qty) * Number(l.unit_cost)], k.decimalsOf(ccy, cfg)), ccy, cfg),
    }))),
    s.summary([], { label: inUnit(L("Coût total", "Total Cost")), value: k.figure(d.cost, ccy, cfg) }),
    p.signers([[L("Effectué par", "Done By")], [L("Contrôlé par", "Checked By")], p.approver(d)], cfg, { seals: d.seals, signable: true }),
  ];
}, { stamp: p.unapproved });

/* ── what the Studio shows a company that has none yet ─────────────────────── */

const tripSample = {
  number: "FR-2026-0033", date: "2026-07-27", returned_on: "2026-07-28", vehicle: "LT-0000-AA", driver: samples.PERSON, client: samples.CLIENT.name, file_ref: "OPS-2026-0001",
  origin: "Port de Douala", destination: "Yaoundé", odometer_out: 128450, odometer_in: 128712, distance: 262, currency: "XAF",
};
const workSample = {
  number: "OT-2026-0021", date: "2026-07-27", closed_on: "2026-07-28", kind: "PREVENTIVE", status: "DONE", vehicle: "LT-0000-AA", description: "Révision des 20 000 km",
  parts: [{ label: "Plaquettes de frein", qty: 1, unit_cost: 45000 }, { label: "Main-d'œuvre, 2 h", qty: 2, unit_cost: 15000 }], cost: 75000, currency: "XAF",
};

module.exports = { tripSheet, workOrder, tripSample, workSample };
