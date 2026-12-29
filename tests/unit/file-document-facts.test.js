"use strict";
/**
 * What the two papers of an operations file are given to print
 * (transit_order.document.js, delivery_note.document.js, _shared/file-facts.js).
 *
 *   1. An issued paper prints the facts it froze, never the file as it is today.
 *   2. Every fact comes with the name the file's own form gives it.
 *   3. What a signature covers (canonical.js) keeps its shape: the number, the
 *      party, the places and the lines. Nothing that only prints is mixed in.
 *   4. A weight somebody typed is added up only when it can be read one way.
 */
jest.mock("../../src/modules/operations/shipment_details/shipment_details.service", () => ({ forDossier: jest.fn() }));
const mockProgress = jest.fn();
const mockContainerised = jest.fn();
jest.mock("../../src/modules/operations/delivery_note/delivery_note.repo", () => ({
  listLines: jest.fn(async () => [{ label: "Cartons", qty: "120", gross_weight_kg: "2400", marks: "120*PKG" }]),
  listContainers: jest.fn(async () => [
    { container_no: "EXLU1234567", seal_no: "SL1", type_code: "FT40HC", type_extra: { marks_token: "40'HC" }, qty: null, gross_weight_kg: "0.000", redelivery_reason: null },
    { container_no: null, seal_no: null, type_code: "FT20", type_extra: { size: "20" }, qty: 2, gross_weight_kg: null, redelivery_reason: null },
  ]),
  progressForDossier: (...a) => mockProgress(...a),
  sequenceOnDossier: jest.fn(async () => ({ sequence: 1, ofNotes: 2 })),
  capturesContainers: (...a) => mockContainerised(...a),
}));

const shipment = require("../../src/modules/operations/shipment_details/shipment_details.service");
const facts = require("../../src/modules/operations/_shared/file-facts");
const orders = require("../../src/modules/operations/transit_order/transit_order.document");
const notes = require("../../src/modules/operations/delivery_note/delivery_note.document");
const rules = require("../../src/modules/operations/transit_order/transit_order.rules");
const canonical = require("../../src/services/signatures/canonical");

const facet = (value, ...labels) => ({ value, parts: labels.map((label, i) => ({ key: `k${i}`, label, value })) });
const SEA = {
  facets: { CONVEYANCE: facet("Exemple Star / 128W", "Vessel", "Voyage No"), TRANSPORT_REF: facet("EXLBL1", "Bill of Lading"), ORIGIN: facet("Antwerp"), DESTINATION: facet("Douala") },
  facets_fr: { CONVEYANCE: facet("Exemple Star / 128W", "Navire", "Voyage"), TRANSPORT_REF: facet("EXLBL1", "Connaissement (BL)") },
};

beforeEach(() => {
  shipment.forDossier.mockReset();
  mockProgress.mockReset().mockResolvedValue({ units: [], lines: [] });
  mockContainerised.mockReset().mockResolvedValue(true);
});

describe("the facts of the file, with their own names", () => {
  test("one field gives its label; several give each one's, short when the label says how", () => {
    const f = facts.reader({
      facets: { ...SEA.facets, TRANSPORT_REF: facet("057-1 / 88", "Master Air Waybill (MAWB)", "House Air Waybill (HAWB)") },
      facets_fr: { TRANSPORT_REF: facet("057-1 / 88", "LTA mère (MAWB)", "LTA fille (HAWB)") },
    });
    expect(f.label("CONVEYANCE")).toEqual({ en: "Vessel / Voyage No", fr: "Vessel / Voyage No" });
    expect(f.label("TRANSPORT_REF")).toEqual({ en: "MAWB / HAWB", fr: "MAWB / HAWB" });
    // A single field keeps its whole label.
    expect(facts.reader(SEA).label("TRANSPORT_REF")).toEqual({ en: "Bill of Lading", fr: "Connaissement (BL)" });
    expect(f.label("PORT")).toBeNull();
    expect(f.value("PORT")).toBeNull();
  });

  test("an issued paper prints what it froze; the file is not read", async () => {
    const f = await facts.forDocument({}, { snapshot: SEA, dossierId: "d1", issued: true });
    expect(f.value("CONVEYANCE")).toBe("Exemple Star / 128W");
    expect(shipment.forDossier).not.toHaveBeenCalled();
  });

  test("a draft reads the file once, in both languages", async () => {
    shipment.forDossier.mockResolvedValue(SEA);
    const f = await facts.forDocument({}, { dossierId: "d1" });
    expect(f.label("CONVEYANCE")).toEqual({ en: "Vessel / Voyage No", fr: "Navire / Voyage" });
    expect(shipment.forDossier.mock.calls).toEqual([[{}, "d1", { bothLanguages: true }]]);
  });

  test("the block a client reads: live on a draft, frozen on an issued paper, none on one issued before it kept any", async () => {
    const FOR_CLIENT = {
      service: { en: "Sea Freight Import", fr: "Fret maritime import" }, about: "SHIPMENT",
      facts: [{ key: "pol", role: "ORIGIN", label: { en: "Port of Loading", fr: "Port de chargement" }, value: { en: "Antwerp", fr: "Anvers" } }],
    };
    shipment.forDossier.mockResolvedValue({ ...SEA, for_client: FOR_CLIENT });
    expect((await facts.forDocument({}, { dossierId: "d1" })).shipment).toBe(FOR_CLIENT);
    // The costing, transit order and delivery note freeze all of the file; the others only the client's part.
    expect((await facts.forDocument({}, { snapshot: { ...SEA, for_client: FOR_CLIENT }, issued: true })).shipment).toBe(FOR_CLIENT);
    const billed = await facts.forDocument({}, { snapshot: { for_client: FOR_CLIENT }, issued: true });
    expect(billed.shipment).toBe(FOR_CLIENT);
    // Its header still finds a fact by its role, in the list it kept.
    expect([billed.value("ORIGIN"), billed.value("CONVEYANCE")]).toEqual(["Antwerp", null]);
    expect([billed.label("ORIGIN"), billed.label("CONVEYANCE")]).toEqual([{ en: "Port of Loading", fr: "Port de chargement" }, null]);
    // Issued before: no block, and its header still finds the transport document.
    const before = await facts.forDocument({}, { dossierId: "d1", issued: true });
    expect(before.shipment).toBeNull();
    expect(before.value("TRANSPORT_REF")).toBe("EXLBL1");
    expect((await facts.forDocument({}, { snapshot: SEA, issued: true })).shipment).toBeNull();
  });

  test("a draft whose service lost its form still prints, without the shipment", async () => {
    shipment.forDossier.mockRejectedValue(new Error("no form"));
    const f = await facts.forDocument({}, { dossierId: "d1" });
    expect(f.value("CONVEYANCE")).toBeNull();
    expect(f.label("CONVEYANCE")).toBeNull();
    expect(f.shipment).toBeNull();
  });
});

describe("the transit order", () => {
  const row = (over = {}) => ({
    transit_order_id: "t1", dossier_id: "d1", ot_number: "OT-2026-0001", status: "ISSUED", created_at: "2026-07-20", issued_at: "2026-07-27",
    customs_regime: "IM4", declared_currency: "EUR", declared_fx_to_xaf: "655.957", declared_value: "47250", submitted_docs: ["INVOICE"],
    shipment_details_snapshot: SEA, client_name: "Exemple Trading SARL", client_address: "Bonabéri", client_city: "Douala", client_niu: "P0123", dossier_ref: "SFI-1", ...over,
  });
  const lines = [
    { label: "Cement", packages: "960", weight: "48 000 KG", value_amount: "28500", hs_code: "2523.29", marks: null },
    { label: "Bulk clinker", packages: "0", weight: "2 400 kg", value_amount: null },
  ];
  const library = [
    { code: "IM4", name_fr: "Mise à la consommation", name_en: "Home Use", extra: { camcis: "IMP" }, is_active: true },
    { code: "IM9", name_fr: "Autres régimes d'importation", name_en: "Other Import Procedures", is_active: true },
    { code: "EX2", name_fr: "Exportation temporaire", name_en: "Temporary Export", is_active: false },
  ];
  const client = (r, ls = lines) => ({ query: async (sql) => ({ rows: /FROM dictionary_ref/.test(sql) ? library : /FROM transit_order_line/.test(sql) ? ls : [r] }) });

  test("prints the file's own words, the totals and every choice", async () => {
    const { data } = await orders.data(client(row()), "t1");
    expect(data).toMatchObject({
      number: "OT-2026-0001", date: "2026-07-27", conveyance: "Exemple Star / 128W", conveyance_label: { en: "Vessel / Voyage No", fr: "Navire / Voyage" },
      transport_ref: "EXLBL1", packages_total: 960, declared_value: 47250, currency: "EUR",
      client_lines: ["Bonabéri, Douala", "NIU P0123"],
    });
    expect(data.gross_weight.replace(/\s/g, " ")).toBe("50 400 KG");
    expect(Math.round(data.declared_value_xaf)).toBe(30993968);
    // The regime asked for, named by the company's own list (FIL-01), and no other.
    expect(data.regime_code).toBe("IM4");
    expect(data.regime_words).toEqual({ camcis: "IMP", fr: "Mise à la consommation", en: "Home Use" });
    expect(data).not.toHaveProperty("regimes");
    expect(data.documents.filter((d) => d.on).map((d) => d.code)).toEqual(["INVOICE"]);
    // Bulk has no packages and no price: empty cells, never a zero to sign for.
    expect(data.lines[1]).toMatchObject({ packages: "", value_amount: null, hs_code: null, marks: "" });
  });

  test("a paper of another kind goes by the name it was given (TRO-06)", async () => {
    const { data } = await orders.data(client(row({ submitted_docs: [{ code: "INVOICE" }, { code: "OTHER", note: "Fumigation certificate" }] })), "t1");
    expect(data.documents.filter((d) => d.on).map((d) => [d.code, d.name])).toEqual([["INVOICE", null], ["OTHER", "Fumigation certificate"]]);
    // As many as were named, each of them printed (TO-1).
    const several = await orders.data(client(row({ submitted_docs: [{ code: "OTHER", note: "Fumigation certificate" }, { code: "OTHER", note: "Health certificate" }] })), "t1");
    expect(several.data.documents.filter((d) => d.on).map((d) => d.name)).toEqual(["Fumigation certificate", "Health certificate"]);
    // Kept as a bare code, as an order written before the name was asked for.
    const before = await orders.data(client(row({ submitted_docs: ["INVOICE", "OTHER"] })), "t1");
    expect(before.data.documents.find((d) => d.code === "OTHER")).toMatchObject({ on: true, name: null });
  });

  test("a draft has no number, and francs need no equivalent", async () => {
    const { data } = await orders.data(client(row({ ot_number: null, status: "DRAFT", issued_at: null, declared_currency: "XAF" })), "t1");
    expect(data.number).toBeNull();
    expect(data.date).toBe("2026-07-20");
    expect(data.declared_value_xaf).toBeNull();
  });

  test("what the client signs is the whole page, and their card changing later is no change to it (SIG-02)", async () => {
    const made = async (over) => (await orders.data(client(row({ client_id: "c1", ...over })), "t1")).data;
    const data = await made();
    const moved = await made({ client_address: "Moved to Bali", client_niu: "P9999" });
    // Signed today, the address the page prints is part of what was signed.
    const { payload, hash, version } = canonical.build("TRANSIT_ORDER", data);
    expect(canonical.build("TRANSIT_ORDER", moved).hash).not.toBe(hash);
    // Signed already, the client may move: the order still says what was signed.
    const signed = { doc_type: "TRANSIT_ORDER", payload_version: version, content_payload: payload, content_hash: hash };
    expect(canonical.stands(signed, moved)).toBe(true);
    // Another client, or another word of the order's own, is a change.
    expect(canonical.stands(signed, await made({ client_id: "c2", client_name: "Exemple Express" }))).toBe(false);
    expect(canonical.stands(signed, await made({ instructions: "Deliver at night" }))).toBe(false);
    expect(data.party).toEqual({ name: "Exemple Trading SARL", lines: [] });
    expect(data.vehicle).toBe("Exemple Star / 128W");
  });

  test("no order, no document", async () => {
    expect(await orders.data({ query: async () => ({ rows: [] }) }, "nope")).toBeNull();
  });
});

describe("the delivery note", () => {
  const row = (over = {}) => ({
    delivery_note_id: "n1", dossier_id: "d1", doc_number: "BL-2026-0001", status: "ISSUED", created_at: "2026-07-20", issued_at: "2026-07-27", delivery_date: "2026-07-28",
    consignee: "Site de Bonabéri", client_name: "Exemple Trading SARL", address: "Zone industrielle", city_zone: "Douala", contact_person: "Mme Ngo", phone: "+237 6",
    reservations: "One carton wet", shipment_details_snapshot: SEA, dossier_ref: "SFI-1", ...over,
  });
  const client = (r) => ({ query: async () => ({ rows: r ? [r] : [] }) });

  test("prints where it goes, the boxes with their type, and the file's own words", async () => {
    const { data } = await notes.data(client(row()), "n1");
    expect(data).toMatchObject({
      number: "BL-2026-0001", issued_date: "2026-07-27", containerised: true,
      party: { name: "Site de Bonabéri", lines: ["Zone industrielle", "Douala", "Mme Ngo", "+237 6"] },
      client_name: "Exemple Trading SARL", transport_ref: "EXLBL1", transport_ref_label: { en: "Bill of Lading", fr: "Connaissement (BL)" },
      lines: [{ label: "Cartons", qty: 120, gross_weight_kg: 2400, marks: "120*PKG" }],
      // The type as Marks & Numbers says it, and no weight nobody took.
      containers: [
        { container_no: "EXLU1234567", container_type: "40'HC", qty: 1, gross_weight_kg: null },
        { container_no: null, container_type: "20'DC", qty: 2, gross_weight_kg: null },
      ],
    });
  });

  test("the client's reservations stay out of what our signature covers", async () => {
    const { data } = await notes.data(client(row()), "n1");
    expect(data.reservations).toBe("One carton wet");
    expect(data).not.toHaveProperty("reserves");
  });

  test("a note whose position cannot be worked out prints as a note of packages", async () => {
    mockProgress.mockRejectedValue(new Error("rollup down"));
    const { data } = await notes.data(client(row()), "n1");
    expect(data).toMatchObject({ position: null, containerised: false, number: "BL-2026-0001" });
  });

  test("a draft has no number; no note, no document", async () => {
    expect((await notes.data(client(row({ doc_number: null, issued_at: null })), "n1")).data).toMatchObject({ number: null, issued_date: null });
    expect(await notes.data(client(null), "nope")).toBeNull();
  });
});

describe("the weight of the whole order", () => {
  const total = (...w) => { const t = rules.totalWeight(w.map((weight) => ({ weight }))); return t && t.replace(/\s/g, " "); };

  test("adds up what every line says in one unit", () => {
    expect(total("48 000 KG", "2 400 kg")).toBe("50 400 KG");
    expect(total("2,4 t", "0,6 t")).toBe("3 t");
    expect(total("12.5 kg")).toBe("12,5 kg");
  });

  test("says nothing rather than guess", () => {
    expect(total("48 000 KG", "")).toBeNull();        // one line without a weight
    expect(total("48 000 KG", "2,4 t")).toBeNull();   // two units
    expect(total("1.250 kg")).toBeNull();             // a ton and a quarter, or a kilo and a quarter
    expect(total("1,250.50 kg")).toBeNull();
    expect(total("about 3 t")).toBeNull();
    expect(total("3000")).toBeNull();                 // no unit
    expect(rules.totalWeight([])).toBeNull();
  });
});
