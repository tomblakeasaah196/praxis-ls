"use strict";
/**
 * Marks & Numbers is filled by the system on every service, never typed
 * (OPS-02).
 *
 * It was locked on the services that move containers and open everywhere else,
 * so an air or a warehousing file printed whatever the last person wrote on
 * five documents. The rule now has no exception: the containers fill it, the
 * packages fill it where there is no container, and whatever a form, an API
 * caller or the AI sends for it is dropped.
 *
 * `foldDetails` is the choke point every draft, create, promote and edit passes
 * through; `refreshMarks` is what a change of the container list calls.
 */
const detailsService = require("../../src/modules/operations/shipment_details/shipment_details.service");
jest.mock("../../src/modules/operations/shipment_details/shipment_details.service");

const svc = require("../../src/modules/operations/operations_file/operations_file.service");
const {
  refreshMarks,
  refreshMarksOfService,
} = require("../../src/modules/operations/_shared/file-marks");

const BOXES = [
  { qty: 1, container_type_ref_id: "rf20", container_type_code: "RF20", container_type_extra: { marks_token: "20'RF" } },
  { qty: 2, container_type_ref_id: "hc40", container_type_code: "FT40HC", container_type_extra: { marks_token: "40'HC" } },
];

/** A database holding one file: its service's container switch, its boxes, itself. */
function client({ captures = false, boxes = [], file = null, files = [] } = {}) {
  const writes = [];
  return {
    writes,
    query: async (sql, params) => {
      if (/^UPDATE dossier SET marks_numbers/.test(sql)) {
        writes.push(params);
        return { rows: [] };
      }
      if (/SELECT captures_containers/.test(sql)) return { rows: [{ captures_containers: captures }] };
      if (/FROM dossier_container_line/.test(sql)) return { rows: boxes };
      if (/SELECT service_type_id, package_count, marks_numbers FROM dossier/.test(sql)) {
        return { rows: file ? [file] : [] };
      }
      if (/SELECT dossier_id FROM dossier/.test(sql)) return { rows: files };
      throw new Error("unexpected query: " + sql);
    },
  };
}

/** What the form's own values fold into, as the details service returns it. */
const folds = (patch) => detailsService.applyValues.mockResolvedValue({ patch });
const fold = (c, data, existing = null) =>
  svc.foldDetails(c, { data, existing, enforceRequired: !existing });

beforeEach(() => {
  detailsService.applyValues.mockReset();
  folds({ pol: "Lagos", service_type_field_set_id: "fs-1", details_json: {} });
});

describe("a new file", () => {
  it("reads its packages, on a service that moves containers or not", async () => {
    folds({ pol: "Lagos", package_count: 24 });
    for (const captures of [true, false]) {
      const write = await fold(client({ captures }), { service_type_id: "st-1", details: { package_count: 24 } });
      expect(write.marks_numbers).toBe("24*PKG");
      // Everything else the form folded still stands.
      expect(write.pol).toBe("Lagos");
    }
  });

  it("stays blank until it has a container or a package", async () => {
    const write = await fold(client(), { service_type_id: "st-1", details: { pol: "Lagos" } });
    expect(write.marks_numbers).toBeNull();
  });

  it("asks the database nothing: a file that does not exist yet has no container", async () => {
    folds({ package_count: 3 });
    const write = await fold({}, { service_type_id: "st-1", details: { package_count: 3 } });
    expect(write.marks_numbers).toBe("03*PKG");
  });
});

describe("what somebody sends for it is never kept", () => {
  const typed = { marks_numbers: "SHIPPER OWN MARKS" };

  it("through the form, on a service with no container", async () => {
    folds({ ...typed, package_count: 24 });
    const write = await fold(client(), { service_type_id: "st-2", details: { ...typed, package_count: 24 } });
    expect(write.marks_numbers).toBe("24*PKG");
  });

  it("directly on the file, past the form", async () => {
    const existing = { dossier_id: "d-1", service_type_id: "st-1", package_count: 24, marks_numbers: "24*PKG" };
    const write = await fold(client(), { ...typed, pod: "Douala" }, existing);
    expect(write).not.toHaveProperty("marks_numbers");
    expect(write.pod).toBe("Douala");
  });
});

describe("an existing file", () => {
  const existing = { dossier_id: "d-1", service_type_id: "st-1", package_count: 24, marks_numbers: "24*PKG" };

  it("reads its containers before its packages", async () => {
    folds({ package_count: 30 });
    const write = await fold(client({ captures: true, boxes: BOXES }), { details: { package_count: 30 } }, existing);
    expect(write.marks_numbers).toBe("01*20'RF, 02*40'HC");
  });

  it("follows a corrected package count, and goes blank with it", async () => {
    folds({ package_count: 30 });
    expect((await fold(client(), { details: { package_count: 30 } }, existing)).marks_numbers).toBe("30*PKG");
    folds({ package_count: null });
    expect((await fold(client(), { details: { package_count: null } }, existing)).marks_numbers).toBeNull();
  });

  it("does not quote boxes its service no longer shows", async () => {
    // Another service is another form, so its own path folds the answers.
    detailsService.applyNewService.mockResolvedValue({ patch: { package_count: 24 }, fieldSet: {} });
    const write = await fold(client({ captures: false, boxes: BOXES }), { service_type_id: "st-air", details: {} }, existing);
    expect(write.marks_numbers).toBe("24*PKG");
  });

  it("asks nothing when neither its packages nor its service moved", async () => {
    // The re-plan path (operations-file-target-date) calls update with a stub
    // that has no `query`; an unrelated save must not cost a round trip.
    folds({ pol: "Lagos" });
    const write = await fold({}, { details: { pol: "Lagos" } }, existing);
    expect(write).not.toHaveProperty("marks_numbers");
    expect(write.pol).toBe("Lagos");
  });
});

describe("after its container list changed", () => {
  it("stores the new text, and writes nothing when it reads the same", async () => {
    const file = { service_type_id: "st-1", package_count: 24, marks_numbers: "24*PKG" };
    const c = client({ captures: true, boxes: BOXES, file });
    expect(await refreshMarks(c, "d-1")).toBe("01*20'RF, 02*40'HC");
    expect(c.writes).toEqual([["d-1", "01*20'RF, 02*40'HC"]]);

    const same = client({ captures: true, boxes: BOXES, file: { ...file, marks_numbers: "01*20'RF, 02*40'HC" } });
    await refreshMarks(same, "d-1");
    expect(same.writes).toEqual([]);
  });

  it("goes back to the packages when the last container is removed", async () => {
    const c = client({ captures: true, file: { service_type_id: "st-1", package_count: 24, marks_numbers: "01*20'RF" } });
    expect(await refreshMarks(c, "d-1")).toBe("24*PKG");
  });

  it("does it for every open file when a service stops moving containers", async () => {
    const c = client({
      captures: false,
      boxes: BOXES,
      file: { service_type_id: "st-1", package_count: 24, marks_numbers: "01*20'RF, 02*40'HC" },
      files: [{ dossier_id: "d-1" }, { dossier_id: "d-2" }],
    });
    expect(await refreshMarksOfService(c, "st-1")).toBe(2);
    expect(c.writes).toEqual([["d-1", "24*PKG"], ["d-2", "24*PKG"]]);
  });
});
