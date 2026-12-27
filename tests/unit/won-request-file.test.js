"use strict";
/**
 * The operations file a WON request opens, whatever the client typed
 * (E2E-42, E2E-46, E2E-45; owner 17/12/2026: "the file opens at once, whatever
 * they gave").
 *
 *   what is known   a street address keeps its text and goes on Operations'
 *                   list; a required field nobody answered goes on it too; a
 *                   value the form no longer takes is named and left off;
 *                   nothing refuses. Staff opening a file still go through the
 *                   gates (operations-file-location-verification.test.js).
 *   the boxes       the containers the client asked for are on the file.
 *   the notice      says what is left to do, and only when something is.
 *   the company     one rule for "the main company"; a quotation answers a
 *                   request of its own company, never another's.
 */
const details = require("../../src/modules/operations/shipment_details/shipment_details.service");
const containers = require("../../src/modules/operations/dossier_container/dossier_container.service");
const { mainEntityId } = require("../../src/modules/master/corporate_entity/corporate_entity.repo");
const { describeEvent, NOTIFIABLE } = require("../../src/shared/notifications/notify-events");

const field = (over = {}) => ({
  service_type_field_id: `f-${over.key || "x"}`, key: "pol", label_en: "Port of loading", label_fr: "Port de chargement",
  data_type: "GEO_PLACE", facet_role: "ORIGIN", column_name: "pol", is_required: true, is_active: true, is_readonly: false,
  validation_json: {}, group_code: "TRANSPORT", group_seq: 10, seq: 10, width: "HALF", options: [], ...over,
});
const FORM = [
  field(),
  field({ key: "pod", label_en: "Port of discharge", label_fr: "Port de déchargement", facet_role: "DESTINATION", column_name: "pod" }),
  field({ key: "place_delivery", label_en: "Place of delivery", label_fr: "Lieu de livraison", facet_role: "DESTINATION", column_name: "place_delivery", is_required: false }),
  field({ key: "bl_mawb", label_en: "BL / MAWB", label_fr: "BL / LTA", data_type: "TEXT", facet_role: null, column_name: "bl_mawb" }),
  field({ key: "package_count", label_en: "Packages", label_fr: "Colis", data_type: "NUMBER", facet_role: null, column_name: null, is_required: false, validation_json: { min: 1 } }),
  field({ key: "old_ref", label_en: "Old reference", label_fr: "Ancienne référence", data_type: "TEXT", facet_role: null, column_name: null, is_required: false, is_active: false }),
];
const KNOWN = new Map([["douala", "Douala"], ["shanghai", "Port of Shanghai"], ["antwerp", "Antwerp"]]);

/** The form and the catalogue, and nothing else: any other SQL fails the test. */
function formClient({ fields = FORM, known = KNOWN } = {}) {
  return {
    async query(sql, params = []) {
      const s = String(sql).replace(/\s+/g, " ").trim();
      if (/FROM service_type_field_set/i.test(s)) return { rows: fields ? [{ service_type_field_set_id: "fs-1", version: 1, is_active: true }] : [] };
      if (/FROM service_type_field\b/i.test(s)) return { rows: fields };
      if (/FROM geo_place WHERE query_key = ANY/i.test(s)) {
        return { rows: params[0].filter((k) => known.has(k)).map((k) => ({ geo_place_id: `gp-${k}`, query_key: k, name: known.get(k), latitude: "4", longitude: "9", verified_at: "2026-01-01T00:00:00Z", is_active: true })) };
      }
      throw new Error("unmodelled SQL: " + s.slice(0, 120));
    },
  };
}
const open = (values, direct, opts) => details.openWithWhatIsKnown(formClient(opts), { serviceTypeId: "st-1", values, direct });

describe("a file opens with whatever is known (E2E-42)", () => {
  test("a street address keeps the client's words and goes on Operations' list to pin", async () => {
    const { write, left } = await open({}, { pol: "antwerp", pod: "DOUALA", place_delivery: "Rue Pau, Akwa, Douala" });
    expect(write.place_delivery).toBe("Rue Pau, Akwa, Douala");
    // A place the catalogue knows is stored under the catalogue's spelling.
    expect(write).toMatchObject({ pol: "Antwerp", pod: "Douala", service_type_field_set_id: "fs-1" });
    expect(left.to_pin).toEqual([{ key: "place_delivery", label_en: "Place of delivery", label_fr: "Lieu de livraison", value: "Rue Pau, Akwa, Douala" }]);
  });

  test("a required field nobody has answered is listed, never a refusal", async () => {
    const { left } = await open({}, { pol: "Antwerp", pod: "Douala" });
    expect(left.to_fill.map((f) => f.key)).toEqual(["bl_mawb"]);
    expect(left.to_pin).toEqual([]);
  });

  test("a value the form cannot hold any more is named and left off; the rest stand", async () => {
    const { write, left } = await open(
      { package_count: "not a number", old_ref: "X-1", gone: "from an older form", bl_mawb: "MSCU123", place_delivery: "" },
      { pol: "Antwerp", pod: "Douala" },
    );
    expect(left.dropped.map((f) => f.key).sort()).toEqual(["gone", "old_ref", "package_count"]);
    expect(write.bl_mawb).toBe("MSCU123");
    expect(write.details_json).toEqual({});
  });

  test("the request's own words win over the costing form's, except a port Sales picked over loose text", async () => {
    const { write, left } = await open(
      { pol: "Shanghai", place_delivery: "Somewhere else" },
      { pol: "CNSHA terminal 4", pod: "Douala", place_delivery: "Rue Pau, Akwa, Douala" },
    );
    expect(write.pol).toBe("Port of Shanghai");
    expect(write.place_delivery).toBe("Rue Pau, Akwa, Douala");
    expect(left.to_pin.map((f) => f.key)).toEqual(["place_delivery"]);
  });

  test("what Sales wrote as the goods is the later word than the client's paragraph (OPS-4)", async () => {
    const fields = [...FORM, field({ key: "goods", data_type: "TEXT", facet_role: "CARGO_DESC", column_name: "commodity", is_required: false })];
    const { write } = await open({ goods: "Ceramic tiles" }, { pol: "Antwerp", pod: "Douala", commodity: "Tiles and glue", commodity_desc: "Tiles and glue" }, { fields });
    expect(write).toMatchObject({ commodity: "Ceramic tiles", commodity_desc: "Tiles and glue" });
  });

  test("the warehouse answers the forms that ask it, and is not reported missing by the others", async () => {
    const direct = { pol: "Antwerp", pod: "Douala" };
    const see = (opts) => details.openWithWhatIsKnown(formClient(opts), { serviceTypeId: "st-1", direct, ifAsked: { warehouse_location: "Bonabéri, shed 4" } });
    const asked = await see({ fields: [...FORM, field({ key: "warehouse_location", data_type: "TEXT", facet_role: null, column_name: null, is_required: false })] });
    expect(asked.write.details_json).toEqual({ warehouse_location: "Bonabéri, shed 4" });
    expect((await see()).left.dropped).toEqual([]);
  });

  test("a port linked by its place is known, whatever its text says", async () => {
    const { left } = await open({}, { pol: "pudong", pol_place_id: "gp-1", pod: "Douala" });
    expect(left.to_pin).toEqual([]);
  });

  test("a service with no form keeps the request's own facts", async () => {
    const c = { query: async () => ({ rows: [] }) };
    const out = await details.openWithWhatIsKnown(c, { serviceTypeId: null, values: { bl_mawb: "M1" }, direct: { pol: "Kribi" } });
    expect(out).toEqual({ write: { pol: "Kribi" }, left: { to_pin: [], to_fill: [], dropped: [{ key: "bl_mawb", label_en: "bl_mawb", label_fr: "bl_mawb" }] } });
  });
});

describe("the boxes the client asked for are on the file (E2E-46)", () => {
  const HC = "aaaaaaaa-0000-4000-8000-000000000001";
  const OLD = "aaaaaaaa-0000-4000-8000-000000000002";
  function boxClient({ captures = true } = {}) {
    const inserted = [];
    const sql = [];
    return {
      inserted, sql,
      async query(q, params = []) {
        const s = String(q).replace(/\s+/g, " ").trim();
        sql.push(s);
        if (/SELECT d\.ref, st\.captures_containers/.test(s)) return { rows: [{ ref: "IMP-2026-0007", captures_containers: captures }] };
        if (/FROM dictionary_ref WHERE kind/.test(s)) return { rows: params[1].filter((id) => id === HC).map((ref_id) => ({ ref_id })) };
        if (/INSERT INTO dossier_container_line/.test(s)) { inserted.push(params); return { rows: [{ dossier_container_line_id: `l${inserted.length}` }] }; }
        return { rows: [] };
      },
    };
  }

  test("each line is written in order, whole boxes only, a type no longer in use left off", async () => {
    const c = boxClient();
    const out = await containers.addAtOpening(c, {
      dossierId: "D1",
      lines: [{ container_type_ref_id: HC, qty: 3 }, { container_type_ref_id: OLD, qty: 1 }, { container_type_ref_id: HC, qty: 0 }, null],
    });
    expect(out).toHaveLength(1);
    expect(c.inserted[0].slice(0, 5)).toEqual(["D1", 10, HC, null, 3]);
    // The win owns the transaction.
    expect(c.sql.some((s) => /^(BEGIN|COMMIT|ROLLBACK)\b/.test(s))).toBe(false);
  });

  test("an air file, or a request with no boxes, gets none", async () => {
    const air = boxClient({ captures: false });
    expect(await containers.addAtOpening(air, { dossierId: "D1", lines: [{ container_type_ref_id: HC, qty: 3 }] })).toEqual([]);
    const none = boxClient();
    expect(await containers.addAtOpening(none, { dossierId: "D1", lines: null })).toEqual([]);
    expect(none.sql).toEqual([]);
    expect(air.inserted).toEqual([]);
  });
});

describe("the notice Operations read", () => {
  const cfg = NOTIFIABLE["dossier.created"];
  const resolved = { noun: "File", label: "IMP-2026-0007", party: "Sahel Traders" };
  const say = (payload) => describeEvent(cfg, { entityRef: "dossier:D1", payload, resolved });

  test("names the file and what is left on it", () => {
    const out = say({
      from_request: true,
      to_pin: [{ key: "place_delivery", label_en: "Place of delivery", value: "Rue Pau, Akwa, Douala" }],
      to_fill: [{ key: "bl_mawb", label_en: "BL / MAWB" }],
    });
    expect(out).toEqual({
      title: "File to complete: IMP-2026-0007, Sahel Traders",
      body: "Opened from a won request. Pin on the map: Place of delivery (Rue Pau, Akwa, Douala). Still to fill in: BL / MAWB.",
    });
  });

  test("a file with nothing left, or opened by hand, reads as before", () => {
    const usual = { title: "New operations file opened", body: "New operations file opened: IMP-2026-0007, Sahel Traders." };
    expect(say({ from_request: true, to_pin: [], to_fill: [] })).toEqual(usual);
    expect(say({})).toEqual(usual);
  });

  test("a long list is counted, not recited", () => {
    const to_fill = ["A", "B", "C", "D", "E", "F"].map((k) => ({ key: k, label_en: k }));
    expect(say({ from_request: true, to_fill }).body).toContain("Still to fill in: A, B, C, D and 2 more.");
  });
});

describe("the tenant's main company, one rule for the whole deal", () => {
  const answering = (...answers) => ({ query: jest.fn(async () => ({ rows: answers.shift() || [] })) });
  test("the only one; else the one no other active company sits above; else nobody guesses", async () => {
    expect(await mainEntityId(answering([{ entity_id: "E1" }]))).toBe("E1");
    expect(await mainEntityId(answering([]))).toBeNull();
    expect(await mainEntityId(answering([{ entity_id: "E1" }, { entity_id: "E2" }], [{ entity_id: "E1" }]))).toBe("E1");
    expect(await mainEntityId(answering([{ entity_id: "E1" }, { entity_id: "E2" }], [{ entity_id: "E1" }, { entity_id: "E3" }]))).toBeNull();
  });
});

describe("a quotation answers a request of its own company (E2E-45)", () => {
  const Q = "11111111-1111-4111-8111-111111111111";
  const lead = (id, over = {}) => ({ lead_id: id, company_name: `Company ${id}`, client_id: null, entity_id: null, merged_into_lead_id: null, status: "OPEN", ...over });
  const rows = {
    L1: lead("L1"), L2: lead("L2"), M1: lead("M1", { merged_into_lead_id: "L1" }),
    C1a: lead("C1a", { client_id: "C1" }), C1b: lead("C1b", { client_id: "C1" }),
  };
  let quotations; let repo;
  beforeEach(() => {
    jest.resetModules();
    jest.doMock("../../src/modules/commercial/quotation/quotation.repo");
    repo = require("../../src/modules/commercial/quotation/quotation.repo");
    repo.leadHead.mockImplementation(async (_c, id) => rows[id] || null);
    // Reaching the insert means the company check passed.
    repo.insert.mockImplementation(async () => { throw Object.assign(new Error("reached the insert"), { reached: true }); });
    quotations = require("../../src/modules/commercial/quotation/quotation.service");
  });
  afterEach(() => { jest.dontMock("../../src/modules/commercial/quotation/quotation.repo"); jest.resetModules(); });

  const client = (requestLead) => ({
    query: jest.fn(async (sql) => (/FROM quote_request/.test(String(sql))
      ? { rows: [{ quote_request_id: Q, lead_id: requestLead, client_id: null, stage: "CONTACTED", service_type_id: null, entity_id: "E1" }] }
      : { rows: [] })),
  });
  const create = (requestLead, leadId) => {
    repo.quoteRequestHead.mockResolvedValue({ quote_request_id: Q, lead_id: requestLead, client_id: null, stage: "CONTACTED" });
    return quotations.createDraft(client(requestLead), { data: { quote_request_id: Q, lead_id: leadId } });
  };

  test("another company's request is refused, naming both companies", async () => {
    await expect(create("L2", "L1")).rejects.toMatchObject({
      code: "QUOTE_REQUEST_OTHER_COMPANY", status: 422,
      message: expect.stringMatching(/from Company L2, and this quotation is for Company L1/),
    });
    expect(repo.insert).not.toHaveBeenCalled();
  });

  test("its own request, a merged row's and another row of the same client pass", async () => {
    await expect(create("L1", "L1")).rejects.toMatchObject({ reached: true });
    await expect(create("M1", "L1")).rejects.toMatchObject({ reached: true });
    await expect(create("C1a", "C1b")).rejects.toMatchObject({ reached: true });
  });
});
