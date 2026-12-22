"use strict";
/**
 * Suggest Charges on a sheet priced for a REQUEST (end-to-end test of
 * 17/12/2026):
 *   E2E-18  it reads the containers the request asks for, so per-container
 *           charges get their quantities (before, a request had none);
 *   E2E-20  the core list follows the request's scope: on an FCA air import
 *           Cargo Pick-Up and Cargo Survey are not ticked, Air Freight and
 *           Customs Clearance are.
 */

const mockRepo = {
  requestForCosting: jest.fn(),
  dossierForCosting: jest.fn(),
  tieredItems: jest.fn(),
  containerTypesOnFile: jest.fn(async () => []),
  containerTypesOnRequest: jest.fn(),
  ratesForItems: jest.fn(async () => new Map()),
};
jest.mock("../../src/modules/costing/costing/costing.repo", () => mockRepo);
jest.mock("../../src/modules/master/currency/currency.service", () => ({ rateOn: jest.fn(async () => null) }));

const suggest = require("../../src/modules/costing/costing/costing.suggest");
const salesVat = require("../../src/shared/finance/sales-vat");

const item = (id, category, label_en, tier, sort_order) => ({
  dictionary_item_id: id, code: `#${id}`, category, label_en, label_fr: label_en, tier, sort_order,
  is_disbursement: false, sibling_group: null, direction: null,
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(salesVat, "companySalesVat").mockResolvedValue({ charged: true, regime: null, tax_code_id: null, code: null, rate_percent: null });
  mockRepo.requestForCosting.mockResolvedValue({
    quote_request_id: "Q1", lead_id: "L1", client_id: null, entity_id: "E1",
    service_type_id: "ST-AIR-IMP", service_territory: "INTERNATIONAL_IMPORT",
    incoterm: "FCA", trade_direction: null, service_scope: null,
    collection_location: null, delivery_location: null,
  });
  mockRepo.tieredItems.mockResolvedValue([
    item("1", "TRUCKING", "Cargo Pick-Up", "BASIC", 1),
    item("2", "SURVEY", "Cargo Survey", "BASIC", 2),
    item("3", "DOCUMENTATION", "Documentation Fee", "BASIC", 3),
    item("4", "AIR_FREIGHT", "Air Freight", "ADVANCED", 4),
    item("5", "DECLARATION", "Customs Clearance", "ADVANCED", 5),
  ]);
  mockRepo.containerTypesOnRequest.mockResolvedValue([
    { container_type_ref_id: "CT40HC", qty: 2, seq: 1, container_type_code: "40HC", container_type_en: "40' High Cube", container_type_fr: "40' High Cube" },
  ]);
});

const linesIn = (out, tier) => (out.bands.find((b) => b.tier === tier) || { lines: [] }).lines.map((l) => l.label_en);

test("E2E-20: the core list follows the FCA import's scope", async () => {
  const out = await suggest.build({}, { dossierId: null, quoteRequestId: "Q1" });
  expect(linesIn(out, "BASIC")).toEqual(expect.arrayContaining(["Documentation Fee", "Air Freight", "Customs Clearance"]));
  expect(linesIn(out, "BASIC")).not.toEqual(expect.arrayContaining(["Cargo Pick-Up"]));
  expect(linesIn(out, "BASIC")).not.toEqual(expect.arrayContaining(["Cargo Survey"]));
  expect(linesIn(out, "ADVANCED")).toEqual(expect.arrayContaining(["Cargo Pick-Up", "Cargo Survey"]));
  const pickup = out.bands.flatMap((b) => b.lines).find((l) => l.label_en === "Cargo Pick-Up");
  expect(pickup.scope_moved).toBe("OUT_OF_SCOPE");
  expect(pickup.scope_note_en).toMatch(/^Not ticked: the request does not include/);
  expect(out.file.scope).toMatchObject({ origin_pickup: false, main_carriage: true, import_clearance: true });
});

test("E2E-18: a request's containers are read for its sheet", async () => {
  const out = await suggest.build({}, { dossierId: null, quoteRequestId: "Q1" });
  expect(mockRepo.containerTypesOnRequest).toHaveBeenCalledWith({}, "Q1");
  expect(mockRepo.containerTypesOnFile).not.toHaveBeenCalled();
  expect(out.file.containers).toEqual([expect.objectContaining({ container_type_ref_id: "CT40HC", qty: 2 })]);
});

test("a request that does not say its scope changes nothing", async () => {
  mockRepo.requestForCosting.mockResolvedValueOnce({
    quote_request_id: "Q1", lead_id: "L1", entity_id: "E1", service_type_id: "ST-AIR-IMP", incoterm: null,
  });
  const out = await suggest.build({}, { dossierId: null, quoteRequestId: "Q1" });
  expect(linesIn(out, "BASIC")).toEqual(["Cargo Pick-Up", "Cargo Survey", "Documentation Fee"]);
  expect(out.file.scope).toBeNull();
});
