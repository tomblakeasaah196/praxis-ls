"use strict";

/**
 * What a quote request says, in words, in the emails and the tasks that carry it
 * (E2E-24). What the papers made from it say is quote-request-paper.test.js.
 */

const facts = require("../../src/modules/sales/quote_request/quote_request.facts");

const REQUEST = {
  public_ref: "DEMO-SQ-2026-0001",
  company_name: "Example Trading",
  origin_location: "Marseille, France",
  destination_location: "Douala, Cameroon",
  collection_location: null,
  delivery_location: "Zone industrielle, Bassa",
  incoterm: "CIF",
  cargo_description: "Spare parts",
  service_en: "Sea Freight Import",
  service_fr: "Fret Maritime Import",
  weight: "54000",
  weight_unit: "KG",
  packages: 40,
  volume: "67.5",
  containers: [{ qty: "2", en: "40' HC", fr: "40' HC", code: "FT40HC" }],
};
const said = (row, lang) => Object.fromEntries(facts.facts(row, lang).map((f) => [f.role, f.value]));

describe("the facts of a request", () => {
  test("in English", () => {
    expect(said(REQUEST, "en")).toEqual({
      SERVICE: "Sea Freight Import",
      INCOTERM: "CIF (Cost, Insurance and Freight)",
      ORIGIN: "Marseille, France",
      DESTINATION: "Douala, Cameroon",
      DELIVERY: "Zone industrielle, Bassa",
      GOODS: "Spare parts",
      WEIGHT: "54,000\u00a0kg",
      PACKAGES: "40",
      VOLUME: "67.5\u00a0m³",
      CONTAINERS: "2 × 40' HC",
    });
  });

  test("in French, with French figures", () => {
    const fr = said(REQUEST, "FR");
    expect(fr.SERVICE).toBe("Fret Maritime Import");
    expect(fr.WEIGHT).toBe("54\u00a0000\u00a0kg");
    expect(fr.VOLUME).toBe("67,5\u00a0m³");
  });

  test("what nobody filled in is left out, never a blank, a zero or a dash", () => {
    const bare = { origin_location: "Shanghai, China", destination_location: null, containers: [], weight: null, packages: 0, volume: "0" };
    expect(facts.facts(bare, "en").map((f) => f.role)).toEqual(["ORIGIN"]);
    expect(facts.route(bare)).toBe("Shanghai, China");
    expect(facts.route(REQUEST)).toBe("Marseille, France → Douala, Cameroon");
    expect(facts.facts(null, "en")).toEqual([]);
  });

  test("a delivery address that only repeats the destination is not said twice", () => {
    expect(said({ ...REQUEST, delivery_location: "douala, cameroon" }, "en").DELIVERY).toBeUndefined();
  });
});
