/**
 * The order a costing is read in (COST-6, owner's meeting of 26/12/2026).
 *
 * Suggest Charges offered a service's charges by name, so Customs Clearance
 * came before Ocean Freight and somebody moved every line by hand. A costing
 * follows the goods instead: the file is opened, the goods are collected, they
 * travel, they land, customs inspects them, taxes them and lets them go, they
 * are delivered. An export runs the same way from the other side: to the port
 * and through customs first, the freight after.
 *
 * Read from the charge's own kind (`subcategory`) and names, never its code,
 * which differs from one company's dictionary to the next, and never from a
 * position somebody has to keep: a charge a company adds tomorrow finds its
 * place. A charge nothing is known of comes after the delivery.
 *
 * Pure: no SQL, no client.
 */
"use strict";

const { kindOf, isFinalDestination } = require("../../sales/quote_request/quote_request.scope");

/** The stages, in the order of each direction. */
const IMPORT = [
  "OPENING", "PICKUP", "LOADING", "ORIGIN",
  "FREIGHT", "FREIGHT_EXTRAS",
  "PORT", "TERMINAL", "STORAGE",
  "INSPECTION", "DUTIES", "CLEARANCE", "FORMALITIES",
  "TRANSIT", "INLAND", "ROAD", "BORDER", "OFFLOADING",
  "FINAL_CLEARANCE", "FINAL_CHARGES", "DELIVERY",
  "OTHER", "DOCUMENTS", "SERVICE", "STAFF", "BANK",
];
const EXPORT = [
  "OPENING", "PICKUP", "INLAND", "LOADING", "ROAD", "ORIGIN",
  "INSPECTION", "DUTIES", "CLEARANCE", "FORMALITIES",
  "TRANSIT", "BORDER", "OFFLOADING", "PORT", "TERMINAL", "STORAGE",
  "FREIGHT", "FREIGHT_EXTRAS",
  "FINAL_CLEARANCE", "FINAL_CHARGES", "DELIVERY",
  "OTHER", "DOCUMENTS", "SERVICE", "STAFF", "BANK",
];

/** By name first: these say what they are, whatever kind they were filed under. */
const BY_NAME = [
  ["OPENING", /^file opening|^ouverture de dossier/i],
  ["STAFF", /^staff transp|^transports? (des |du )?(employ|personnel)/i],
  ["ORIGIN", /^origin charges|^(charges|frais) [àa] l.origine/i],
  ["PICKUP", /^cargo pick[\s-]?up|^frais d.enl[eè]vement|^cargo survey/i],
  ["SERVICE", /^service charges|^commissions? on|^frais de service/i],
  ["INLAND", /^inland freight|^transport terrestre/i],
  ["DELIVERY", /^delivery at|^livraison/i],
  ["LOADING", /\bloading on|\bstuffing op|\bweighing|\bpes[ée]e|^chargement/i],
  ["OFFLOADING", /\boff-?loading|\bd[ée]chargement|\bhandling out\b/i],
  ["BORDER", /\bborder\b|\bfronti[èe]re/i],
  ["TRANSIT", /\btransit\b|\bT1\b|\bTEL\b|\bgps\b/i],
  ["ROAD", /\btolls?\b|\bp[ée]ages?\b/i],
  ["PORT", /^port charges|^(frais|charges) portuaires/i],
  ["TERMINAL", /terminal handling|\bTHC\b|\bmanutention\b/i],
  ["CLEARANCE", /^customs clearance|^(frais de )?d[ée]douanement/i],
];

const BY_KIND = {
  AIR_FREIGHT: "FREIGHT", OCEAN_FREIGHT: "FREIGHT", RAIL: "FREIGHT",
  THC: "TERMINAL", HANDLING: "TERMINAL", SCANNING: "TERMINAL",
  STORAGE: "STORAGE", DEMURRAGE: "STORAGE",
  CUSTOMS_INSPECTION: "INSPECTION", CUSTOMS_DUTIES: "DUTIES", DECLARATION: "FORMALITIES",
  TRUCKING: "ROAD", ESCORT: "ROAD", SURVEY: "PICKUP",
  DOCUMENTATION: "DOCUMENTS", AGENCY_FEE: "SERVICE", BANK_FINANCE: "BANK",
};

/** Inside the freight, the freight itself comes before what is added to it. */
const isFreight = /\bfreight\b|\bfret\b/i;

/** The names, without the brackets that say who carries the cost. */
const namesOf = (item) => [item.label_en, item.label_fr].filter(Boolean).map((v) => String(v).trim());

/** The stage of the journey a charge belongs to. */
function stageOf(item) {
  const names = namesOf(item);
  if (isFinalDestination(item)) return kindOf(item) === "DECLARATION" ? "FINAL_CLEARANCE" : "FINAL_CHARGES";
  for (const [stage, says] of BY_NAME) if (names.some((n) => says.test(n))) return stage;
  const stage = BY_KIND[kindOf(item)] || "OTHER";
  return stage === "FREIGHT" && !names.some((n) => isFreight.test(n)) ? "FREIGHT_EXTRAS" : stage;
}

/**
 * The charges in the order of the journey. Two of one stage keep the order they
 * came in, which is the one their company gave them.
 *
 * @param {object[]} items
 * @param {string|null} direction  "EXPORT" turns the journey round; anything else reads as an import
 */
function inJourneyOrder(items, direction = null) {
  const stages = direction === "EXPORT" ? EXPORT : IMPORT;
  return items
    .map((item, at) => ({ item, at, rank: stages.indexOf(stageOf(item)) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((x) => x.item);
}

module.exports = { inJourneyOrder, stageOf };
