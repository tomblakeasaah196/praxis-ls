/**
 * E2E-20 (end-to-end test of 17/12/2026): Suggest Charges ticks the core
 * charges the request's scope needs. An Air Freight Import on FCA whose client
 * delivers to the airport must not tick Cargo Pick-Up or Cargo Survey, and
 * must tick Air Freight and Customs Clearance. Only the list a charge sits in
 * moves; never its nature, never the catalogue.
 *
 * The charges below have the dictionary's REAL shape: the kind of charge is in
 * `subcategory`, and `category` says how it is billed. These tests used to put
 * the kind in `category`, passed, and nothing moved on a real dictionary
 * (retest of 22/12/2026).
 */
"use strict";

const { scopeOf, roleOf, placeCharge, placeCharges, scopeNote } = require("../../src/modules/sales/quote_request/quote_request.scope");

const item = (subcategory, label_en, tier, label_fr = "", category = "disbursement") => ({
  category, subcategory, label_en, label_fr, tier, is_disbursement: category === "disbursement",
});

const PICKUP = item("TRUCKING", "Cargo Pick-Up", "BASIC", "Frais d'Enlèvement");
const SURVEY = item("SURVEY", "Cargo Survey", "BASIC", "Inspection Cargaison");
const AIR = item("AIR_FREIGHT", "Air Freight", "ADVANCED", "Fret Aérien", "service");
const SEA = item("OCEAN_FREIGHT", "Ocean Freight", "BASIC", "Fret Maritime");
const CLEARANCE = item("DECLARATION", "Customs Clearance", "ADVANCED", "Frais de Dédouanement");
const FORMALITIES = item("DECLARATION", "Customs Formalities", "BASIC", "Formalités Douanières");
const AT_DESTINATION = item("DECLARATION", "Final Destination Clearance", "ADVANCED", "Formalités Douanières à Destination");
const TRANSIT = item("DECLARATION", "Cameroon Customs Formalities", "BASIC", "Formalités Douane Cameroun");
const DELIVERY = item("TRUCKING", "Delivery at Destination", "BASIC", "Livraison à Destination");
const INLAND = item("TRUCKING", "Inland Freight", "BASIC", "Transport Terrestre");
const DUTIES = item("CUSTOMS_DUTIES", "Customs Duties & Taxes", "BASIC", "Droits et Taxes Douanières");
const DOCS = item("DOCUMENTATION", "Documentation Fee", "BASIC", "Frais de Documentation");
const EMPTY = item("HANDLING", "Empty Container Pick-Up", "BASIC", "Relevage de Conteneur Vide");

describe("scopeOf: what the request asks us to do", () => {
  it("reads an FCA import from its Incoterm and its service's direction", () => {
    const s = scopeOf({ incoterm: "FCA", service_territory: "INTERNATIONAL_IMPORT" });
    expect(s.source).toBe("INCOTERM");
    expect(s.direction).toBe("IMPORT");
    expect(s.scope).toMatchObject({ origin_pickup: false, export_clearance: false, main_carriage: true, import_clearance: true });
  });

  it("prefers the scope a website request already stores", () => {
    const stored = { origin_pickup: true, export_clearance: false, main_carriage: true, import_clearance: false, duties_taxes: false, final_delivery: false };
    const s = scopeOf({ service_scope: JSON.stringify(stored), incoterm: "FCA", trade_direction: "IMPORT" });
    expect(s.source).toBe("REQUEST");
    expect(s.scope.origin_pickup).toBe(true);
  });

  it("counts a typed door as work we do, whatever the term", () => {
    const s = scopeOf({ incoterm: "FCA", trade_direction: "IMPORT", delivery_location: "Bastos, Yaoundé" });
    expect(s.scope.final_delivery).toBe(true);
  });

  it("is null when the request does not say (no term, a non-term, no direction)", () => {
    expect(scopeOf({ incoterm: null, trade_direction: "IMPORT" })).toBeNull();
    expect(scopeOf({ incoterm: "TBD", trade_direction: "IMPORT" })).toBeNull();
    expect(scopeOf({ incoterm: "FCA" })).toBeNull();
    expect(scopeOf({ service_scope: "not json" })).toBeNull();
    expect(scopeOf(null)).toBeNull();
  });
});

describe("roleOf: which part of the work a charge is", () => {
  it("reads the charge's kind and names, never the code", () => {
    expect(roleOf(PICKUP)).toBe("origin_pickup");
    expect(roleOf(SURVEY)).toBe("origin_pickup");
    expect(roleOf(AIR)).toBe("main_carriage");
    expect(roleOf(CLEARANCE, "IMPORT")).toBe("import_clearance");
    expect(roleOf(CLEARANCE, "EXPORT")).toBe("export_clearance");
    expect(roleOf(DELIVERY)).toBe("final_delivery");
    expect(roleOf(DUTIES)).toBe("duties_taxes");
    expect(roleOf(DOCS)).toBeNull();
    expect(roleOf(EMPTY)).toBeNull();
    // One country's transit formalities are not the request's own clearance.
    expect(roleOf(TRANSIT, "IMPORT")).toBeNull();
  });

  it("reads the inland freight as the delivery of an import and the collection of an export", () => {
    expect(roleOf(INLAND, "IMPORT")).toBe("final_delivery");
    expect(roleOf(INLAND, "EXPORT")).toBe("origin_pickup");
    expect(roleOf(INLAND, null)).toBeNull();
  });

  it("still reads a dictionary that keeps the kind in its category", () => {
    expect(roleOf({ category: "TRUCKING", label_en: "Cargo Pick-Up" })).toBe("origin_pickup");
    expect(roleOf({ category: "disbursement", label_en: "Customs Clearance" }, "IMPORT")).toBe("import_clearance");
  });
});

describe("placeCharge: the FCA air import of the test", () => {
  const scoped = scopeOf({ incoterm: "FCA", service_territory: "INTERNATIONAL_IMPORT" });

  it("does not tick Cargo Pick-Up or Cargo Survey", () => {
    expect(placeCharge(PICKUP, scoped)).toMatchObject({ tier: "ADVANCED", moved: "OUT_OF_SCOPE" });
    expect(placeCharge(SURVEY, scoped)).toMatchObject({ tier: "ADVANCED", moved: "OUT_OF_SCOPE" });
  });

  it("ticks Air Freight and Customs Clearance", () => {
    expect(placeCharge(AIR, scoped)).toMatchObject({ tier: "BASIC", moved: "IN_SCOPE" });
    expect(placeCharge(CLEARANCE, scoped)).toMatchObject({ tier: "BASIC", moved: "IN_SCOPE" });
  });

  it("leaves a charge with no part of the work where it was", () => {
    expect(placeCharge(DOCS, scoped)).toMatchObject({ tier: "BASIC", moved: null });
  });

  it("never changes a charge's nature: it returns a list, nothing else", () => {
    expect(Object.keys(placeCharge(CLEARANCE, scoped)).sort()).toEqual(["moved", "role", "tier"]);
  });

  it("changes nothing when the scope is unknown", () => {
    expect(placeCharge(PICKUP, null)).toEqual({ tier: "BASIC", moved: null, role: null });
  });

  it("unticks the main freight of a CIF import: the supplier paid it", () => {
    const cif = scopeOf({ incoterm: "CIF", service_territory: "INTERNATIONAL_IMPORT" });
    const [sea, clearance, inland, docs] = placeCharges([SEA, { ...CLEARANCE, tier: "BASIC" }, INLAND, DOCS], cif);
    expect(sea).toEqual({ tier: "ADVANCED", moved: "OUT_OF_SCOPE", role: "main_carriage" });
    expect(clearance).toMatchObject({ tier: "BASIC", moved: null });
    expect(inland).toMatchObject({ tier: "BASIC", moved: null });
    expect(docs).toMatchObject({ tier: "BASIC", moved: null });
  });

  it("unticks clearance, duties and delivery when the work stops at the port of arrival", () => {
    const stored = { origin_pickup: false, export_clearance: false, main_carriage: true, import_clearance: false, duties_taxes: false, final_delivery: false };
    const portToPort = scopeOf({ service_scope: stored, incoterm: "FCA", trade_direction: "IMPORT" });
    const placed = placeCharges([SEA, { ...CLEARANCE, tier: "BASIC" }, DUTIES, INLAND], portToPort);
    expect(placed.map((p) => p.tier)).toEqual(["BASIC", "ADVANCED", "ADVANCED", "ADVANCED"]);
  });

  it("ticks one line for a part of the work, never two", () => {
    const fob = scopeOf({ incoterm: "FOB", service_territory: "INTERNATIONAL_EXPORT" });
    // An export's core list clears customs with Customs Formalities: Customs
    // Clearance is not ticked on top. Its goods need the road to the port: the
    // collection line first, the inland freight only when there is no other.
    const [formalities, clearance, inland, pickup] = placeCharges(
      [FORMALITIES, CLEARANCE, { ...INLAND, tier: "ADVANCED" }, { ...PICKUP, tier: "ADVANCED" }], fob);
    expect(formalities).toMatchObject({ tier: "BASIC", moved: null });
    expect(clearance).toMatchObject({ tier: "ADVANCED", moved: null });
    expect(pickup).toMatchObject({ tier: "BASIC", moved: "IN_SCOPE" });
    expect(inland).toMatchObject({ tier: "ADVANCED", moved: null });
    expect(placeCharges([{ ...INLAND, tier: "ADVANCED" }], fob)[0]).toMatchObject({ tier: "BASIC", moved: "IN_SCOPE" });
  });

  it("never ticks a survey, one declaration among many, or a transit destination's clearance", () => {
    const exw = scopeOf({ incoterm: "EXW", service_territory: "INTERNATIONAL_IMPORT" });
    const declaration = item("AGENCY_FEE", "Import Declaration Fee", "ADVANCED", "Frais de Déclaration d'Importation (DI)");
    const placed = placeCharges([{ ...SURVEY, tier: "ADVANCED" }, AT_DESTINATION, declaration, { ...DUTIES, tier: "ADVANCED" }], exw);
    expect(placed.every((p) => p.tier === "ADVANCED" && p.moved === null)).toBe(true);
  });

  it("says why in both languages, with no dash", () => {
    const n = scopeNote("OUT_OF_SCOPE", "origin_pickup");
    expect(n.en).toMatch(/^Not ticked: the request does not include /);
    expect(n.fr).toMatch(/^Non coché/);
    expect(`${n.en}${n.fr}`).not.toMatch(/[—–]/);
    expect(scopeNote(null, null)).toBeNull();
  });
});
