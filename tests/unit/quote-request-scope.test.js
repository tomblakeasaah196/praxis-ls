/**
 * E2E-20 (end-to-end test of 17/12/2026): Suggest Charges ticks the core
 * charges the request's scope needs. An Air Freight Import on FCA whose client
 * delivers to the airport must not tick Cargo Pick-Up or Cargo Survey, and
 * must tick Air Freight and Customs Clearance. Only the list a charge sits in
 * moves; never its nature, never the catalogue.
 */
"use strict";

const { scopeOf, roleOf, placeCharge, scopeNote } = require("../../src/modules/sales/quote_request/quote_request.scope");

const item = (category, label_en, tier, label_fr = "") => ({ category, label_en, label_fr, tier, is_disbursement: false, nature: "OWN_SERVICE" });

const PICKUP = item("TRUCKING", "Cargo Pick-Up", "BASIC", "Enlèvement de la marchandise");
const SURVEY = item("SURVEY", "Cargo Survey", "BASIC");
const AIR = item("AIR_FREIGHT", "Air Freight", "ADVANCED", "Fret aérien");
const CLEARANCE = item("DECLARATION", "Customs Clearance", "ADVANCED", "Dédouanement");
const DELIVERY = item("TRUCKING", "Delivery at Destination", "BASIC", "Livraison à destination");
const DOCS = item("DOCUMENTATION", "Documentation Fee", "BASIC");
const EMPTY = item("TRUCKING", "Empty Container Pick-Up", "BASIC");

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
  it("reads category and names, never the code", () => {
    expect(roleOf(PICKUP)).toBe("origin_pickup");
    expect(roleOf(SURVEY)).toBe("origin_pickup");
    expect(roleOf(AIR)).toBe("main_carriage");
    expect(roleOf(CLEARANCE, "IMPORT")).toBe("import_clearance");
    expect(roleOf(CLEARANCE, "EXPORT")).toBe("export_clearance");
    expect(roleOf(DELIVERY)).toBe("final_delivery");
    expect(roleOf(DOCS)).toBeNull();
    expect(roleOf(EMPTY)).toBeNull();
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

  it("says why in both languages, with no dash", () => {
    const n = scopeNote("OUT_OF_SCOPE", "origin_pickup");
    expect(n.en).toMatch(/^Not ticked: the request does not include /);
    expect(n.fr).toMatch(/^Non coché/);
    expect(`${n.en}${n.fr}`).not.toMatch(/[—–]/);
    expect(scopeNote(null, null)).toBeNull();
  });
});
