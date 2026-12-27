"use strict";
/**
 * COST-6 and COST-7 (owner's meeting of 26/12/2026): Suggest Charges gives a
 * service's charges in the order of the journey, and the final destination
 * lines only when the delivery is outside the port's country.
 */

const mockRepo = {
  requestForCosting: jest.fn(),
  dossierForCosting: jest.fn(),
  tieredItems: jest.fn(),
  containerTypesOnFile: jest.fn(async () => []),
  containerTypesOnRequest: jest.fn(async () => []),
  ratesForItems: jest.fn(async () => new Map()),
};
const mockCountries = { Douala: "CM", "N'Djamena": "TD", Garoua: "CM" };
jest.mock("../../src/modules/costing/costing/costing.repo", () => mockRepo);
jest.mock("../../src/modules/master/currency/currency.service", () => ({ rateOn: jest.fn(async () => null) }));
jest.mock("../../src/modules/operations/geo_place/geo_place.service", () => ({
  resolveVerified: jest.fn(async (_c, names) => new Map(names.map((n) => [n, mockCountries[n] ? { name: n, country: mockCountries[n] } : null]))),
}));

const suggest = require("../../src/modules/costing/costing/costing.suggest");
const { inJourneyOrder } = require("../../src/modules/costing/costing/costing.order");
const salesVat = require("../../src/shared/finance/sales-vat");

const charge = (subcategory, label_en, label_fr = "") => ({ subcategory, label_en, label_fr });
const C = {
  opening: charge("AGENCY_FEE", "File Opening", "Ouverture de dossier"),
  pickup: charge("TRUCKING", "Cargo Pick-Up", "Frais d'enlèvement"),
  origin: charge("HANDLING", "Origin Charges", "Charges à l'origine"),
  ocean: charge("OCEAN_FREIGHT", "Ocean Freight", "Fret maritime"),
  port: charge("THC", "Port Charges", "Frais portuaires"),
  thc: charge("THC", "Terminal Handling Charges (THC)", "Frais de manutention au terminal"),
  inspection: charge("CUSTOMS_INSPECTION", "Customs Inspection", "Frais d'inspection douanière"),
  duties: charge("CUSTOMS_DUTIES", "Customs Duties & Taxes", "Droits et taxes de douane"),
  clearance: charge("DECLARATION", "Customs Clearance", "Frais de dédouanement"),
  inland: charge("TRUCKING", "Inland Freight", "Transport terrestre"),
  staff: charge("HANDLING", "Staff Transport Fees", "Transport des employés"),
  delivery: charge("TRUCKING", "Delivery at Destination", "Livraison à Destination"),
  finalClearance: charge("DECLARATION", "Final Destination Clearance", "Formalités Douanes à Destination"),
  finalCharges: charge("OCEAN_FREIGHT", "Final Destination Charges", "Frais à destination finale"),
  formalities: charge("DECLARATION", "Customs Formalities", "Formalités douanières"),
  stuffing: charge("HANDLING", "Stuffing Operations", "Opérations d'empotage"),
  docs: charge("DOCUMENTATION", "Documentation Fee", "Frais de documentation"),
};
const names = (rows) => rows.map((r) => r.label_en);
const OWNER = [C.opening, C.pickup, C.origin, C.ocean, C.port, C.thc, C.inspection, C.duties, C.clearance, C.inland, C.staff];

describe("the order of the journey", () => {
  test("a sea import reads as the owner put it, whatever order it arrives in", () => {
    expect(names(inJourneyOrder([...OWNER].reverse()))).toEqual(names(OWNER));
    const byName = [...OWNER].sort((a, b) => a.label_en.localeCompare(b.label_en));
    expect(names(inJourneyOrder(byName))).toEqual(names(OWNER));
  });

  test("a company's own French names find the same places", () => {
    const french = OWNER.map((c) => ({ ...c, label_en: null }));
    expect(inJourneyOrder([...french].reverse()).map((c) => c.label_fr)).toEqual(french.map((c) => c.label_fr));
  });

  test("an export goes through customs and the port before it sails", () => {
    expect(names(inJourneyOrder([C.docs, C.ocean, C.thc, C.port, C.formalities, C.stuffing, C.inland, C.opening], "EXPORT")))
      .toEqual(["File Opening", "Inland Freight", "Stuffing Operations", "Customs Formalities", "Port Charges", "Terminal Handling Charges (THC)", "Ocean Freight", "Documentation Fee"]);
  });

  test("a charge nobody knows comes after the delivery, before the staff, and two of a kind keep their order", () => {
    expect(names(inJourneyOrder([C.staff, charge("", "Zebra"), charge("", "Apple"), C.inland]))).toEqual(["Inland Freight", "Zebra", "Apple", "Staff Transport Fees"]);
  });
});

describe("suggested for a costing", () => {
  const offer = (list) => list.map((c, i) => ({
    ...c, dictionary_item_id: String(i), code: `#${i}`, tier: "BASIC", sort_order: i, is_disbursement: false, sibling_group: null, direction: null,
  }));
  const file = (over) => ({
    dossier_id: "D1", client_id: "C1", entity_id: "E1", service_type_id: "ST", service_territory: "END_TO_END_INTERNATIONAL",
    incoterm: "EXW", port_name: "Douala", delivery_name: "Bonanjo, Douala", ...over,
  });
  const run = async (over, list = [C.delivery, C.finalCharges, C.finalClearance, ...[...OWNER].reverse()]) => {
    mockRepo.dossierForCosting.mockResolvedValue(file(over));
    mockRepo.tieredItems.mockResolvedValue(offer(list));
    const out = await suggest.build({}, { dossierId: "D1" });
    const of = (tier) => (out.bands.find((b) => b.tier === tier) || { lines: [] }).lines;
    return { ticked: names(of("BASIC")), offered: names(of("ADVANCED")), lines: out.bands.flatMap((b) => b.lines) };
  };
  beforeEach(() => {
    jest.spyOn(salesVat, "companySalesVat").mockResolvedValue({ charged: true, regime: null, tax_code_id: null, code: null, rate_percent: null });
  });

  test("a delivery in the port's country: the eleven charges in order, one line to the door", async () => {
    const { ticked, offered, lines } = await run({});
    expect(ticked).toEqual(names(OWNER));
    expect(offered).toEqual(["Final Destination Clearance", "Final Destination Charges", "Delivery at Destination"]);
    expect(lines.find((l) => l.label_en === "Final Destination Charges").scope_note_en).toBe("Not ticked: for a delivery outside the port's country.");
    // The sheet takes ticked and added lines in one order.
    expect(lines.map((l) => l.sort_order).sort((a, b) => a - b)).toEqual(lines.map((_, i) => i + 1));
  });

  test("a delivery in another country ticks them, before the last delivery", async () => {
    const { ticked } = await run({ delivery_name: "N'Djamena" });
    expect(ticked.slice(-5)).toEqual(["Inland Freight", "Final Destination Clearance", "Final Destination Charges", "Delivery at Destination", "Staff Transport Fees"]);
  });

  test("a place nobody can put in a country does not tick them, except on a transit service", async () => {
    expect((await run({ delivery_name: "Behind the market" })).ticked).not.toContain("Final Destination Charges");
    expect((await run({ delivery_name: null })).ticked).not.toContain("Final Destination Charges");
    expect((await run({ delivery_name: null, service_territory: "TRANSIT_HINTERLAND" })).ticked).toContain("Final Destination Charges");
  });

  test("with no Inland Freight on the service, Delivery at Destination stays ticked", async () => {
    expect((await run({}, [C.delivery, C.finalCharges])).ticked).toEqual(["Delivery at Destination"]);
  });

  test("under FOB the charges at origin are the seller's", async () => {
    const { ticked, offered } = await run({ incoterm: "FOB", trade_direction: "IMPORT" }, [C.origin, C.ocean, C.pickup]);
    expect(ticked).toEqual(["Ocean Freight"]);
    expect(offered).toEqual(["Cargo Pick-Up", "Origin Charges"]);
  });
});
