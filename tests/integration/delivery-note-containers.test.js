"use strict";

/**
 * A delivery note for part of a file's containers (meeting of 31/12/2026).
 *
 * A note for 2 of 4 containers still listed the whole shipment beside them, 8
 * packages: the goods are IN the containers. New notes copy no cargo line, and
 * 16700 takes the copied line off the drafts that were there. The list says how
 * many of the file's containers are delivered, by the count of the note's page.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const fs = require("fs");
const path = require("path");
const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const CORRECTION = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/16700_delivery_note_goods_are_in_the_containers.sql"), "utf8");

d("a delivery note for part of the containers (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, actor } = bench;
  const FILE = { commodity: "SPARE_PARTS", commodity_desc: "Spare parts", package_count: 8, gross_weight: 24, weight_unit: "TON" };
  /** What the note's form used to copy from that file. */
  const COPY = { label: "Spare parts", qty: 8, gross_weight_kg: 24000 };
  let c;
  let notes;

  /** A file of four numbered containers. */
  async function fileOfFour(facts = FILE) {
    const { dossierId } = await bench.newFile("SEA_FREIGHT_IMPORT", facts);
    const { id: line } = await one(
      `INSERT INTO dossier_container_line (dossier_id, container_type_ref_id, qty)
       VALUES ($1, (SELECT ref_id FROM dictionary_ref WHERE kind = 'CONTAINER_TYPE' ORDER BY code LIMIT 1), 4) RETURNING dossier_container_line_id AS id`,
      [dossierId],
    );
    const boxes = [];
    for (const no of ["EXLU1234560", "EXLU7654321", "EXLU4419087", "EXLU5550001"]) {
      boxes.push((await one(
        "INSERT INTO dossier_container_unit (dossier_container_line_id, dossier_id, container_no, gross_weight_kg) VALUES ($1, $2, $3, 6000) RETURNING dossier_container_unit_id AS id",
        [line, dossierId, no],
      )).id);
    }
    return { dossierId, boxes };
  }
  const noteFor = (dossierId, boxes, lines = []) => notes.create(c, {
    dossierId, address: "Gate 4", lines, containers: boxes.map((id) => ({ dossier_container_unit_id: id })), actor,
  });
  const linesOf = async (id) => (await notes.get(c, id)).lines.map((l) => [l.label, Number(l.qty)]);
  const approval = (id, state) => c.query("UPDATE delivery_note SET approval_state = $2 WHERE delivery_note_id = $1", [id, state]);

  beforeAll(async () => {
    ({ c } = await bench.open());
    notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
  }, 60000);
  afterAll(bench.close);

  test("a new note copies the containers and no cargo line, even once every container is on a note", isolated(async () => {
    const { dossierId, boxes } = await fileOfFour();
    const first = await notes.prefill(c, { dossier_id: dossierId });
    expect(first.body.containers).toHaveLength(4);
    expect(first.body.lines).toBeUndefined();
    await noteFor(dossierId, boxes);
    expect((await notes.prefill(c, { dossier_id: dossierId })).body.lines).toBeUndefined();
  }));

  test("the note says what the goods are in the shipment, and what each container weighs in its table", isolated(async () => {
    const { dossierId, boxes } = await fileOfFour();
    const { delivery_note_id: id } = await noteFor(dossierId, boxes.slice(0, 2));
    const { said, html } = await bench.page("DELIVERY_NOTE", id);
    expect(Object.values(said)).toContain("Spare parts");
    expect(html).toMatch(/6\s000 KG/);
    expect(html).not.toMatch(/24\s000 KG/);
  }));

  test("16700 takes the copied line off a draft, whoever was asked to approve it", isolated(async () => {
    const { dossierId, boxes } = await fileOfFour();
    const draft = await noteFor(dossierId, boxes.slice(0, 2), [COPY]);
    const waiting = await noteFor(dossierId, boxes.slice(2, 3), [COPY, { label: "A crate of tools", qty: 1 }]);
    await approval(waiting.delivery_note_id, "PENDING");
    await c.query(CORRECTION);
    expect(await linesOf(draft.delivery_note_id)).toEqual([]);
    expect(await linesOf(waiting.delivery_note_id)).toEqual([["A crate of tools", 1]]);
    // What was taken off is kept, so that it can be put back.
    const { kept } = await one("SELECT cargo_taken_off AS kept FROM delivery_note WHERE delivery_note_id = $1", [draft.delivery_note_id]);
    expect(kept).toEqual([expect.objectContaining({ label: "Spare parts", qty: 8 })]);
    // Run again, it loses nothing of that.
    await c.query(CORRECTION);
    expect((await one("SELECT cargo_taken_off AS kept FROM delivery_note WHERE delivery_note_id = $1", [draft.delivery_note_id])).kept).toEqual(kept);
  }));

  test("16700 leaves an approved note, goods that travel beside the containers, and a file without any", isolated(async () => {
    const { dossierId, boxes } = await fileOfFour();
    const approved = await noteFor(dossierId, boxes.slice(0, 1), [COPY]);
    await approval(approved.delivery_note_id, "APPROVED");
    const issued = await noteFor(dossierId, boxes.slice(1, 2), [COPY]);
    await c.query("UPDATE delivery_note SET status = 'ISSUED', approval_state = 'APPROVED' WHERE delivery_note_id = $1", [issued.delivery_note_id]);
    // The same goods, but the quantity is one somebody typed.
    const beside = await noteFor(dossierId, boxes.slice(2, 3), [{ ...COPY, qty: 2 }]);
    const air = await bench.newFile("AIR_FREIGHT_IMPORT", FILE);
    const packages = await noteFor(air.dossierId, [], [COPY]);
    await c.query(CORRECTION);
    expect(await linesOf(approved.delivery_note_id)).toEqual([["Spare parts", 8]]);
    expect(await linesOf(issued.delivery_note_id)).toEqual([["Spare parts", 8]]);
    expect(await linesOf(beside.delivery_note_id)).toEqual([["Spare parts", 2]]);
    expect(await linesOf(packages.delivery_note_id)).toEqual([["Spare parts", 8]]);
  }));

  test("the list says how many of the file's containers are delivered, as the note's page does", isolated(async () => {
    const { dossierId, boxes } = await fileOfFour();
    const { delivery_note_id: id } = await noteFor(dossierId, boxes.slice(0, 2));
    await approval(id, "APPROVED");
    await notes.issue(c, { id, actor });
    await notes.confirmDelivery(c, { id, receivedByName: "Awa Njoya", proof: "NONE", reason: "The copy comes back tomorrow", actor });
    await noteFor(dossierId, boxes.slice(2, 3));
    const air = await bench.newFile("AIR_FREIGHT_IMPORT", FILE);
    await noteFor(air.dossierId, [], [COPY]);

    const { rows } = await notes.listPaged(c, { dossier_id: dossierId });
    expect(rows.map((r) => r.containers_delivered)).toEqual([{ delivered: 2, total: 4 }, { delivered: 2, total: 4 }]);
    const { delivered, total } = await notes.progress(c, { dossierId });
    expect({ delivered, total }).toEqual({ delivered: 2, total: 4 });
    // Nothing to count on a file that moves packages.
    expect((await notes.listPaged(c, { dossier_id: air.dossierId })).rows[0].containers_delivered).toBeNull();
  }));
});
