/**
 * The work a request asks for, and which standard charges it therefore needs
 * (end-to-end test of 17/12/2026, row E2E-20).
 *
 * Suggest Charges ticks a service's core charges (its BASIC list) and offers
 * the rest unticked. On an Air Freight Import whose client delivers the goods
 * to the airport (FCA) it ticked Cargo Pick-Up and Cargo Survey, work nobody
 * asked for, and left Air Freight and Customs Clearance unticked, work the
 * request plainly needs. The request already knows its scope:
 *
 *   1. a website request stores the six facts the quote engine worked out
 *      (`quote_request.service_scope`: origin_pickup, export_clearance,
 *      main_carriage, import_clearance, duties_taxes, final_delivery);
 *   2. any other request has an Incoterm and a direction (the visitor's
 *      answer, else the service's territory), which the same engine turns into
 *      the same six facts (`quoteEngine.scopeForTerm`, ICC 2020);
 *   3. a place of collection or delivery typed on the request means we
 *      collect or deliver, whatever the term says.
 *
 * WHAT THIS CHANGES, AND WHAT IT DOES NOT. Only which list a charge is offered
 * in: a core charge for work outside the scope moves to More Charges
 * (unticked), and work the scope includes with no core line of its own gets one
 * ticked: the freight, the customs clearance, the collection or the delivery.
 * One line per part of the work, never two for the same work. No charge is
 * added to or removed from the catalogue, none is renamed, and no charge's
 * nature (fee, disbursement, own cost) changes. A request whose scope cannot
 * be read changes nothing.
 *
 * Pure: no SQL, no client. costing.suggest.js calls it with the request (or
 * the file and the request that opened it) and the charges on offer.
 */
"use strict";

const { quoteEngine, serviceScope, incoterms } = require("@praxis/shared");

const FLAGS = quoteEngine.SCOPE_FLAGS;

/** The ICC codes only: "To be determined" and "Not applicable" say nothing about the work. */
const termOf = (v) => {
  const t = v ? String(v).trim().toUpperCase() : "";
  return t && t !== incoterms.NOT_SURE && t !== incoterms.NOT_APPLICABLE && incoterms.isCode(t) ? t : null;
};

const filled = (v) => typeof v === "string" ? v.trim() !== "" : v !== null && v !== undefined;

/** A stored scope, when it is the six booleans the engine writes. */
function storedScope(raw) {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      // @silent:parse a scope that is not JSON is no scope: the request
      // falls back to its Incoterm, which is what a request without one does.
      return null;
    }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (!FLAGS.some((f) => typeof v[f] === "boolean")) return null;
  const out = {};
  for (const f of FLAGS) out[f] = v[f] === true;
  return out;
}

/** IMPORT or EXPORT: the visitor's answer, else the service's own flow. */
function directionOf(row) {
  const d = String(row.trade_direction || "").toUpperCase();
  if (d === "IMPORT" || d === "EXPORT") return d;
  const flow = serviceScope.flowOf(row.service_territory);
  return flow === "IMPORT" || flow === "EXPORT" ? flow : null;
}

/**
 * The six facts of the work, or null when the request does not say.
 *
 * @returns {{ scope: Record<string, boolean>, source: "REQUEST"|"INCOTERM", direction: string|null, term: string|null } | null}
 */
function scopeOf(row) {
  if (!row) return null;
  const direction = directionOf(row);
  const term = termOf(row.incoterm);
  let scope = storedScope(row.service_scope);
  let source = scope ? "REQUEST" : null;
  if (!scope && term && direction) {
    scope = { ...quoteEngine.scopeForTerm(direction, term).scope };
    source = "INCOTERM";
  }
  if (!scope) return null;
  // A door typed on the request is work we do, whatever the term says.
  if (filled(row.collection_location)) scope.origin_pickup = true;
  if (filled(row.delivery_location)) scope.final_delivery = true;
  return { scope, source, direction, term };
}

const text = (item) => `${item.label_en || ""} ${item.label_fr || ""}`;
const upper = (v) => String(v || "").trim().toUpperCase();

/** The kinds of charge this file reads. */
const KINDS = new Set([
  "TRUCKING", "SURVEY", "AIR_FREIGHT", "OCEAN_FREIGHT", "RAIL",
  "DECLARATION", "CUSTOMS_INSPECTION", "CUSTOMS_DUTIES", "AGENCY_FEE",
]);

/**
 * What kind of charge it is. The dictionary keeps it in `subcategory`
 * (TRUCKING, SURVEY, DECLARATION); `category` only says how the charge is
 * billed ("disbursement", "service", "overhead"). Reading `category` for it is
 * why no charge ever moved on a real dictionary (retest of 22/12/2026). It is
 * still accepted there, for a company whose lines carry it that way.
 */
const kindOf = (item) => {
  const sub = upper(item.subcategory);
  if (sub) return sub;
  const c = upper(item.category);
  return KINDS.has(c) ? c : "";
};

const NAMES = {
  empty: /\bempty\b|\bvide\b/i,
  pickup: /pick[\s-]?up|enl[eè]vement|collection/i,
  delivery: /deliver|livraison/i,
  roadLeg: /inland freight|transport terrestre/i,
  cargoSurvey: /cargo|cargaison/i,
  freight: /\bfreight\b|\bfret\b/i,
  clearance: /\bclearance\b|d[ée]douanement/i,
  destination: /destination/i,
  exports: /\bexport/i,
  imports: /\bimport/i,
  duties: /dut|droit|tax/i,
  originCharges: /^origin charges|^(charges|frais) [àa] l.origine/i,
};

/** Final Destination Charges and Final Destination Clearance (COST-7): what is paid where a transit cargo ends. */
const isFinalDestination = (item) =>
  /^final destination\b/i.test(String(item.label_en || "").trim()) ||
  /\bdestination finale\b|^formalit[ée]s douan\S* [àa] destination/i.test(String(item.label_fr || "").trim());

/** Delivery at Destination: the last leg of a transit cargo, the same road as Inland Freight for any other. */
const isDeliveryAtDestination = (item) => kindOf(item) === "TRUCKING" && NAMES.delivery.test(text(item)) && NAMES.destination.test(text(item));

/** "Customs Formalities" itself, and not one country's or one stage's formalities. */
const customsFormalities = (item) =>
  /^customs formalities$/i.test(String(item.label_en || "").trim()) ||
  /^formalit[ée]s douani[èe]res$/i.test(String(item.label_fr || "").trim());

/**
 * Which part of the work a charge belongs to, or null when it belongs to none
 * in particular (a documentation fee, a bank charge, a commission). Read from
 * the charge's own kind and names, never its code, which differs from one
 * company's dictionary to the next.
 *
 *   origin_pickup     collection before the main leg: a road line named
 *                     pick-up, enlèvement or collection, a cargo survey, the
 *                     charges at origin, and the inland freight of an export
 *   main_carriage     the freight itself: an air, ocean or rail line named
 *                     freight or fret
 *   export_/import_clearance
 *                     customs clearance (dédouanement), its formalities and its
 *                     declaration: import unless the charge or the service
 *                     says export
 *   duties_taxes      customs duties and taxes
 *   final_delivery    a road line named delivery or livraison, and the inland
 *                     freight of an import
 */
function roleOf(item, direction = null) {
  const words = text(item);
  const kind = kindOf(item);
  if (kind === "TRUCKING") {
    if (NAMES.empty.test(words)) return null;
    if (NAMES.pickup.test(words)) return "origin_pickup";
    if (NAMES.delivery.test(words)) return "final_delivery";
    // The road between the port and a door: the client's on an import, the
    // supplier's on an export. Either way, nobody asked for it without a door.
    if (NAMES.roadLeg.test(words) && direction) return direction === "EXPORT" ? "origin_pickup" : "final_delivery";
    return null;
  }
  // What is paid at the seller's end goes with the collection there: under FOB both are the seller's.
  if (NAMES.originCharges.test(String(item.label_en || "").trim()) || NAMES.originCharges.test(String(item.label_fr || "").trim())) return "origin_pickup";
  if (kind === "SURVEY") return NAMES.cargoSurvey.test(words) ? "origin_pickup" : null;
  if (["AIR_FREIGHT", "OCEAN_FREIGHT", "RAIL"].includes(kind)) return NAMES.freight.test(words) ? "main_carriage" : null;
  if (kind === "CUSTOMS_DUTIES") return NAMES.duties.test(words) ? "duties_taxes" : null;
  const declares = ["DECLARATION", "CUSTOMS_INSPECTION", "AGENCY_FEE", ""].includes(kind);
  if (!declares) return null;
  const formality = /declaration|formalit|d[ée]claration/i.test(words) && kind !== "CUSTOMS_INSPECTION";
  if (NAMES.clearance.test(words) || customsFormalities(item) || (formality && (NAMES.exports.test(words) || NAMES.imports.test(words)))) {
    if (NAMES.exports.test(words) && !NAMES.imports.test(words)) return "export_clearance";
    if (NAMES.imports.test(words) && !NAMES.exports.test(words)) return "import_clearance";
    return direction === "EXPORT" ? "export_clearance" : "import_clearance";
  }
  return null;
}

/**
 * How well a charge stands for its part of the work, when one has to be ticked
 * for it: 1 is the line itself, 2 a line that can stand in for it, 0 a line
 * that is never ticked for being in scope (a survey, one declaration among
 * many, the clearance at a transit cargo's destination, the duties).
 */
function rankOf(item, role) {
  const words = text(item);
  if (role === "main_carriage") return 1;
  if (role === "import_clearance" || role === "export_clearance") {
    if (NAMES.destination.test(words)) return 0;
    if (NAMES.clearance.test(words)) return 1;
    return customsFormalities(item) ? 2 : 0;
  }
  if (role === "origin_pickup" || role === "final_delivery") {
    if (kindOf(item) !== "TRUCKING") return 0;
    return NAMES.roadLeg.test(words) ? 2 : 1;
  }
  return 0;
}

const unmoved = (item, role = null) => ({ tier: item.tier, moved: null, role });

/**
 * Where each charge on offer belongs for this request: its own list, or moved,
 * with why. Decided over the whole offer, not charge by charge, because "is
 * there already a core line for this work?" is a question about the others: an
 * export whose core list has Customs Formalities is not also ticked Customs
 * Clearance.
 *
 * @param {object[]} items  the charges on offer, each with its `tier`
 * @returns {{ tier: string, moved: null | "OUT_OF_SCOPE" | "IN_SCOPE", role: string|null }[]}  one per charge, in order
 */
function placeCharges(items, scoped) {
  if (!scoped) return items.map((it) => unmoved(it));
  const roles = items.map((it) => roleOf(it, scoped.direction));
  const wanted = (role) => role && scoped.scope[role] === true;
  const covered = new Set(items.map((it, i) => (it.tier === "BASIC" && wanted(roles[i]) && rankOf(it, roles[i]) > 0 ? roles[i] : null)));
  // The one line to tick for each part of the work the core list leaves out.
  const best = new Map();
  items.forEach((it, i) => {
    const role = roles[i];
    if (it.tier === "BASIC" || !wanted(role) || covered.has(role)) return;
    const rank = rankOf(it, role);
    if (rank > 0 && (!best.has(role) || rank < best.get(role).rank)) best.set(role, { i, rank });
  });
  return items.map((it, i) => {
    const role = roles[i];
    if (!role) return unmoved(it);
    if (it.tier === "BASIC" && !wanted(role)) return { tier: "ADVANCED", moved: "OUT_OF_SCOPE", role };
    if (best.has(role) && best.get(role).i === i) return { tier: "BASIC", moved: "IN_SCOPE", role };
    return unmoved(it, role);
  });
}

/**
 * The lines only a transit cargo has (COST-7, owner's meeting of 26/12/2026):
 * the charges and the clearance at its final destination, in another country
 * than the port. For a delivery inside the port's country they are offered
 * unticked, and one line takes the goods to the door, Inland Freight. For a
 * delivery abroad they are ticked.
 *
 * Applied over `placeCharges`, whether or not the request says its scope: where
 * the goods end is a question of its own.
 *
 * @param {object[]} items
 * @param {{ tier: string, moved: string|null, role: string|null }[]} places  what placeCharges answered
 * @param {boolean|null} abroad  is the delivery outside the port's country? null when nobody can tell
 * @param {{ transitService?: boolean }} [opts]  a service that is transit by nature, whose own list stands when nobody can tell
 */
function placeDestination(items, places, abroad, { transitService = false } = {}) {
  if (abroad === null && transitService) return places;
  const roadTicked = items.some((it, i) => places[i].tier === "BASIC" && kindOf(it) === "TRUCKING" && NAMES.roadLeg.test(text(it)));
  return items.map((it, i) => {
    const place = places[i];
    if (isFinalDestination(it)) {
      if (abroad && place.tier !== "BASIC") return { tier: "BASIC", moved: "TRANSIT", role: place.role };
      if (!abroad && place.tier === "BASIC") return { tier: "ADVANCED", moved: "NOT_TRANSIT", role: place.role };
      return place;
    }
    if (!abroad && place.tier === "BASIC" && roadTicked && isDeliveryAtDestination(it)) return { tier: "ADVANCED", moved: "NOT_TRANSIT", role: place.role };
    return place;
  });
}

/** One charge on its own (the rule above, for a list of one). */
const placeCharge = (item, scoped) => placeCharges([item], scoped)[0];

/** The words a pricer reads beside a moved charge, in both languages. */
function scopeNote(moved, role) {
  if (moved === "TRANSIT") return { en: "Ticked: the delivery is outside the port's country.", fr: "Coché : la livraison est hors du pays du port." };
  if (moved === "NOT_TRANSIT") return { en: "Not ticked: for a delivery outside the port's country.", fr: "Non coché : pour une livraison hors du pays du port." };
  if (!moved || !role) return null;
  const label = quoteEngine.SCOPE_LABELS[role] || { en: role, fr: role };
  return moved === "OUT_OF_SCOPE"
    ? { en: `Not ticked: the request does not include ${label.en.toLowerCase()}.`, fr: `Non coché : la demande n'inclut pas ${label.fr.toLowerCase()}.` }
    : { en: `Ticked: the request includes ${label.en.toLowerCase()}.`, fr: `Coché : la demande inclut ${label.fr.toLowerCase()}.` };
}

module.exports = { scopeOf, directionOf, kindOf, roleOf, isFinalDestination, placeCharge, placeCharges, placeDestination, scopeNote };
