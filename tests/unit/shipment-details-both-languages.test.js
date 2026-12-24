"use strict";
/**
 * The shipment facts carry both languages beside a record (a costing, a transit
 * order), frozen or live, so a French reader never meets "Weight" and "Marks &
 * numbers" on a French screen. One read of the rows, worded twice.
 */
jest.mock("../../src/modules/operations/shipment_details/shipment_details.repo", () => ({
  dossierFor: jest.fn(),
  fieldSetById: jest.fn(),
  activeFieldSet: jest.fn(),
  fieldsOf: jest.fn(),
  containersFor: jest.fn(),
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
