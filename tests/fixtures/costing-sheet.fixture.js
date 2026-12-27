/**
 * A costing as `template.service.loadRecord('COSTING')` projects it, modelled
 * on SBX-CST-2026-0001, the sheet that printed six seals, two languages and a
 * page and a half. Every name in it is invented. Shared by the costing document
 * tests and scripts/dev/measure-costing.js, so the measured page and the tested
 * page are the same page.
 */
"use strict";

const ENTITY = {
  legal_name: "EXEMPLE LOGISTIQUE SARL",
  address_lines: ["Zone industrielle, rue de l'Exemple", "BP 4521, Douala, Littoral, Cameroon"],
  identifiers: [
    { kind: "NIU", number: "M0209SBX0001" },
    { kind: "RCCM", number: "RC/DLA/2019/B/1234" },
  ],
  niu: "M0209SBX0001",
  rccm: "RC/DLA/2019/B/1234",
  email: "contact@logistique.example",
  phone: "+237 200 000 010",
  default_currency_decimals: 0,
};

// [code, en, fr, container, qty, unit, disbursement, supplier VAT]
const REAL = [
  ["#D132", "Customs Clearance", "Dédouanement", null, 1, 150000, true, 5],
  ["#D031", "Customs Duties & Taxes", "Droits et taxes de douane", null, 1, 12000000, true, null],
  ["#D028", "Documentation Fee", "Frais de documentation", null, 1, 75000, true, null],
  ["#R004", "File Opening", "Ouverture de dossier", null, 1, 25000, false, null],
  ["#D073", "Inland Freight", "Transport terrestre", null, 2, 250000, true, null],
  ["#D081", "Ocean Freight", "Fret maritime", "FT45HC", 1, 1800000, true, null],
  ["#D081", "Ocean Freight", "Fret maritime", "FT40HC", 1, 1800000, true, null],
  ["#D096", "Port Charges", "Frais portuaires", "FT45HC", 1, 150000, true, null],
  ["#D096", "Port Charges", "Frais portuaires", "FT40HC", 1, 142000, true, null],
  ["#D114", "Terminal Handling Charges (THC)", "Frais de manutention terminal (THC)", "FT45HC", 1, 150000, true, null],
  ["#D114", "Terminal Handling Charges (THC)", "Frais de manutention terminal (THC)", "FT40HC", 1, 132000, true, null],
];
// The worst descriptions the Dictionary actually carries, for LONG.
const LONG = [
  ["#D114", "Terminal Handling Charges (THC) at destination terminal", "Frais de manutention au terminal de destination (THC)", "FT45HC", 1, 150000, true, 28875],
  ["#D205", "Container demurrage beyond free time, per day", "Surestaries conteneur au-delà de la franchise, par jour", "FT40HC", 12, 35000, true, 80850],
];

function line(row, i) {
  const [code, en, fr, box, qty, unit, pt, vat] = row;
  return {
    label: en,
    label_i18n: { en, fr },
    item_code: code,
    container_type: box,
    container: box ? { en: `${box.slice(2, 4)}' HC`, fr: `${box.slice(2, 4)}' HC` } : null,
    qty,
    unit: unit + (i >= REAL.length ? 1000 * i : 0),
    tax: pt ? null : 19.25,
    is_disbursement: pt,
    upstream_vat: pt ? vat : null,
    amount: qty * unit,
  };
}

/** What a costing carries now: whoever submitted it, then its approval. */
function seals(qrSvg, language) {
  const fr = language === "fr";
  const s = (code, reason, who, at, verify) => ({
    reasonCode: code, reason,
    signerName: who, signerRole: fr ? "Directeur des opérations" : "Operations Manager",
    signedAt: at, method: fr ? "Vérifié par passkey" : "Verified by passkey",
    code: verify, qrSvg, docRef: "SBX-CST-2026-0001",
  });
  return [
    s("ACKNOWLEDGED", fr ? "Accusé de réception" : "Acknowledged", PREPARER, fr ? "03 sept. 2026, 14:54 UTC+1" : "03 Sep 2026, 14:54 UTC+1", "TFQB5KV05XY2"),
    s("APPROVED_DISPATCH", fr ? "Approuvé pour expédition" : "Approved for dispatch", "Jean-Baptiste Sandjong", fr ? "04 sept. 2026, 16:47 UTC+1" : "04 Sep 2026, 16:47 UTC+1", "SA9RWVC7VC5T"),
  ];
}

const PREPARER = "Clarisse Ebongue Mandengue";
const APPROVERS = ["Paul Ndjock Essomba", "Marthe Eyenga Fouda", "Jean-Baptiste Sandjong"];

/** The boxes of a chain with `n` steps, as costing.rules `approvalBoxes` and
 *  the projection make them: decided when the sheet is sealed, else blank. */
function approvals(n, decided) {
  return Array.from({ length: n }, (_, i) => ({
    kind: "APPROVE",
    by_line_manager: false,
    role: `Approver Role ${i + 1}`,
    name: decided ? APPROVERS[(APPROVERS.length - n + i + APPROVERS.length * n) % APPROVERS.length] : null,
    title: decided ? `Approver Title ${i + 1}` : null,
    at: decided ? { fr: `0${i + 3} sept. 2026, 16:47 UTC+1`, en: `0${i + 3} Sept 2026, 16:47 UTC+1` } : null,
  }));
}

/** A costing with `n` lines and a chain of `steps`. `long` = the worst case for every variable block. */
function costing(n, { long = false, seals: withSeals = true, steps = 1, qrSvg = "", language = "en" } = {}) {
  const rows = long ? LONG.concat(REAL) : REAL;
  const lines = Array.from({ length: n }, (_, i) => line(rows[i % rows.length], i));
  const ht = lines.reduce((a, l) => a + l.amount, 0);
  const deb = lines.filter((l) => l.is_disbursement).reduce((a, l) => a + l.amount, 0);
  const up = lines.reduce((a, l) => a + (l.upstream_vat || 0), 0);
  const vat = Math.round((ht - deb) * 0.1925) + up;
  return {
    number: "SBX-CST-2026-0001",
    date: "2026-09-03",
    status: withSeals ? "APPROVED_LOCKED" : "SUBMITTED_FOR_APPROVAL",
    status_words: withSeals ? { fr: "Approuvé", en: "Approved" } : { fr: "À approuver", en: "To approve" },
    prepared_by: PREPARER,
    approvals: approvals(steps, withSeals),
    dossier_ref: "SL3213P44RG55ZSM",
    service: { fr: "Fret maritime import", en: "Sea freight import" },
    carrier: "Exemple Line",
    incoterm: "DDP",
    bl_mawb: "233254252",
    pol: "Lagos",
    pod: "Douala",
    eta: "2026-09-21",
    party: { name: "Exemple Trading SARL", lines: ["NIU M0100CL0004"] },
    client_block: {
      code: "CL-0004",
      niu: "M0100CL0004",
      rccm: long ? "RC/DLA/2020/B/0041" : null,
      address: "12 rue de l'Exemple, Douala",
      country: { fr: "Cameroun", en: "Cameroon" },
      po_box: "1323",
      phone: "+237 200 000 011",
      email: long ? "logistics.procurement@trading.example" : "logistics@trading.example",
      attn: "Awa Mbarga · Logistics Manager",
    },
    client: "Exemple Trading SARL",
    shipment: {
      facets: {
        TRANSPORT_REF: { label: "Transport Reference", value: "233254252" },
        CARRIER: { label: "Carrier", value: "Exemple Line" },
        CONVEYANCE: { label: "Conveyance", value: "Exemple Star / 342R" },
        ORIGIN: { label: "Origin", value: "Lagos" },
        DESTINATION: { label: "Destination", value: "Douala" },
        ARRIVAL_DATE: { label: "Arrival", value: "2026-09-21" },
        CARGO_DESC: { label: "Commodity", value: long ? "Used passenger vehicles, right-hand drive, in 40' and 45' HC" : "Cars" },
        CARGO_WEIGHT: { label: "Weight", value: "120,000 kg" },
        CARGO_VOLUME: { label: "Volume", value: "1,250 m³" },
        CARGO_PACKAGES: { label: "Packages", value: "4" },
        CARGO_MARKS: { label: "Marks & Numbers", value: "03*45'HC, 02*40'HC" },
        INCOTERM: { label: "Incoterm", value: "DDP (Delivered Duty Paid)" },
        CUSTOMS_REGIME: { label: "Customs Regime", value: "IM7 (Customs Warehouse)" },
        CUSTOMS_REF: { label: "Declaration", value: "214552214552145" },
      },
      facets_fr: {
        TRANSPORT_REF: { label: "Référence de transport", value: "233254252" },
        CARRIER: { label: "Transporteur", value: "Exemple Line" },
        CONVEYANCE: { label: "Moyen de transport", value: "Exemple Star / 342R" },
        ORIGIN: { label: "Origine", value: "Lagos" },
        DESTINATION: { label: "Destination", value: "Douala" },
        ARRIVAL_DATE: { label: "Arrivée", value: "2026-09-21" },
        CARGO_DESC: { label: "Marchandise", value: long ? "Véhicules d'occasion, conduite à droite, en 40' et 45' HC" : "Voitures" },
        CARGO_WEIGHT: { label: "Poids", value: "120\u00a0000 kg" },
        CARGO_VOLUME: { label: "Volume", value: "1\u00a0250 m³" },
        CARGO_PACKAGES: { label: "Colis", value: "4" },
        CARGO_MARKS: { label: "Marques & numéros", value: "03*45'HC, 02*40'HC" },
        INCOTERM: { label: "Incoterm", value: "DDP (Rendu droits acquittés)" },
        CUSTOMS_REGIME: { label: "Régime douanier", value: "IM7 (Entrepôt douanier)" },
        CUSTOMS_REF: { label: "Déclaration", value: "214552214552145" },
      },
      facet_order: [
        "TRANSPORT_REF", "CARRIER", "CONVEYANCE", "ORIGIN", "DESTINATION", "ARRIVAL_DATE",
        "CARGO_DESC", "CARGO_WEIGHT", "CARGO_VOLUME", "CARGO_PACKAGES", "CARGO_MARKS",
        "INCOTERM", "CUSTOMS_REGIME", "CUSTOMS_REF",
      ],
    },
    remarks: long
      ? "Carrier rate confirmed on 25/09 and valid for 14 days. Storage beyond the free period is billed at the terminal's published tariff, and any inspection ordered by customs is re-billed at cost."
      : null,
    amendment: null,
    exchange_rate: 1,
    lines,
    totals: { total_ht: ht, vat_total: vat, total_ttc: ht + vat, disbursement_total: deb, upstream_vat_total: up },
    amount_in_words: ht + vat,
    currency: "XAF",
    currency_decimals: 0,
    seals: withSeals ? seals(qrSvg, language) : [],
  };
}

module.exports = { ENTITY, costing };
