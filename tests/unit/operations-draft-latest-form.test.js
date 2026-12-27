"use strict";
/**
 * A file not created yet follows the latest form; a created one keeps its own
 * (FIL-02). An option published while the new-file window was open was offered
 * by the window and refused by the save, because the draft stayed on the
 * version it was opened with.
 */
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn() }));

const repo = require("../../src/modules/operations/operations_file/operations_file.repo");
const detailsRepo = require("../../src/modules/operations/shipment_details/shipment_details.repo");
const service = require("../../src/modules/operations/operations_file/operations_file.service");
const details = require("../../src/modules/operations/shipment_details/shipment_details.service");

const client = { query: async () => ({ rows: [] }) };
const field = (options) => ({
  key: "terms", data_type: "SELECT", label_en: "Terms", label_fr: "Conditions",
  is_active: true, is_required: false, column_name: null, facet_role: null,
  options_json: options.map((value) => ({ value, label_en: value, label_fr: value })),
});
const SETS = { "fs-old": ["FOB"], "fs-new": ["FOB", "DDP"] };
const file = (status) => ({
  dossier_id: "d-1", status, service_type_id: "st-1", service_type_field_set_id: "fs-old", details_json: {},
});

beforeEach(() => {
  jest.spyOn(detailsRepo, "activeFieldSet").mockResolvedValue({ service_type_field_set_id: "fs-new", version: 2 });
  jest.spyOn(detailsRepo, "fieldSetById").mockImplementation(async (_c, id) => (id ? { service_type_field_set_id: id } : null));
  jest.spyOn(detailsRepo, "fieldsOf").mockImplementation(async (_c, id) => [field(SETS[id])]);
  jest.spyOn(repo, "update").mockImplementation(async (_c, id, write) => ({ ...file("DRAFT"), ...write }));
});
afterEach(() => jest.restoreAllMocks());

const save = () => service.saveDraft(client, { id: "d-1", data: { details: { terms: "DDP" } } });

it("takes an option added after the draft was opened", async () => {
  jest.spyOn(repo, "getForUpdate").mockResolvedValue(file("DRAFT"));
  const row = await save();
  expect(row.details_json).toEqual({ terms: "DDP" });
  expect(row.service_type_field_set_id).toBe("fs-new");
});

it("shows a draft the latest form and a created file the form it was opened with", async () => {
  const asked = async (status) => {
    jest.spyOn(detailsRepo, "dossierFor").mockResolvedValue(file(status));
    return (await details.formFor(client, "st-1", { dossierId: "d-1" })).field_set.service_type_field_set_id;
  };
  await expect(asked("DRAFT")).resolves.toBe("fs-new");
  await expect(asked("OPEN")).resolves.toBe("fs-old");
});

it("still holds a created file to the form it was opened with", async () => {
  jest.spyOn(repo, "getForUpdate").mockResolvedValue(file("OPEN"));
  await expect(service.update(client, { id: "d-1", patch: { details: { terms: "DDP" } } })).rejects.toMatchObject({ status: 422 });
});
