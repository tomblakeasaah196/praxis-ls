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
 * (unticked), and the freight line and the customs clearance line move up to
 * the core list when the scope includes that work. No charge is added to or
 * removed from the catalogue, none is renamed, and no charge's nature (fee,
 * disbursement, own cost) changes: the owner has not yet decided how customs
 * lines are charged (E2E-09). A request whose scope cannot be read changes
 * nothing.
 *
 * Pure: no SQL, no client. costing.suggest.js calls it with the request (or
 * the file and the request that opened it) and each charge.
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
const cat = (item) => String(item.category || "").toUpperCase();

/**
 * Which part of the work a charge belongs to, or null when it belongs to none
 * in particular (a documentation fee, a bank charge, a commission). Read from
 * the charge's own category and names, never its code, which differs from one
 * company's dictionary to the next.
 *
 *   origin_pickup     collection before the main leg: a trucking line named
 *                     pick-up, enlèvement or collection, and a cargo survey
 *   main_carriage     the freight itself: an air, ocean or rail line named
 *                     freight or fret
 *   export_/import_clearance
 *                     customs clearance (dédouanement): import unless the
 *                     charge or the service says export
 *   duties_taxes      customs duties and taxes
 *   final_delivery    a trucking line named delivery or livraison
 */
function roleOf(item, direction = null) {
  const words = text(item);
  const c = cat(item);
  if (c === "TRUCKING" && /empty container/i.test(words)) return null;
  if (c === "TRUCKING" && /pick[\s-]?up|enl[eè]vement|collection/i.test(words)) return "origin_pickup";
  if (c === "SURVEY" && /cargo|cargaison/i.test(words)) return "origin_pickup";
  if (c === "TRUCKING" && /deliver|livraison/i.test(words)) return "final_delivery";
  if (["AIR_FREIGHT", "OCEAN_FREIGHT", "RAIL"].includes(c) && /\bfreight\b|\bfret\b/i.test(words)) return "main_carriage";
  if (/customs clearance|d[ée]douanement|\bclearance\b/i.test(words) && ["DECLARATION", "CUSTOMS_INSPECTION", ""].includes(c)) {
    if (/export/i.test(words)) return "export_clearance";
    if (/import/i.test(words)) return "import_clearance";
    return direction === "EXPORT" ? "export_clearance" : "import_clearance";
  }
  if (c === "CUSTOMS_DUTIES" && /dut|droit|tax/i.test(words)) return "duties_taxes";
  return null;
}

/** The roles whose charge is moved UP to the core list when the scope includes the work. */
const PROMOTE = new Set(["main_carriage", "import_clearance", "export_clearance"]);

/**
 * Where a charge belongs for this request: its own tier, or moved, with why.
 *
 * @returns {{ tier: string, moved: null | "OUT_OF_SCOPE" | "IN_SCOPE", role: string|null }}
 */
function placeCharge(item, scoped) {
  const tier = item.tier;
  if (!scoped) return { tier, moved: null, role: null };
  const role = roleOf(item, scoped.direction);
  if (!role) return { tier, moved: null, role: null };
  const inScope = scoped.scope[role] === true;
  if (tier === "BASIC" && !inScope) return { tier: "ADVANCED", moved: "OUT_OF_SCOPE", role };
  if (tier !== "BASIC" && inScope && PROMOTE.has(role)) return { tier: "BASIC", moved: "IN_SCOPE", role };
  return { tier, moved: null, role };
}

/** The words a pricer reads beside a moved charge, in both languages. */
function scopeNote(moved, role) {
  if (!moved || !role) return null;
  const label = quoteEngine.SCOPE_LABELS[role] || { en: role, fr: role };
  return moved === "OUT_OF_SCOPE"
    ? { en: `Not ticked: the request does not include ${label.en.toLowerCase()}.`, fr: `Non coché : la demande n'inclut pas ${label.fr.toLowerCase()}.` }
    : { en: `Ticked: the request includes ${label.en.toLowerCase()}.`, fr: `Coché : la demande inclut ${label.fr.toLowerCase()}.` };
}

module.exports = { scopeOf, roleOf, placeCharge, scopeNote, PROMOTE };
