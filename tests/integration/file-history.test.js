"use strict";

/**
 * The History of an operations file (APP-50): who did what to it, when and why,
 * in the same window as its transit order and its delivery notes. Read from the
 * audit trail, against a real Postgres. And the shipment on the delivery note's
 * own page: the file as it is for a draft, as it was for one that was issued.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the history of an operations file (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, actor } = bench;
  const { fileHistory } = require("../../src/modules/operations/_shared/paper-history");
  const files = require("../../src/modules/operations/operations_file/operations_file.service");
  const milestones = require("../../src/modules/operations/milestone/milestone.service");
  const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
  let c;

  beforeAll(async () => { ({ c } = await bench.open()); }, 60000);
  afterAll(bench.close);

  async function fileWithMilestones() {
    const { dossierId } = await bench.newFile("INLAND_TRANSPORTATION", {});
    const { service_type_id: serviceTypeId } = await one("SELECT service_type_id FROM service_type WHERE key = 'INLAND_TRANSPORTATION'");
    await milestones.instantiate(c, { dossierId, serviceTypeId, actor });
    const { rows } = await c.query("SELECT * FROM milestone_instance WHERE dossier_id = $1 ORDER BY stage_seq", [dossierId]);
    return { id: dossierId, stages: rows };
  }
  const told = async (id, milestonesToo) => (await fileHistory(c, { id, milestones: milestonesToo })).map(({ what, note, stage }) => ({ what, note, stage }));

  test("newest first: what was done on the file, with the reason where one was given", isolated(async () => {
    const { id, stages } = await fileWithMilestones();
    const off = stages.find((s) => s.status === "PENDING" && !s.is_target_lock);
    await files.update(c, { id, patch: { title: "Spare parts" }, actor });
    await milestones.takeStageOff(c, { instanceId: off.milestone_instance_id, reason: "Not on this road", actor });
    await files.transition(c, { id, to: "CANCELLED", reason: "The client withdrew the booking", mayApprove: true, actor });

    const name = { en: off.label_en || off.label, fr: off.label };
    expect(await told(id, true)).toEqual([
      { what: "CANCELLED", note: "The client withdrew the booking", stage: null },
      { what: "MILESTONE_OFF", note: "Not on this road", stage: name },
      { what: "CHANGED", note: null, stage: null },
    ]);
    // Its milestones are another module's to show.
    expect((await told(id, false)).map((h) => h.what)).toEqual(["CANCELLED", "CHANGED"]);
  }));

  test("a milestone is in it once it is done, and when it is reopened", isolated(async () => {
    const { id, stages } = await fileWithMilestones();
    const first = stages.find((s) => s.status !== "DONE");
    const step = { instanceId: first.milestone_instance_id, actor };
    if (first.status === "PENDING") await milestones.advance(c, { ...step, to: "IN_PROGRESS" });
    await milestones.advance(c, { ...step, to: "DONE", missingReason: "The client keeps it" });
    await milestones.reopen(c, { ...step, reason: "Done by mistake" });
    const stage = { en: first.label_en || first.label, fr: first.label };
    const seen = await told(id, true);
    expect(seen[0]).toEqual({ what: "MILESTONE_REOPENED", note: "Done by mistake", stage });
    expect(seen.filter((h) => h.what === "MILESTONE_DONE")).toEqual([expect.objectContaining({ stage })]);
    expect(seen).toContainEqual({ what: "STARTED", note: null, stage: null });
  }));

  test("a delivery note shows its shipment: as it is for a draft, as it was once issued", isolated(async () => {
    const { dossierId } = await bench.newFile("INLAND_TRANSPORTATION", { pol: "Douala" });
    const { delivery_note_id: id } = await notes.create(c, { dossierId, address: "Gate 4", lines: [{ label: "Crates", qty: 2 }], actor });
    expect(await notes.get(c, id)).toMatchObject({ shipment_details_source: "LIVE", shipment_details: { dossier: expect.any(Object) } });
    await c.query("UPDATE delivery_note SET status = 'ISSUED', issued_at = now(), shipment_details_snapshot = $2 WHERE delivery_note_id = $1", [
      id, JSON.stringify({ ...(await notes.get(c, id)).shipment_details, route_label: "As it was" }),
    ]);
    expect(await notes.get(c, id)).toMatchObject({ shipment_details_source: "SNAPSHOT", shipment_details: { route_label: "As it was" } });
  }));
});
