/**
 * What Sales answer on Request Costing stays on the request (CST-05): its panel
 * said "To be determined" and showed no route a minute after both were answered.
 */
"use strict";

const { patchFrom, placeNames } = require("../../src/modules/sales/quote_request/quote_request.answers");

const port = (id, name, over = {}) => [name, { geo_place_id: id, name, kind: "SEAPORT", verified_at: "2026-12-01", is_active: true, ...over }];
const LIBRARY = new Map([port("ant", "Antwerp"), port("dla", "Douala"), port("town", "Ngaoundéré", { kind: "CITY" })]);
const sea = (over = {}) => ({ quote_request_id: "q1", stage: "NEW", service_type_id: "st", service_mode: "SEA", incoterm: "TBD", ...over });

describe("what the request keeps of the answers", () => {
  it("fills the ports, the Incoterm and the goods of a request that said nothing", () => {
    expect(patchFrom(sea(), { pol: "Antwerp", pod: "Douala", incoterm: "CIF", commodity: "Spare parts" }, LIBRARY)).toEqual({
      origin_location: "Antwerp", origin_place_id: "ant", destination_location: "Douala", destination_place_id: "dla",
      incoterm: "CIF", cargo_description: "Spare parts",
    });
  });

  it("takes the value Sales corrected, in kilograms whatever the unit", () => {
    const r = sea({ estimated_weight: "1000", volume_cbm: "12", package_count: 4 });
    expect(patchFrom(r, { gross_weight: 1.25, weight_unit: "TON", volume_cbm: "14.5", package_count: "6" })).toEqual({
      estimated_weight: 1250, volume_cbm: 14.5, package_count: 6,
    });
  });

  it("changes nothing for an empty box, or for what the request already says", () => {
    const r = sea({
      incoterm: "CIF", origin_location: "Antwerp", origin_place_id: "ant", estimated_weight: "25000.000", cargo_description: "Spare parts",
    });
    expect(patchFrom(r, { pol: "Antwerp", pod: "", incoterm: "CIF", gross_weight: 25000, weight_unit: "KG", volume_cbm: null }, LIBRARY)).toEqual({});
  });

  it("never replaces the client's own description of the goods by the one-line commodity", () => {
    const r = sea({ cargo_description: "Solar panels\nOn 14 pallets, fragile" });
    expect(patchFrom(r, { commodity: "Solar panels" })).toEqual({});
  });

  it("does not write a term that is not one", () => {
    expect(patchFrom(sea(), { incoterm: "TBD" })).toEqual({});
    expect(patchFrom(sea({ incoterm: "FOB" }), { incoterm: "N/A" })).toEqual({});
  });
});

describe("the place behind each answer", () => {
  it("links a port the request named and nobody had confirmed", () => {
    expect(patchFrom(sea({ origin_location: "antwerp" }), { pol: "Antwerp" }, LIBRARY)).toEqual({ origin_place_id: "ant" });
  });

  it("drops the old link when the port changes to one the library does not know", () => {
    const r = sea({ origin_location: "Antwerp", origin_place_id: "ant" });
    expect(patchFrom(r, { pol: "Port of Nowhere" }, LIBRARY)).toEqual({ origin_location: "Port of Nowhere", origin_place_id: null });
  });

  it("keeps a town out of a sea request's ports, and accepts it for a door", () => {
    expect(patchFrom(sea(), { pod: "Ngaoundéré", place_delivery: "Ngaoundéré" }, LIBRARY)).toEqual({
      destination_location: "Ngaoundéré", delivery_location: "Ngaoundéré", delivery_place_id: "town",
    });
  });

  it("reads a picked place as its name", () => {
    expect(placeNames({ pol: { geo_place_id: "ant", name: "Antwerp" }, pod: " Douala ", place_receipt: null })).toEqual(["Antwerp", "Douala"]);
  });
});
