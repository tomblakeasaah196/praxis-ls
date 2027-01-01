"use strict";

/**
 * 16701: a delivery note is refused while the steps that hand its goods over are
 * not done (owner decision, 31/12/2026), on every service the product ships with.
 * Against a real Postgres: which steps they are is what the migration and the
 * seed wrote, and a file's own copy of them is what the note is held by.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const fs = require("node:fs");
const path = require("node:path");
const { clientPapers } = require("./helpers/client-papers");
const lastApprover = require("./helpers/last-approver");
const { shippedStages } = require("../helpers/shipped-milestones");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

/** The step that hands the goods over, and what comes after the note for each. */
const LAST_STEP = {
  SEA_FREIGHT_IMPORT: ["CARRIER_RELEASE", ["TERMINAL_EXIT", "DELIVERY", "EMPTY_RETURN", "FILE_CLOSED"]],
  AIR_FREIGHT_IMPORT: ["CARGO_RELEASED", ["DELIVERY", "POD", "FILE_CLOSED"]],
  HINTERLAND_TRANSIT: ["CARRIER_RELEASE", ["TRUCK_LOADED", "SEALED_ESCORT", "LEG1_DEPART", "BORDER_CROSSING", "LEG2_ARRIVAL", "DEST_CLEARANCE", "DELIVERY", "T1_DISCHARGED", "FILE_CLOSED"]],
  INLAND_TRANSPORTATION: ["TRUCK_ASSIGNED", ["TRUCK_POSITIONED", "LOADING", "DEPARTURE", "IN_TRANSIT", "CHECKPOINT", "ARRIVAL", "OFFLOADING", "POD", "TRUCK_RELEASED", "FINAL_INVOICE", "FILE_CLOSED"]],
  WAREHOUSING: ["RELEASE_ORDER", ["PICK", "PACK_STAGE", "GATE_OUT", "FILE_CLOSED"]],
  END_TO_END_AIR_FREIGHT: ["CUSTOMS_RELEASED", ["CARGO_RELEASED", "DELIVERY_POD", "FILE_CLOSED"]],
  END_TO_END_SEA_FREIGHT: ["CUSTOMS_CLEARED", ["TERMINAL_EXIT", "DELIVERY_POD", "FILE_CLOSED"]],
  PROJECT_CARGO: ["IMPORT_CLEARANCE", ["HEAVY_HAUL", "SITE_DELIVERY", "SITE_ACCEPTANCE", "FILE_CLOSED"]],
  RAIL_TRANSPORTATION: ["WAGON_SPOTTED", ["OFFLOADING", "DELIVERY", "EMPTY_RELEASE", "FILE_CLOSED"]],
  RAIL_HINTERLAND_TRANSIT: ["DEST_CLEARANCE", ["OFFLOADING", "DELIVERY", "T1_DISCHARGED", "FILE_CLOSED"]],
  END_TO_END_RAIL_FREIGHT: ["DEST_CLEARANCE", ["FINAL_HAULAGE", "DELIVERY", "EMPTY_RELEASE", "FILE_CLOSED"]],
  // Nothing of ours to wait for: the note is refused by none of their steps.
  SEA_FREIGHT_EXPORT: null,
  AIR_FREIGHT_EXPORT: null,
  CUSTOMS_BROKERAGE: null,
  BUSINESS_REPRESENTATION: null,
};

/** What goes on for as long as the goods are stored: a part of them may leave before it ends. */
const GOES_ON = { WAREHOUSING: ["INVENTORY_CONTROL", "CYCLE_COUNT", "STORAGE_BILLING"] };

d("a delivery note waits for the steps that hand its goods over (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, actor } = bench;
  const { refused } = lastApprover(() => c, bench);
  let c;
  let notes;
  let milestones;

  /** An open file of this service, with its stages, and a note on it that is complete. */
  async function noteOn(key) {
    const { dossierId } = await bench.newFile(key, {});
    const { service_type_id: serviceTypeId } = await one("SELECT service_type_id FROM service_type WHERE key = $1", [key]);
    await milestones.instantiate(c, { dossierId, serviceTypeId, actor });
    const { delivery_note_id: id } = await notes.create(c, { dossierId, address: "Gate 4", lines: [{ label: "Crates", qty: 2 }], actor });
    return { id, dossierId, serviceTypeId };
  }
  const chain = async (dossierId) => (await c.query("SELECT * FROM milestone_instance WHERE dossier_id = $1 ORDER BY stage_seq", [dossierId])).rows;
  const done = (dossierId, codes) => c.query("UPDATE milestone_instance SET status = 'DONE', completed_at = now() WHERE dossier_id = $1 AND code = ANY($2)", [dossierId, codes]);
  const submit = (id) => notes.submitForApproval(c, { id, actor });
  const codesLeft = async (id) => (await notes.get(c, id)).steps_left.map((s) => s.code);
  const CEO = { user_id: null, is_ceo: true };

  beforeAll(async () => {
    ({ c } = await bench.open());
    notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
    milestones = require("../../src/modules/operations/milestone/milestone.service");
  }, 60000);
  afterAll(bench.close);

  test("every service the product ships with is answered for", () => {
    expect(Object.keys(LAST_STEP).sort()).toEqual([...new Set(shippedStages().map((s) => s.svc))].sort());
  });

  test.each(Object.entries(LAST_STEP))("%s", (key, answer) => isolated(async () => {
    const { id, dossierId } = await noteOn(key);
    const codes = (await chain(dossierId)).map((s) => s.code);
    if (!answer) {
      expect(await codesLeft(id)).toEqual([]);
      expect(await submit(id)).toMatchObject({ status: "ISSUED" });
      return;
    }
    const [last, after] = answer;
    const goesOn = GOES_ON[key] || [];
    expect(codes.slice(codes.indexOf(last) + 1)).toEqual(after);
    const before = codes.slice(0, codes.indexOf(last) + 1).filter((code) => !goesOn.includes(code));
    // Said on the page before anybody presses the button, and by the refusal.
    expect(await codesLeft(id)).toEqual(before);
    await refused(() => submit(id), {
      code: "STEPS_NOT_DONE", status: 422,
      details: { steps: before.map((code) => expect.objectContaining({ code })), link: `/operations/files/${dossierId}?tab=milestones` },
    });
    // All but the one that hands the goods over: that one alone is named.
    await done(dossierId, before.slice(0, -1));
    const { label, label_en: labelEn } = (await chain(dossierId)).find((s) => s.code === last);
    const said = await submitError(id);
    expect([label, labelEn].some((name) => said.message.startsWith(`These steps come before the goods leave and are not done yet: ${name}. `))).toBe(true);
    await done(dossierId, [last]);
    expect(await codesLeft(id)).toEqual([]);
    // What comes after the note is not asked for, and a second note of the file passes as the first did.
    expect((await chain(dossierId)).filter((s) => s.status !== "DONE").map((s) => s.code)).toEqual([...goesOn, ...after]);
    expect(await submit(id)).toMatchObject({ status: "ISSUED", doc_number: expect.any(String) });
    const second = await notes.create(c, { dossierId, address: "Gate 5", lines: [{ label: "Crates", qty: 1 }], actor });
    expect(await submit(second.delivery_note_id)).toMatchObject({ status: "ISSUED" });
  })());

  async function submitError(id) {
    await c.query("SAVEPOINT said");
    const error = await submit(id).then(() => null, (e) => e);
    await c.query("ROLLBACK TO SAVEPOINT said");
    return error;
  }

  test("a stage taken off the file as not needed is not waited for, and is again once put back", isolated(async () => {
    const { id, dossierId } = await noteOn("INLAND_TRANSPORTATION");
    await done(dossierId, ["TRANSPORT_ORDER", "TRUCK_ASSIGNED"]);
    expect(await codesLeft(id)).toEqual(["DOCS_VERIFIED"]);
    const { milestone_instance_id: stage } = (await chain(dossierId)).find((s) => s.code === "DOCS_VERIFIED");
    await milestones.takeStageOff(c, { instanceId: stage, reason: "Not needed", actor });
    expect(await codesLeft(id)).toEqual([]);
    await milestones.putStageBack(c, { instanceId: stage, actor });
    expect(await codesLeft(id)).toEqual(["DOCS_VERIFIED"]);
  }));

  test("a step reopened after the approval stops the note again", isolated(async () => {
    const { id, dossierId } = await noteOn("INLAND_TRANSPORTATION");
    await c.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [id]);
    await refused(() => notes.issue(c, { id, actor }), { code: "STEPS_NOT_DONE" });
    expect((await notes.get(c, id)).doc_number).toBeNull();
    await done(dossierId, ["TRANSPORT_ORDER", "DOCS_VERIFIED", "TRUCK_ASSIGNED"]);
    expect(await notes.issue(c, { id, actor })).toMatchObject({ status: "ISSUED" });
  }));

  test("the CEO alone lets one through, with a reason that both histories keep", isolated(async () => {
    const { id, dossierId } = await noteOn("INLAND_TRANSPORTATION");
    const let_ = (who, reason) => notes.letThrough(c, { id, reason, actor: who });
    await refused(() => let_(actor, "The truck is at the gate"), { code: "CEO_ONLY", status: 403 });
    await refused(() => let_(CEO, "  "), { code: "VALIDATION_ERROR", details: { reason: [expect.any(String)] } });

    expect(await let_(CEO, "The truck is at the gate")).toMatchObject({ status: "DRAFT", steps_left: [], let_through_reason: "The truck is at the gate" });
    const { paperHistory, fileHistory } = require("../../src/modules/operations/_shared/paper-history");
    expect(await paperHistory(c, { prefix: "delivery_note", id })).toContainEqual(expect.objectContaining({ what: "LET_THROUGH", note: "The truck is at the gate" }));
    expect(await fileHistory(c, { id: dossierId })).toContainEqual(expect.objectContaining({ what: "NOTE_LET_THROUGH", note: "The truck is at the gate" }));
    expect((await one("SELECT after_json FROM ledger_seen WHERE action = 'dossier.delivery_let_through' AND entity_ref = $1", [`dossier:${dossierId}`])).after_json)
      .toMatchObject({ delivery_note_id: id, reason: "The truck is at the gate", steps: ["TRANSPORT_ORDER", "DOCS_VERIFIED", "TRUCK_ASSIGNED"] });
    expect(await submit(id)).toMatchObject({ status: "ISSUED" });
  }));

  test("it counts for the steps left that day, and for that file", isolated(async () => {
    const { id, dossierId, serviceTypeId } = await noteOn("INLAND_TRANSPORTATION");
    await done(dossierId, ["DOCS_VERIFIED"]);
    await notes.letThrough(c, { id, reason: "Urgent", actor: CEO });
    await c.query("UPDATE milestone_instance SET status = 'IN_PROGRESS', completed_at = NULL WHERE dossier_id = $1 AND code = 'DOCS_VERIFIED'", [dossierId]);
    expect(await codesLeft(id)).toEqual(["DOCS_VERIFIED"]);

    const other = await bench.newFile("INLAND_TRANSPORTATION", {});
    await milestones.instantiate(c, { dossierId: other.dossierId, serviceTypeId, actor });
    const moved = await notes.update(c, { id, patch: { dossier_id: other.dossierId }, actor });
    expect(moved).toMatchObject({ let_through_at: null, let_through_reason: null });
    expect(moved.steps_left).toHaveLength(3);
  }));

  test("a file opened before has the marks of its service, on the stages taken off it too", isolated(async () => {
    const { id, dossierId } = await noteOn("SEA_FREIGHT_IMPORT");
    const { milestone_instance_id: stage } = (await chain(dossierId)).find((s) => s.code === "INSPECTION");
    await milestones.takeStageOff(c, { instanceId: stage, reason: "Not needed", actor });
    await c.query("UPDATE milestone_instance SET is_before_goods_leave = false WHERE dossier_id = $1", [dossierId]);
    await c.query("UPDATE milestone_taken_off SET stage = stage - 'is_before_goods_leave' WHERE dossier_id = $1", [dossierId]);
    expect(await codesLeft(id)).toEqual([]);

    const sql = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/16701_steps_before_the_goods_leave.sql"), "utf8");
    await c.query(sql);
    expect(await codesLeft(id)).toEqual(["PRE_ALERT", "DOCS_VERIFIED", "ARRIVAL_NOTICE", "VESSEL_ARRIVED", "DISCHARGE", "DECLARATION_LODGED", "DUTIES_PAID", "CUSTOMS_RELEASED", "CARRIER_RELEASE"]);
    await milestones.putStageBack(c, { instanceId: stage, actor });
    expect(await codesLeft(id)).toContain("INSPECTION");
  }));

  test("Service Stages says it, for the next files and for those already open", isolated(async () => {
    const { service_type_id: serviceTypeId } = await one("INSERT INTO service_type (key, name_fr, name_en) VALUES ($1, 'Essai', 'Trial') RETURNING service_type_id", [`LEAVE_${bench.tag}`]);
    const step = (code, weight, more = {}) => ({ code, label_fr: code, label_en: code, weight, ...more });
    const save = (mark) => milestones.saveStages(c, {
      serviceTypeId, stages: [step("ARRIVED", 30), step("CLEARED", 40, mark), step("DELIVERED", 30, { is_target_lock: true })], actor,
    });
    await save({ is_before_goods_leave: true });
    const { id } = await noteOn(`LEAVE_${bench.tag}`);
    expect(await codesLeft(id)).toEqual(["CLEARED"]);
    // A caller that does not say it changes nothing.
    await save({});
    expect(await codesLeft(id)).toEqual(["CLEARED"]);
    await save({ is_before_goods_leave: false });
    expect(await codesLeft(id)).toEqual([]);
    await save({ is_before_goods_leave: true });
    expect(await codesLeft(id)).toEqual(["CLEARED"]);
  }));
});
