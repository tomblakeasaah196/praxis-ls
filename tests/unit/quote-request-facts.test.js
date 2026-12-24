"use strict";

/**
 * What a quote request says, in words, and the costing priced on it (E2E-24):
 * the paper names the client, the route and the goods of the request, never a
 * piece of an id, an empty client or a dash.
 */

const facts = require("../../src/modules/sales/quote_request/quote_request.facts");
const kit = require("../../src/services/documents/templates/kit");
const TPL = require("../../src/services/documents/templates/costing-document");
const canonical = require("../../src/services/signatures/canonical");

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

describe("the print of a costing priced on that request", () => {
  const data = {
    number: "551782cc",
    draft: true,
    date: "2026-12-22",
    status: { en: "Draft", fr: "Brouillon" },
    currency: "XAF",
    exchange_rate: 1,
    party: { name: "—", lines: [] },
    client_block: { name: "Example Trading", phone: "+237 699 00 00 00", attn: "Jean Fotso" },
    client: "Example Trading",
    request_ref: REQUEST.public_ref,
    service: { en: REQUEST.service_en, fr: REQUEST.service_fr },
    shipment: facts.shipment(REQUEST),
    lines: [{ label: "Ocean Freight", qty: 1, unit: 100000, amount: 100000 }],
    totals: { total_ht: 100000, vat_total: 0, total_ttc: 100000, disbursement_total: 0, upstream_vat_total: 0 },
    seals: [],
  };
  const text = (language) =>
    TPL.build(data, kit.mergeCfg({}, { language }), { name: "Demo Freight" }, null)
      .replace(/<style[\s\S]*?<\/style>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, " ");

  test.each([["en", "Draft", "Request"], ["fr", "Brouillon", "Demande"]])("%s: the client, the request, the route, and Draft for a number", (language, draft, request) => {
    const page = text(language);
    expect(page).toContain("Example Trading");
    expect(page).toContain(`${request} DEMO-SQ-2026-0001`);
    expect(page).toContain("Marseille, France");
    expect(page).toContain("2 × 40' HC");
    expect(page).toContain(draft);
    expect(page).not.toContain("551782cc");
    expect(page).not.toContain("—");
  });

  test("none of it is inside what a seal covers", () => {
    const sealed = canonical.hash("COSTING", data);
    expect(canonical.hash("COSTING", { ...data, draft: false, client_block: null, client: "", request_ref: null, shipment: null, service: null })).toBe(sealed);
  });
});
