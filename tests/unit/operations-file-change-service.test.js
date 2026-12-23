/**
 * A file that changes: its port, its service type, its draft, its status.
 *
 * Full QA of operations files, 23/12/2026. Four things a person does every day
 * went wrong without saying so:
 *
 *   1. Correcting a port kept the LINK to the old one. The file printed the new
 *      name and went on being drawn from the old city: on the map, on its route
 *      and on the client's tracking page.
 *   2. Changing the service type checked the new service's answers against the
 *      OLD service's form, so the save was refused, or the file went on showing
 *      the old headings; and it kept the old service's milestones for ever.
 *   3. Going back in the New File window opened a second draft and left the
 *      first behind, with whatever had been attached to it.
 *   4. The sweep that removes abandoned drafts had never been given a clock.
 */
"use strict";

jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn() }));
const mockInstantiate = jest.fn();
const mockDropUnstartedChain = jest.fn();
const mockRecalculate = jest.fn();
jest.mock("../../src/modules/operations/milestone/milestone.service", () => ({
  instantiate: (...a) => mockInstantiate(...a),
  dropUnstartedChain: (...a) => mockDropUnstartedChain(...a),
  recalculate: (...a) => mockRecalculate(...a),
  moveCommitment: jest.fn(),
}));
const mockResolveMany = jest.fn();
jest.mock("../../src/modules/operations/geo_place/geo_place.service", () => ({
  resolveMany: (...a) => mockResolveMany(...a),
  resolveVerified: jest.fn(async () => new Map()),
}));
jest.mock("../../src/modules/operations/itinerary/itinerary.service", () => ({ sync: jest.fn() }));
jest.mock("../../src/modules/operations/_shared/file-marks", () => ({ fillMarks: jest.fn(async (_c, { write }) => write) }));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.repo");
jest.mock("../../src/modules/operations/operations_file/operations_file.repo");

const { audit } = require("../../src/shared/events/emit");
const detailRepo = require("../../src/modules/operations/shipment_details/shipment_details.repo");
const repo = require("../../src/modules/operations/operations_file/operations_file.repo");
const service = require("../../src/modules/operations/operations_file/operations_file.service");

const connection = () => ({
  statements: [],
  async query(sql) {
    this.statements.push(sql);
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return { rows: [] };
    throw new Error("Unexpected query: " + sql);
  },
});

const field = (key, over = {}) => ({
  key, label_en: key, label_fr: key, data_type: "TEXT", is_required: false, is_active: true,
  is_readonly: false, validation_json: {}, options_json: [], column_name: null, facet_role: null, ...over,
});
/** A sea form and a storage form: they share the commodity and the weight. */
const FORMS = {
  "st-sea": [
    field("pol", { data_type: "GEO_PLACE", column_name: "pol" }),
    field("bl_number", { column_name: "bl_mawb" }),
    field("eta", { data_type: "DATE", column_name: "eta" }),
    field("commodity", { column_name: "commodity" }),
    field("gross_weight", { data_type: "NUMBER", column_name: "gross_weight" }),
    field("voyage_no"),
  ],
  "st-store": [
    field("commodity", { column_name: "commodity" }),
    field("gross_weight", { data_type: "NUMBER", column_name: "gross_weight" }),
    field("eta", { data_type: "DATE", column_name: "eta" }),
    field("storage_area"),
  ],
};

const FILE = {
  dossier_id: "d-1", ref: "SLAS-1", status: "OPEN", entity_id: "e-1", client_id: null,
  service_type_id: "st-sea", service_type_field_set_id: "fs-st-sea",
  pol: "Shanghai", pol_place_id: "gp-shanghai", pod: "Douala", pod_place_id: "gp-douala",
  bl_mawb: "MAEU1", commodity: "Coffee", gross_weight: "1200.5", eta: new Date("2026-12-30T00:00:00Z"),
  details_json: { voyage_no: "128W" },
};

beforeEach(() => {
  jest.clearAllMocks();
  detailRepo.activeFieldSet.mockImplementation(async (_c, st) => (FORMS[st] ? { service_type_field_set_id: "fs-" + st } : null));
  detailRepo.fieldSetById.mockImplementation(async (_c, id) => (id ? { service_type_field_set_id: id } : null));
  detailRepo.fieldsOf.mockImplementation(async (_c, id) => FORMS[String(id).replace(/^fs-/, "")] || []);
  repo.getForUpdate.mockResolvedValue({ ...FILE });
  repo.update.mockImplementation(async (_c, _id, write) => ({ ...(await repo.getForUpdate()), ...write }));
  mockResolveMany.mockResolvedValue(new Map());
  mockDropUnstartedChain.mockResolvedValue(0);
});
/** What the save wrote to the row. */
const written = () => repo.update.mock.calls[0][2];
const save = (patch) => service.update(connection(), { id: "d-1", patch, actor: { user_id: "u-1" } });

describe("a port that changes takes its link with it", () => {
  test("the old link goes, and the new port is linked just after", async () => {
    mockResolveMany.mockResolvedValue(new Map([["Kribi", { geo_place_id: "gp-kribi" }]]));
    await save({ details: { pol: "Kribi" } });
    expect(written()).toMatchObject({ pol: "Kribi", pol_place_id: null });
    // `resolvePlaces` only ever fills an empty link, which is why it had to go.
    expect(repo.update.mock.calls[1][2]).toEqual({ pol_place_id: "gp-kribi" });
  });

  test("a port that was only sent again, or respelled, keeps its link", async () => {
    await save({ details: { pol: "Shanghai" } });
    expect(written()).not.toHaveProperty("pol_place_id");
    repo.update.mockClear();
    await save({ details: { pol: " shanghai " } });
    expect(written()).not.toHaveProperty("pol_place_id");
  });

  test("a port taken off the file takes the link off too", async () => {
    await save({ details: { pol: null } });
    expect(written()).toMatchObject({ pol: null, pol_place_id: null });
  });

  test("a caller that sends the link itself is left alone", async () => {
    await save({ pol: "Kribi", pol_place_id: "gp-kribi" });
    expect(written()).toMatchObject({ pol: "Kribi", pol_place_id: "gp-kribi" });
  });
});

describe("a file that moves to another service type", () => {
  test("uses the new service's form, keeps what both ask, and clears the rest", async () => {
    await save({ service_type_id: "st-store", details: { storage_area: "Bay 4" } });
    expect(written()).toMatchObject({
      service_type_id: "st-store",
      service_type_field_set_id: "fs-st-store",
      // Both services ask for these.
      commodity: "Coffee", gross_weight: 1200.5, eta: "2026-12-30",
      // A storage job has no bill of lading and no port: left on the file, the
      // port kept its line on the map.
      bl_mawb: null, pol: null, pol_place_id: null,
      details_json: { storage_area: "Bay 4" },
    });
  });

  test("an answer given now beats the one that was kept", async () => {
    await save({ service_type_id: "st-store", details: { commodity: "Cocoa" } });
    expect(written().commodity).toBe("Cocoa");
  });

  test("its milestones become the new service's, in the same save", async () => {
    const c = connection();
    await service.update(c, { id: "d-1", patch: { service_type_id: "st-store" }, actor: { user_id: "u-1" } });
    expect(mockDropUnstartedChain).toHaveBeenCalledWith(c, { dossierId: "d-1" });
    expect(mockInstantiate).toHaveBeenCalledWith(c, expect.objectContaining({ dossierId: "d-1", serviceTypeId: "st-store" }));
    // Planned from the file's dates already: no second plan on top.
    expect(mockRecalculate).not.toHaveBeenCalled();
  });

  test("is refused once work has started, and then nothing is written", async () => {
    mockDropUnstartedChain.mockRejectedValue(Object.assign(new Error("Work has started"), { code: "SERVICE_TYPE_FIXED" }));
    const c = connection();
    await expect(service.update(c, { id: "d-1", patch: { service_type_id: "st-store" }, actor: {} })).rejects.toMatchObject({ code: "SERVICE_TYPE_FIXED" });
    expect(repo.update).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(c.statements).toContain("ROLLBACK");
  });

  test("the same service sent again is an ordinary edit", async () => {
    await save({ service_type_id: "st-sea", details: { voyage_no: "129E" } });
    expect(mockDropUnstartedChain).not.toHaveBeenCalled();
    expect(mockInstantiate).not.toHaveBeenCalled();
    expect(written().details_json).toEqual({ voyage_no: "129E" });
  });

  test("a file opened without a service gets its form and its steps when one is chosen", async () => {
    repo.getForUpdate.mockResolvedValue({ ...FILE, service_type_id: null, service_type_field_set_id: null, details_json: {} });
    await save({ service_type_id: "st-store", details: { storage_area: "Bay 4" } });
    expect(written().service_type_field_set_id).toBe("fs-st-store");
    expect(mockInstantiate).toHaveBeenCalledTimes(1);
  });
});

describe("going back in the New File window", () => {
  const draft = { ...FILE, status: "DRAFT", ref: "DRAFT-1" };

  test("saves the same draft again, on the new service's form", async () => {
    repo.getForUpdate.mockResolvedValue(draft);
    const row = await service.saveDraft(connection(), {
      id: "d-1", data: { entity_id: "e-2", service_type_id: "st-store", details: {} }, actor: { user_id: "u-1" },
    });
    expect(repo.insert).not.toHaveBeenCalled();
    expect(written()).toMatchObject({ entity_id: "e-2", service_type_id: "st-store", service_type_field_set_id: "fs-st-store", pol: null });
    expect(row.status).toBe("DRAFT");
    // Its milestones come when it opens, like any other file's.
    expect(mockInstantiate).not.toHaveBeenCalled();
  });

  test("never writes to a file that has already been opened", async () => {
    await expect(service.saveDraft(connection(), { id: "d-1", data: { entity_id: "e-2" }, actor: {} })).rejects.toMatchObject({ code: "NOT_A_DRAFT" });
    expect(repo.update).not.toHaveBeenCalled();
  });

  test("the reference and the status are not a caller's to send", async () => {
    repo.getForUpdate.mockResolvedValue(draft);
    await service.saveDraft(connection(), { id: "d-1", data: { entity_id: "e-2", ref: "X", status: "OPEN" }, actor: {} });
    expect(written()).not.toHaveProperty("ref");
    expect(written()).not.toHaveProperty("status");
  });
});

describe("moving a file on", () => {
  test("a step it is no longer at is refused in a sentence, with nothing written", async () => {
    repo.getForUpdate.mockResolvedValue({ ...FILE, status: "COMPLETED" });
    const err = await service.transition(connection(), { id: "d-1", to: "IN_PROGRESS", actor: {} }).catch((e) => e);
    expect(err).toMatchObject({ code: "BAD_TRANSITION", status: 422 });
    expect(err.message).not.toMatch(/COMPLETED|IN_PROGRESS/);
    expect(repo.update).not.toHaveBeenCalled();
  });

  test("the row is held first, so two people cannot both move it", async () => {
    const c = connection();
    await service.transition(c, { id: "d-1", to: "IN_PROGRESS", actor: {} });
    expect(c.statements.filter((s) => /^(BEGIN|COMMIT)$/.test(s))).toEqual(["BEGIN", "COMMIT"]);
    expect(repo.getForUpdate).toHaveBeenCalledWith(c, "d-1");
    expect(repo.get).not.toHaveBeenCalled();
  });

  test("a closed file says it is closed", async () => {
    repo.getForUpdate.mockResolvedValue({ ...FILE, status: "CANCELLED" });
    await expect(save({ details: { pol: "Kribi" } })).rejects.toMatchObject({ code: "LOCKED", message: "This file is cancelled, so it can no longer be changed." });
  });
});

describe("drafts nobody finished", () => {
  test("the twice-daily file scan clears them", () => {
    const src = require("fs").readFileSync(require.resolve("../../src/jobs/handlers/milestone-sla.js"), "utf8");
    expect(src).toMatch(/operationsFile\.sweepDrafts\(c\)/);
  });
});
