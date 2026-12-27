"use strict";
/**
 * The papers made before the file exists (BIL-14; the owner, 26/12/2026): a
 * quotation, and the costing priced for a request, say of its shipment what the
 * file it will open says, on every service, by the same rules.
 *
 *   1. AS THE FILE: the form's own names and order, what Sales answered and what
 *      the client said.
 *   2. THE CLIENT'S TWO ENDS stand where the service's form asks for them: a
 *      town at the end of a corridor is not its port of entry.
 *   3. WHAT ONLY A REQUEST KNOWS: the size of its packages, where goods are to be
 *      stored and for how long, goods nobody has named yet.
 *   4. A box closed to clients stays closed; what they said themselves is theirs.
 *   5. It never stops a paper.
 */
jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() } }));

const { logger } = require("../../src/config/logger");
const paper = require("../../src/modules/sales/quote_request/quote_request.paper");
const kit = require("../../src/services/documents/templates/kit");
const TPL = require("../../src/services/documents/templates/costing-document");
const canonical = require("../../src/services/signatures/canonical");
const { serviceForms } = require("../helpers/service-forms");

const LINE = "00000000-0000-4000-8000-000000000001";
/** The database as far as a request reads it: its service's form, a carrier's name, and no place in the catalogue. */
const database = (service, { form = serviceForms()[service], places = [], fails = false, open = false } = {}) => ({
  getTransactionStatus: () => (open ? "T" : "I"),
  query: jest.fn(async (sql) => {
    if (fails && /FROM service_type_field/.test(sql)) throw new Error("the form cannot be read");
    if (/FROM service_type_field_set/.test(sql)) return { rows: form ? [{ service_type_field_set_id: "fs-1" }] : [] };
    if (/FROM service_type_field f/.test(sql)) return { rows: form || [] };
    if (/FROM rate_provider/.test(sql)) return { rows: [{ rate_provider_id: LINE, name: "Exemple Line" }] };
    return { rows: places };
  }),
});

const FT40HC = { ref_id: "ct-1", qty: 2, code: "FT40HC", en: "40' HC", fr: "40' HC", extra: { size: "40HC", family: "DRY", marks_token: "40'HC" } };
/** What quote_request.facts.load reads of a request the website sent. */
const request = (over = {}) => ({
  quote_request_id: "q-1", public_ref: "DEMO-SQ-2026-0001", company_name: "Example Trading",
  service_type_id: "st-1", service_en: "Sea Freight Import", service_fr: "Fret Maritime Import", service_mode: "SEA", service_shape: "ROUTE", captures_containers: true,
  origin_location: "Marseille, France", destination_location: "Douala, Cameroon", collection_location: null, delivery_location: null,
  incoterm: "CIF", cargo_description: "Spare parts", estimated_weight: "54000", package_count: 4, volume_cbm: "67.5",
  package_sizes: [{ qty: 4, length_cm: 120, width_cm: 80, height_cm: 100 }], containers: [FT40HC], file_details: null, quote_routing: { card: "SEA" }, ...over,
});
const ROAD = { service_en: "Inland Transportation", service_fr: "Transport Terrestre", service_mode: "ROAD", incoterm: null, containers: [], package_sizes: [] };
const read = async (service, over, db) => paper.shipment(database(service, db), request(over));
const inWords = (facts, lang = "en") => facts.map((f) => `${f.label[lang]}: ${f.value[lang]}`);
const client = async (service, over, lang, db) => inWords((await read(service, over, db)).for_client.facts, lang);

beforeEach(() => jest.clearAllMocks());

describe("a request, read as the file it will open", () => {
  test("what the client said, under the names of the service's own form", async () => {
    const said = await read("SEA_FREIGHT_IMPORT");
    expect(said).toMatchObject({ about: "SHIPMENT", for_client: { about: "SHIPMENT", service: { en: "Sea Freight Import", fr: "Fret Maritime Import" } } });
    expect(inWords(said.for_client.facts)).toEqual([
      "Port of Loading (POL): Marseille, France", "Port of Discharge (POD): Douala, Cameroon", "Incoterm: CIF (Cost, Insurance and Freight)",
      "Commodity: Spare parts", "Weight: 54,000 kg", "Volume: 67.5 m³", "Packages: 4 of 120 × 80 × 100 cm", "Marks & Numbers: 02*40'HC",
    ]);
    expect(inWords(said.for_client.facts, "fr").map((s) => s.replace(/\s/g, " "))).toEqual([
      "Port de chargement (POL): Marseille, France", "Port de déchargement (POD): Douala, Cameroon", "Incoterm: CIF (Coût, assurance et fret)",
      "Marchandise: Spare parts", "Poids: 54 000 kg", "Volume: 67,5 m³", "Colis: 4 de 120 × 80 × 100 cm", "Marques & numéros: 02*40'HC",
    ]);
  });

  test("what Sales answered on that form, a carrier by its name", async () => {
    const file_details = { shipping_line: LINE, vessel_name: "Exemple Star", voyage_no: "128W", eta: "2027-01-14", commodity: "Machine parts", customs_regime: "IM4", gross_weight: "12", weight_unit: "TON" };
    expect(await client("SEA_FREIGHT_IMPORT", { file_details, estimated_weight: null })).toEqual([
      "Carrier: Exemple Line", "Vessel / Voyage No: Exemple Star / 128W",
      "Port of Loading (POL): Marseille, France", "Port of Discharge (POD): Douala, Cameroon", "ETA: 2027-01-14", "Incoterm: CIF (Cost, Insurance and Freight)",
      "Commodity: Machine parts", "Detailed Description: Spare parts", "Weight: 12 t", "Volume: 67.5 m³", "Packages: 4 of 120 × 80 × 100 cm", "Marks & Numbers: 02*40'HC",
      "Customs Regime: IM4 (Home Use)",
    ]);
  });

  test("a linked port by its own name, and an air request marked by its packages", async () => {
    const air = { service_mode: "AIR", captures_containers: false, containers: [], origin_location: "paris", origin_place: "Paris Charles de Gaulle", origin_place_id: "p-1", incoterm: "TBD" };
    const said = await client("AIR_FREIGHT_IMPORT", air);
    expect(said[0]).toBe("Origin Airport: Paris Charles de Gaulle");
    expect(said).toContain("Marks & Numbers: 04*PKG");
    // "Not sure yet" is no term, and the town the website sent gave way to the airport.
    expect(said.filter((s) => /Incoterm|paris$/.test(s))).toEqual([]);
  });
});

describe("the two ends of the journey", () => {
  test("a corridor: the town the client named is its final destination, and its port of entry is not known yet", async () => {
    const corridor = { ...ROAD, service_en: "Hinterland Transit", destination_location: "N'Djamena, Chad" };
    expect((await client("HINTERLAND_TRANSIT", corridor)).slice(0, 2)).toEqual(["Port of Loading (POL): Marseille, France", "Final Destination: N'Djamena, Chad"]);
    // An address in that town completes it, and is not said twice.
    const address = async (delivery_location) => (await client("HINTERLAND_TRANSIT", { ...corridor, delivery_location })).find((s) => s.startsWith("Final Destination"));
    expect(await address("Quartier Farcha")).toBe("Final Destination: N'Djamena, Chad, Quartier Farcha");
    expect(await address("Quartier Farcha, N'Djamena, Chad")).toBe("Final Destination: Quartier Farcha, N'Djamena, Chad");
  });

  test("a haul: where the truck loads and where it delivers", async () => {
    expect((await client("INLAND_TRANSPORTATION", { ...ROAD, origin_location: "Douala", destination_location: "Bafoussam" })).slice(0, 2))
      .toEqual(["Place of Collection: Douala", "Place of Delivery: Bafoussam"]);
  });

  test("Sales answered the form: every place stands where they put it", async () => {
    const file_details = { entry_port: "Douala, Cameroon", final_destination: "Moundou, Chad" };
    expect((await client("HINTERLAND_TRANSIT", { ...ROAD, destination_location: "Douala, Cameroon", delivery_location: "Moundou, Chad", file_details })).slice(0, 3))
      .toEqual(["Port of Loading (POL): Marseille, France", "Port of Entry: Douala, Cameroon", "Final Destination: Moundou, Chad"]);
  });
});

describe("what only a request knows", () => {
  const STORAGE = { ...ROAD, service_en: "Warehousing", service_fr: "Entreposage", service_mode: "STORAGE", service_shape: "STORAGE", captures_containers: false, origin_location: null, destination_location: null, quote_routing: { card: "STORAGE" } };

  test("storage: where, for how long, and what", async () => {
    const stored = { ...STORAGE, warehouse_location: "Bonabéri, Douala", warehouse_duration: "DAYS_15_TO_30", cargo_description: "Household appliances" };
    const said = await read("WAREHOUSING", stored);
    expect(said.about).toBe("STORAGE");
    expect(inWords(said.for_client.facts)).toEqual([
      "Warehouse: Bonabéri, Douala", "Duration: Two weeks to a month", "Goods: Household appliances", "Packages: 4", "Weight: 54,000 kg", "Volume: 67.5 m³", "Marks & Numbers: 04*PKG",
    ]);
    expect(inWords(said.for_client.facts, "fr").slice(0, 2)).toEqual(["Entrepôt: Bonabéri, Douala", "Durée: De deux semaines à un mois"]);
    // Sales named the hall: that stays.
    expect((await client("WAREHOUSING", { ...stored, file_details: { warehouse_location: "Hall B" } }))[0]).toBe("Warehouse: Hall B");
  });

  test("a length of time nobody has settled is not one", async () => {
    expect(paper.DURATION.map((d) => d.value)).toEqual(["LESS_THAN_7_DAYS", "DAYS_7_TO_14", "DAYS_15_TO_30", "OVER_30_DAYS"]);
    for (const warehouse_duration of ["UNKNOWN", null, "whatever"]) {
      expect((await client("WAREHOUSING", { ...STORAGE, warehouse_duration })).filter((s) => s.startsWith("Duration"))).toEqual([]);
    }
  });

  test("goods told in one line are named once; told at length, the first line names them and the rest describes them", async () => {
    const goods = async (cargo_description) => (await client("SEA_FREIGHT_IMPORT", { cargo_description })).filter((s) => /^(Commodity|Detailed)/.test(s));
    expect(await goods(" Spare parts ")).toEqual(["Commodity: Spare parts"]);
    expect(await goods("Two generators\nNew, in wooden crates")).toEqual(["Commodity: Two generators", "Detailed Description: Two generators\nNew, in wooden crates"]);
  });

  test("a mandate: what the client wrote is its scope", async () => {
    const mandate = { ...ROAD, service_en: "Business Representation", service_mode: "OTHER", service_shape: "NONE", captures_containers: false, origin_location: null, destination_location: null, estimated_weight: null, package_count: null, volume_cbm: null, quote_routing: null };
    const said = await read("BUSINESS_REPRESENTATION", { ...mandate, cargo_description: "Represent us before the port" });
    expect([said.about, ...inWords(said.for_client.facts)]).toEqual(["SERVICE", "Scope of Mandate: Represent us before the port"]);
    // Sales wrote it with the client since: theirs is the scope, and there are no goods to name.
    expect(await client("BUSINESS_REPRESENTATION", { ...mandate, cargo_description: "Represent us", file_details: { scope_summary: "Agency at the port" } }))
      .toEqual(["Scope of Mandate: Agency at the port"]);
  });
});

describe("what the client may read of it", () => {
  test("a box the company closed stays closed, whoever filled it in", async () => {
    const form = serviceForms().SEA_FREIGHT_IMPORT.map((f) => ({ ...f, is_client_visible: !["gross_weight", "commodity"].includes(f.key) }));
    const said = await read("SEA_FREIGHT_IMPORT", {}, { form });
    expect(inWords(said.facts)).toEqual(expect.arrayContaining(["Commodity: Spare parts", "Weight: 54,000 kg"]));
    expect(inWords(said.for_client.facts).filter((s) => /Commodity|Weight|Spare/.test(s))).toEqual([]);
  });

  test("what they said that the form never asks is theirs", async () => {
    const customs = { ...ROAD, service_en: "Customs Brokerage", service_mode: "CUSTOMS", cargo_description: "Glassware" };
    const said = await read("CUSTOMS_BROKERAGE", customs);
    expect(said.about).toBe("CUSTOMS");
    expect(inWords(said.for_client.facts)).toEqual([
      "Commodity: Glassware", "Weight: 54,000 kg", "Packages: 4", "Marks & Numbers: 04*PKG", "Origin: Marseille, France", "Destination: Douala, Cameroon", "Volume: 67.5 m³",
    ]);
  });

  test("a service nobody has built a form for, and a request with no service yet", async () => {
    const said = ["Origin: Marseille, France", "Destination: Douala, Cameroon", "Incoterm: CIF (Cost, Insurance and Freight)", "Commodity: Spare parts", "Weight: 54,000 kg", "Volume: 67.5 m³", "Packages: 4 of 120 × 80 × 100 cm", "Marks & Numbers: 02*40'HC"];
    expect(await client("NONE", {}, "en", { form: null })).toEqual(said);
    const unsorted = await read("NONE", { service_type_id: null, service_en: null, service_fr: null, service_mode: null, service_shape: null, service_category: "SEA_FREIGHT", captures_containers: null }, { form: null });
    expect([unsorted.about, unsorted.for_client.service.en, ...inWords(unsorted.for_client.facts)]).toEqual(["SHIPMENT", "SEA_FREIGHT", ...said]);
  });
});

describe("it never stops a paper", () => {
  test("a form that cannot be read costs the block and nothing else", async () => {
    const db = database("SEA_FREIGHT_IMPORT", { fails: true, open: true });
    await expect(paper.shipment(db, request())).resolves.toBeNull();
    expect(db.query.mock.calls.map(([sql]) => sql).filter((sql) => /SAVEPOINT/.test(sql))).toEqual(["SAVEPOINT praxis_step", "ROLLBACK TO SAVEPOINT praxis_step"]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  test("no request, no block, and nothing is read", async () => {
    const db = database("SEA_FREIGHT_IMPORT");
    await expect(paper.shipment(db, null)).resolves.toBeNull();
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe("the print of a costing priced on a request (E2E-24)", () => {
  const REQUEST = request({ delivery_location: "Zone industrielle, Bassa" });
  const data = async () => ({
    number: "551782cc", draft: true, date: "2026-12-22", status: { en: "Draft", fr: "Brouillon" }, currency: "XAF", exchange_rate: 1,
    party: { name: "—", lines: [] }, client_block: { name: "Example Trading", phone: "+237 600 000 000", attn: "Jean Exemple" }, client: "Example Trading",
    request_ref: REQUEST.public_ref, service: { en: REQUEST.service_en, fr: REQUEST.service_fr }, shipment: await paper.shipment(database("SEA_FREIGHT_IMPORT"), REQUEST),
    lines: [{ label: "Ocean Freight", qty: 1, unit: 100000, amount: 100000 }],
    totals: { total_ht: 100000, vat_total: 0, total_ttc: 100000, disbursement_total: 0, upstream_vat_total: 0 }, seals: [],
  });
  const text = async (language) => TPL.build(await data(), kit.mergeCfg({}, { language }), { name: "Demo Freight" }, null)
    .replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

  test.each([["en", "Draft", "Request"], ["fr", "Brouillon", "Demande"]])("%s: the client, the request, the shipment, and Draft for a number", async (language, draft, asked) => {
    const page = await text(language);
    for (const said of ["Example Trading", `${asked} DEMO-SQ-2026-0001`, "Marseille, France", "Zone industrielle, Bassa", "02*40'HC", "× 80 × 100 cm", draft]) expect(page).toContain(said);
    // Never a piece of an id, nor a dash for a client.
    expect(page).not.toContain("551782cc");
    expect(page).not.toContain("—");
  });

  test("none of it is inside what a seal covers", async () => {
    const said = await data();
    expect(canonical.hash("COSTING", { ...said, draft: false, client_block: null, client: "", request_ref: null, shipment: null, service: null })).toBe(canonical.hash("COSTING", said));
  });
});
