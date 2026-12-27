"use strict";
/**
 * The shipment facts carry both languages beside a record (a costing, a transit
 * order), frozen or live, so a French reader never meets "Weight" and "Marks &
 * numbers" on a French screen. One read of the rows, worded twice.
 *
 * With them goes the part a client reads on the papers they are given (BIL-14):
 * the facts the service's own form opens to clients, and what each paper keeps
 * of it on the day it is issued.
 */
jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() } }));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.repo", () => ({
  dossierFor: jest.fn(),
  fieldSetById: jest.fn(),
  activeFieldSet: jest.fn(),
  fieldsOf: jest.fn(),
  containersFor: jest.fn(),
  carrierNames: jest.fn(),
}));
const repo = require("../../src/modules/operations/shipment_details/shipment_details.repo");
const service = require("../../src/modules/operations/shipment_details/shipment_details.service");

const field = (o) => ({
  group_code: "TRANSPORT", group_label_en: "Air Transport", group_label_fr: "Transport aérien", group_seq: 10, seq: 10,
  data_type: "TEXT", is_active: true, is_required: false, is_client_visible: true, options_json: [], validation_json: {}, ...o,
});
const FIELDS = [
  field({ key: "origin_airport", label_en: "Origin airport", label_fr: "Aéroport de départ", facet_role: "ORIGIN", column_name: "pol" }),
  field({ key: "dest_airport", label_en: "Destination airport", label_fr: "Aéroport d'arrivée", facet_role: "DESTINATION", column_name: "pod", seq: 20 }),
  field({ key: "note", label_en: "Internal note", label_fr: "Note interne", facet_role: "ROUTE_VIA", is_client_visible: false, seq: 30 }),
];

beforeEach(() => {
  jest.clearAllMocks();
  repo.dossierFor.mockResolvedValue({
    dossier_id: "d-1", ref: "OF-1", status: "OPEN", service_type_id: "st-1", service_type_field_set_id: "fs-1",
    service_name_en: "Air Freight Import", service_name_fr: "Fret Aérien Import",
    pol: "Shanghai, China", pod: "Douala, Cameroon", details_json: { note: "Paid by us" }, captures_containers: false,
  });
  repo.fieldSetById.mockResolvedValue({ service_type_field_set_id: "fs-1", version: 1, is_active: true });
  repo.fieldsOf.mockResolvedValue(FIELDS);
});

/** A service whose form nobody has built: neither the file's own version nor a current one. */
const withoutForm = () => repo.fieldSetById.mockResolvedValue(null);

const label = (facets, role) => facets[role].parts ? facets[role].parts[0].label : facets[role].label;

test("asked for both, it words the same rows in English and in French, from one read", async () => {
  const d = await service.forDossier({}, "d-1", { bothLanguages: true });
  expect(label(d.facets, "ORIGIN")).toBe("Origin airport");
  expect(label(d.facets_fr, "ORIGIN")).toBe("Aéroport de départ");
  expect(d.facets_fr.ORIGIN.value).toBe("Shanghai, China");
  expect(d.groups[0].fields.map((x) => x.label)).toContain("Destination airport");
  expect(d.groups_fr[0].fields.map((x) => x.label)).toContain("Aéroport d'arrivée");
  expect(repo.dossierFor).toHaveBeenCalledTimes(1);
  expect(repo.fieldsOf).toHaveBeenCalledTimes(1);
});

test("a screen that names its language gets that one, and nothing beside it", async () => {
  const d = await service.forDossier({}, "d-1", { lang: "fr" });
  expect(label(d.facets, "ORIGIN")).toBe("Aéroport de départ");
  expect(d).not.toHaveProperty("facets_fr");
  expect(d).not.toHaveProperty("groups_fr");
});

test("a file delivered beyond its port says where, on every record's page and in the portal", async () => {
  repo.fieldsOf.mockResolvedValue([...FIELDS, field({ key: "place_delivery", label_en: "Place of Delivery", label_fr: "Lieu de livraison", facet_role: "FINAL_DELIVERY", column_name: "place_delivery", seq: 40 })]);
  const tiles = async (place_delivery) => {
    repo.dossierFor.mockResolvedValue({ ...(await repo.dossierFor()), place_delivery });
    const d = await service.forDossier({}, "d-1", { lang: "fr", clientVisibleOnly: true });
    return d.facet_order.map((role) => [d.facets[role].label, d.facets[role].value]);
  };
  expect(await tiles("Ngaoundéré")).toEqual([["Origine", "Shanghai, China"], ["Destination", "Douala, Cameroon"], ["Livraison", "Ngaoundéré"]]);
  expect(await tiles("Douala, Cameroon")).toEqual([["Origine", "Shanghai, China"], ["Destination", "Douala, Cameroon"]]);
});

test("the client's portal never gets a field kept from it, in either language", async () => {
  const d = await service.forDossier({}, "d-1", { clientVisibleOnly: true, bothLanguages: true });
  expect(JSON.stringify([d.facets, d.facets_fr, d.groups, d.groups_fr])).not.toContain("Paid by us");
});

test("what a document freezes holds both languages", async () => {
  const query = jest.fn().mockResolvedValue({ rows: [{ costing_id: "c-1" }] });
  await service.snapshotOnto({ query }, { table: "costing", id: "c-1", dossierId: "d-1" });
  const frozen = JSON.parse(query.mock.calls[0][1][1]);
  expect(label(frozen.facets, "ORIGIN")).toBe("Origin airport");
  expect(label(frozen.facets_fr, "ORIGIN")).toBe("Aéroport de départ");
  expect(frozen.snapshot_at).toMatch(/^\d{4}-\d\d-\d\dT/);
});

describe("what a client reads of the file (BIL-14)", () => {
  const block = async (over) => (await service.forDossier({}, "d-1", { bothLanguages: true, ...over })).for_client;

  test("the service in both languages, and only the facts its form opens to clients", async () => {
    const said = await block();
    expect(said).toEqual({
      service: { en: "Air Freight Import", fr: "Fret Aérien Import" }, about: "SHIPMENT", boxes: 0,
      facts: [
        { key: "origin_airport", role: "ORIGIN", label: { en: "Origin airport", fr: "Aéroport de départ" }, value: { en: "Shanghai, China", fr: "Shanghai, China" } },
        { key: "dest_airport", role: "DESTINATION", label: { en: "Destination airport", fr: "Aéroport d'arrivée" }, value: { en: "Douala, Cameroon", fr: "Douala, Cameroon" } },
      ],
    });
  });

  test("a company that opens a field of its form puts it on its papers", async () => {
    repo.fieldsOf.mockResolvedValue(FIELDS.map((f) => ({ ...f, is_client_visible: true })));
    const said = await block();
    expect(said.facts.map((f) => [f.role, f.value.en])).toEqual([["ORIGIN", "Shanghai, China"], ["ROUTE_VIA", "Paid by us"], ["DESTINATION", "Douala, Cameroon"]]);
  });

  test("a fact with no role of its own comes along when it is filled in", async () => {
    repo.fieldsOf.mockResolvedValue([
      ...FIELDS,
      field({ key: "place_delivery", label_en: "Place of Delivery", label_fr: "Lieu de livraison", column_name: "place_delivery", seq: 40 }),
      field({ key: "chargeable_weight", label_en: "Chargeable Weight", label_fr: "Poids taxable", seq: 50 }),
    ]);
    repo.dossierFor.mockResolvedValue({ ...(await repo.dossierFor()), place_delivery: "Bonabéri" });
    // An empty one is left out, here the chargeable weight. Neither stands between two places of the route.
    expect((await block()).facts.map((f) => [f.key, f.role, f.label.fr, f.value.fr]).slice(2)).toEqual([["place_delivery", null, "Lieu de livraison", "Bonabéri"]]);
  });

  test("a service without a form gives no block", async () => {
    withoutForm();
    expect(await block()).toBeNull();
  });
});

describe("what a paper keeps the day it is issued", () => {
  const { logger } = require("../../src/config/logger");
  /** A connection inside a transaction, or not; `fails` is the statement that breaks. */
  const connection = ({ open = false, fails = null } = {}) => ({
    getTransactionStatus: () => (open ? "T" : "I"),
    query: jest.fn(async (sql) => {
      if (fails && fails.test(sql)) throw new Error("no such column");
      return { rows: [{ id: "x" }] };
    }),
  });
  const statements = (c) => c.query.mock.calls.map(([sql]) => sql.split(" ").slice(0, 3).join(" "));
  const kept = (c) => JSON.parse(c.query.mock.calls.find(([sql]) => /^UPDATE/.test(sql))[1][1]);

  test.each(["quotation", "invoice", "advance"])("the %s keeps the client's part alone", async (table) => {
    const c = connection();
    await service.snapshotOnto(c, { table, id: "x", dossierId: "d-1" });
    expect(Object.keys(kept(c)).sort()).toEqual(["for_client", "snapshot_at"]);
    expect(c.query.mock.calls[0][0]).toContain(`UPDATE ${table} SET shipment_details_snapshot`);
    expect(c.query.mock.calls[0][0]).toContain("shipment_details_snapshot IS NULL");
  });

  test.each(["costing", "transit_order", "delivery_note"])("the %s, a paper of the operation, keeps everything the file says", async (table) => {
    const c = connection();
    await service.snapshotOnto(c, { table, id: "x", dossierId: "d-1" });
    expect(kept(c)).toMatchObject({ dossier: { ref: "OF-1" }, facets: { ROUTE_VIA: { value: "Paid by us" } } });
    expect(JSON.stringify(kept(c).for_client)).not.toContain("Paid by us");
  });

  test("nothing is written when the client has nothing to read, nor without a file", async () => {
    const c = connection();
    withoutForm();
    expect(await service.snapshotOnto(c, { table: "invoice", id: "x", dossierId: "d-1" })).toBeNull();
    expect(await service.snapshotOnto(c, { table: "invoice", id: "x", dossierId: null })).toBeNull();
    expect(await service.snapshotOnto(c, { table: "quotation", id: "x", source: async () => ({ dossierId: null }) })).toBeNull();
    expect(c.query).not.toHaveBeenCalled();
  });

  test("a quotation with no file yet keeps what its request says", async () => {
    const c = connection();
    const asked = { about: "SHIPMENT", facts: [], for_client: { service: { en: "Air Freight Import", fr: "Fret Aérien Import" }, about: "SHIPMENT", facts: [] } };
    await service.snapshotOnto(c, { table: "quotation", id: "x", source: async () => ({ details: asked }) });
    expect(kept(c).for_client).toEqual(asked.for_client);
    expect(repo.dossierFor).not.toHaveBeenCalled();
  });

  test("a file that cannot be read stops no invoice: the step alone is undone", async () => {
    const c = connection({ open: true, fails: /^UPDATE/ });
    await expect(service.snapshotOnto(c, { table: "invoice", id: "x", dossierId: "d-1" })).resolves.toBeNull();
    expect(statements(c).filter((sql) => !/^UPDATE/.test(sql))).toEqual(["SAVEPOINT praxis_step", "ROLLBACK TO SAVEPOINT"]);
    const broken = async () => { throw new Error("the request is gone"); };
    await expect(service.snapshotOnto(connection(), { table: "quotation", id: "x", source: broken })).resolves.toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
