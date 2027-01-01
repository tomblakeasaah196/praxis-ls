"use strict";
/**
 * The containers of an operations file, saved in place (full QA, 23/12/2026).
 *
 * WHAT BROKE. The Containers window sends the whole list, and a save deleted
 * every row and wrote it again. The boxes came back with new ids, and a delivery
 * note points at a box by its id. Opening the window and pressing Save, with
 * nothing changed, made the file forget what the client had signed for: the
 * same boxes read "still to deliver" and could go on a second truck.
 */
const { fileContainers, containerNumber } = require("@praxis/shared");
const rules = require("../../src/modules/operations/dossier_container/dossier_container.rules");
const service = require("../../src/modules/operations/dossier_container/dossier_container.service");
const validator = require("../../src/modules/operations/dossier_container/dossier_container.validator");

const HC = "11111111-1111-4111-8111-111111111111";
const DRY = "22222222-2222-4222-8222-222222222222";
const unit = (id, no) => ({ dossier_container_unit_id: id, container_no: no });
const line = (id, type, qty, units = []) => ({ dossier_container_line_id: id, container_type_ref_id: type, qty, units });
const FILE = [line("l1", HC, 3, [unit("u1", "MSKU1234565"), unit("u2", "MSKU1234570"), unit("u3", null)]), line("l2", DRY, 2)];

const heldIds = (paired) => paired.lines.map((l) => [l.held && l.held.dossier_container_line_id, l.units.map((u) => u.held && u.held.dossier_container_unit_id)]);

describe("which stored box each one in the list is", () => {
  it("an unchanged list is the same lines and the same boxes, with or without ids", () => {
    const same = [["l1", ["u1", "u2", "u3"]], ["l2", []]];
    expect(heldIds(rules.pairUp(FILE, FILE))).toEqual(same);
    const noIds = FILE.map((l) => ({ container_type_ref_id: l.container_type_ref_id, qty: l.qty, units: l.units.map((u) => ({ container_no: u.container_no })) }));
    const paired = rules.pairUp(FILE, noIds);
    expect(heldIds(paired)).toEqual(same);
    expect(paired.goneLines).toEqual([]);
    expect(paired.goneUnits).toEqual([]);
  });

  it("a corrected number is still the same box, known by its id", () => {
    const paired = rules.pairUp(FILE, [line("l1", HC, 3, [unit("u1", "MSKU1234586")])]);
    expect(paired.lines[0].units[0].held.dossier_container_unit_id).toBe("u1");
    expect(paired.goneUnits.map((u) => u.dossier_container_unit_id)).toEqual(["u2", "u3"]);
    expect(paired.goneLines.map((l) => l.dossier_container_line_id)).toEqual(["l2"]);
  });

  it("a number names one box in the world, so two rows that swapped numbers are the same two boxes", () => {
    const paired = rules.pairUp(FILE, [line("l1", HC, 3, [unit("u1", "MSKU1234570"), unit("u2", "msku 123456 5")])]);
    expect(paired.lines[0].units.map((u) => u.held.dossier_container_unit_id)).toEqual(["u2", "u1"]);
  });

  it("a box moved to another line stays the box it was", () => {
    const paired = rules.pairUp(FILE, [line("l1", HC, 1, []), line("l2", DRY, 2, [unit("u1", "MSKU1234565")])]);
    expect(paired.lines[1].units[0].held.dossier_container_unit_id).toBe("u1");
  });

  it("a line and a box nobody has seen are new", () => {
    const paired = rules.pairUp(FILE, [...FILE, line(null, HC, 1, [unit(null, "CSQU3054383")])]);
    expect(paired.lines[2].held).toBeNull();
    expect(paired.lines[2].units[0].held).toBeNull();
  });
});

describe("what a delivery note already hands over stays on the file", () => {
  const onUnit = { dossier_container_unit_id: "u1", dossier_container_line_id: null, doc_number: "DN-1", status: "DELIVERED", qty: 1 };
  const onLine = { dossier_container_unit_id: null, dossier_container_line_id: "l2", doc_number: "DN-2", status: "ISSUED", qty: 2 };
  const clash = (sent, notes) => rules.againstTheNotes(rules.pairUp(FILE, sent), notes);

  it("lets an unchanged list, and a bigger one, through", () => {
    expect(clash(FILE, [onUnit, onLine])).toBeNull();
    expect(clash([FILE[0], { ...FILE[1], qty: 5 }], [onUnit, onLine])).toBeNull();
  });

  it("refuses to take the box, or the line, off", () => {
    expect(clash([{ ...FILE[0], units: FILE[0].units.slice(1) }, FILE[1]], [onUnit])).toBe("UNIT");
    expect(clash([FILE[0]], [onLine])).toBe("LINE");
  });

  it("lets the number of a box on a note be corrected, and never emptied", () => {
    const renumbered = (no) => [{ ...FILE[0], units: [unit("u1", no), ...FILE[0].units.slice(1)] }, FILE[1]];
    expect(clash(renumbered("MSKU1234586"), [onUnit])).toBeNull();
    expect(clash(renumbered(null), [onUnit])).toBe("NUMBER");
    // A box on no note may lose its number again, and a list that says nothing
    // about a number is not emptying it.
    expect(clash(renumbered(null), [])).toBeNull();
    expect(clash(renumbered(undefined), [onUnit])).toBeNull();
  });

  it("refuses a quantity below what left without a number, however many notes it took", () => {
    expect(clash([FILE[0], { ...FILE[1], qty: 1 }], [onLine])).toBe("QUANTITY");
    const halves = [{ ...onLine, qty: 1 }, { ...onLine, doc_number: "DN-3", qty: 1 }];
    expect(clash([FILE[0], { ...FILE[1], qty: 1 }], halves)).toBe("QUANTITY");
    // Two went out with no number: naming both boxes now would count them twice.
    expect(clash([FILE[0], { ...FILE[1], units: [unit(null, "CSQU3054383")] }], [onLine])).toBe("QUANTITY");
  });

  it("still saves a file whose notes already took more than it has, as long as it is not made worse", () => {
    const twice = [{ ...onLine, qty: 2 }, { ...onLine, doc_number: "DN-3", qty: 2 }];
    expect(clash(FILE, twice)).toBeNull();
    expect(clash([FILE[0], { ...FILE[1], qty: 3 }], twice)).toBeNull();
    expect(clash([FILE[0], { ...FILE[1], qty: 1 }], twice)).toBe("QUANTITY");
  });

  it("names the note beside the box, and counts what left a line", () => {
    const [l1, l2] = rules.withNotes(FILE, [onUnit, onLine]);
    expect(l1.units.map((u) => u.delivery_note)).toEqual([{ doc_number: "DN-1", status: "DELIVERED" }, null, null]);
    expect(l1.handed_over).toBe(0);
    expect(l2.handed_over).toBe(2);
  });
});

/** A client that answers by the shape of the statement, and keeps the writes. */
function fakeClient({ status = "OPEN", notes = [], held = FILE, retired = [] } = {}) {
  const writes = [];
  return {
    writes,
    query: async (sql, params) => {
      if (/^SAVEPOINT/.test(sql)) throw Object.assign(new Error("no transaction"), { code: "25P01" });
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) { writes.push(sql); return { rows: [] }; }
      if (/^\s*(INSERT|UPDATE|DELETE)/.test(sql)) {
        if (!/immutable_ledger/.test(sql)) writes.push(sql.trim().replace(/\s+/g, " ").slice(0, 60));
        const id = /UPDATE dossier_container_line/.test(sql) ? params[0] : "new-line";
        return { rows: [{ dossier_container_line_id: id, dossier_id: "d1" }], rowCount: 1 };
      }
      if (/FROM dossier_container_line l/.test(sql)) return { rows: held };
      if (/FROM delivery_note_container c\s+JOIN delivery_note n/.test(sql)) return { rows: notes };
      if (/SELECT status FROM dossier/.test(sql)) return { rows: [{ status }] };
      if (/FROM dictionary_ref/.test(sql)) return { rows: params[1].filter((id) => !retired.includes(id)).map((ref_id) => ({ ref_id })) };
      if (/captures_containers/.test(sql)) return { rows: [{ dossier_id: "d1", ref: "F-1", captures_containers: true }] };
      return { rows: [] };
    },
  };
}

describe("saving the list", () => {
  it("rewrites nothing that is still there: no box and no line is deleted", async () => {
    const client = fakeClient();
    await service.replace(client, { dossierId: "d1", lines: FILE });
    expect(client.writes[0]).toBe("BEGIN");
    expect(client.writes.at(-1)).toBe("COMMIT");
    expect(client.writes.filter((w) => /^(DELETE|INSERT)/.test(w))).toEqual([]);
    expect(client.writes.filter((w) => /^UPDATE dossier_container_unit/.test(w))).toHaveLength(3);
  });

  it("refuses to take off a box a note has handed over, and writes nothing", async () => {
    const client = fakeClient({ notes: [{ dossier_container_unit_id: "u1", dossier_container_line_id: null, qty: 1 }] });
    await expect(service.replace(client, { dossierId: "d1", lines: [line("l1", HC, 2, [unit("u2", "MSKU1234570")]), FILE[1]] }))
      .rejects.toMatchObject({ code: "CONTAINER_ON_NOTE", status: 409 });
    expect(client.writes).toEqual(["BEGIN", "ROLLBACK"]);
  });

  it("keeps a number the file has had with six digits, and refuses a new one like it", async () => {
    const held = [line("l1", HC, 3, [unit("u1", "MSKU123456")])];
    const client = fakeClient({ held });
    await service.replace(client, { dossierId: "d1", lines: [line("l1", HC, 3, [{ ...unit("u1", "MSKU123456"), seal_no: "SL-1" }, unit(null, "CSQU3054383")])] });
    expect(client.writes.at(-1)).toBe("COMMIT");
    const again = fakeClient({ held });
    await expect(service.replace(again, { dossierId: "d1", lines: [line("l1", HC, 3, [unit("u1", "MSKU123457")])] }))
      .rejects.toMatchObject({ code: "CONTAINER_NUMBER", status: 422 });
    expect(again.writes).toEqual(["BEGIN", "ROLLBACK"]);
  });

  it.each(["COMPLETED", "CANCELLED"])("a %s file no longer changes", async (status) => {
    await expect(service.replace(fakeClient({ status }), { dossierId: "d1", lines: FILE })).rejects.toMatchObject({ code: "LOCKED" });
  });

  it("keeps a container type the file already uses once it is retired, and offers it to no other line", async () => {
    const client = fakeClient({ retired: [HC] });
    await service.replace(client, { dossierId: "d1", lines: FILE });
    expect(client.writes.at(-1)).toBe("COMMIT");
    await expect(service.replace(fakeClient({ retired: [HC], held: [FILE[1]] }), { dossierId: "d1", lines: [FILE[1], line(null, HC, 1)] }))
      .rejects.toMatchObject({ code: "UNKNOWN_CONTAINER_TYPE", status: 422 });
  });

  it("moves a box before the line it was on is deleted", async () => {
    const client = fakeClient();
    await service.replace(client, { dossierId: "d1", lines: [line("l2", DRY, 2, [unit("u1", "MSKU1234565")])] });
    const moved = client.writes.findIndex((w) => /^UPDATE dossier_container_unit/.test(w));
    const deleted = client.writes.findIndex((w) => /^DELETE FROM dossier_container_line/.test(w));
    expect(moved).toBeGreaterThan(-1);
    expect(deleted).toBeGreaterThan(moved);
  });
});

describe("what the window and the server both refuse", () => {
  const issues = (body) => {
    const p = validator.schemas.replace.safeParse(body);
    return p.success ? [] : p.error.issues.map((i) => [i.path.join("."), i.message]);
  };

  it("says what is missing under the box it is about, in words", () => {
    expect(issues({ lines: [{ container_type_ref_id: "", qty: 0, units: [{ container_no: "ABC" }] }] })).toEqual([
      ["lines.0.container_type_ref_id", "Choose a container type."],
      ["lines.0.qty", "Enter how many there are, from 1 to 1,000."],
    ]);
  });

  /** OPS-15: six digits passed, and the port refused the paper. */
  it("a container number has all its seven digits, unless the file already holds it as it is", () => {
    const found = (no, held) => fileContainers.problems([{ qty: 1, units: [{ container_no: no }] }], held).map((p) => [p.code, p.line, p.unit, p.field, p.message]);
    const refused = [["CONTAINER_NUMBER", 0, 0, "container_no", "A container number is four letters and seven digits, like MSKU1234565."]];
    for (const no of ["MSKU123456", "MSKU12345678", "MSK1234565", "1234565"]) expect(found(no)).toEqual(refused);
    expect(found("msku 123456-5")).toEqual([]);
    expect(found("MSKU123456", ["MSKU123456"])).toEqual([]);
    expect(found("MSKU123457", ["MSKU123456", null])).toEqual(refused);
    expect(validator.schemas.addNumber.safeParse({ container_no: "MSKU123456", container_type_ref_id: HC }).success).toBe(false);
  });

  it("keeps the ids, and a number without its spaces", () => {
    const p = validator.schemas.replace.parse({ lines: [{ dossier_container_line_id: DRY, container_type_ref_id: HC, qty: 1, units: [{ dossier_container_unit_id: HC, container_no: "msku 123456-5" }] }] });
    expect(p.lines[0]).toMatchObject({ dossier_container_line_id: DRY, units: [{ dossier_container_unit_id: HC, container_no: "MSKU1234565" }] });
  });

  it("finds more boxes than the quantity, and one number twice", () => {
    const found = fileContainers.problems([{ qty: 1, units: [{ container_no: "MSKU1234565" }, { container_no: "msku1234565" }] }]);
    expect(found.map((p) => [p.code, p.line, p.unit ?? null, p.field])).toEqual([
      ["TOO_MANY_UNITS", 0, null, "qty"],
      ["DUPLICATE_CONTAINER", 0, 1, "container_no"],
    ]);
  });

  it("knows a slip of the finger from its check digit, and still accepts the number", () => {
    expect(containerNumber.checkDigitFits("CSQU3054383")).toBe(true);
    expect(containerNumber.checkDigitFits("CSQU3054384")).toBe(false);
    expect(["CSQU3054383", "CSQU3054384", "CSQU305438"].map(containerNumber.isDoubtful)).toEqual([false, true, false]);
    expect(issues({ lines: [{ container_type_ref_id: HC, qty: 1, units: [{ container_no: "CSQU3054384" }] }] })).toEqual([]);
  });
});

/** DEL-06: a number typed on a delivery note is added to the file from there. */
describe("one container more, by its number", () => {
  const NO = "MSKU1234586";

  it("takes the place of one that had no number, else a free one, else the line counts one more", () => {
    const at = (lines, type) => { const p = rules.placeFor(lines, type); return [p.line && p.line.dossier_container_line_id, p.unit && p.unit.dossier_container_unit_id, p.qty]; };
    expect(at(FILE, HC)).toEqual(["l1", "u3", 3]);
    expect(at(FILE, DRY)).toEqual(["l2", null, 2]);
    // Two of the two left on a note without a number: no place is free.
    expect(at([{ ...FILE[1], handed_over: 2 }], DRY)).toEqual(["l2", null, 3]);
    expect(at(FILE, "another-type")).toEqual([null, null, 1]);
  });

  it("asks for a real number and a type", () => {
    const { addNumber } = validator.schemas;
    expect(addNumber.parse({ container_no: "msku 123458 6", container_type_ref_id: HC })).toEqual({ container_no: NO, container_type_ref_id: HC });
    expect(addNumber.safeParse({ container_no: "LATER", container_type_ref_id: HC }).success).toBe(false);
    expect(addNumber.safeParse({ container_no: NO }).success).toBe(false);
  });

  /** The file, and every write made to it. */
  const db = (status = "OPEN") => {
    const writes = [];
    return {
      writes,
      query: jest.fn(async (sql, params = []) => {
        const text = String(sql);
        if (/^\s*(INSERT INTO|UPDATE) dossier_container/.test(text)) {
          writes.push([text.trim().split(/\s+/).slice(0, 3).join(" "), params]);
          return { rows: [{ dossier_container_unit_id: "new", dossier_container_line_id: "l2" }], rowCount: 1 };
        }
        if (/captures_containers/.test(text)) return { rows: [{ dossier_id: "f1", ref: "F-1", captures_containers: true }] };
        if (/SELECT status FROM dossier/.test(text)) return { rows: [{ status }] };
        return { rows: [], rowCount: 0 };
      }),
    };
  };
  const add = (c, no = NO, type = DRY) => service.addNumber(c, { dossierId: "f1", containerNo: no, containerTypeId: type });
  const held = () => jest.spyOn(require("../../src/modules/operations/shipment_details/shipment_details.repo"), "containersFor").mockResolvedValue(FILE);
  afterEach(() => jest.restoreAllMocks());

  it("is written on its line, once: a number the file has already is given back", async () => {
    held();
    const c = db();
    await expect(add(c)).resolves.toEqual({ dossier_container_unit_id: "new", container_no: NO });
    expect(c.writes).toHaveLength(1);
    expect(c.writes[0][1]).toEqual(expect.arrayContaining(["l2", "f1", NO]));
    const again = db();
    await expect(add(again, "MSKU1234565")).resolves.toMatchObject({ dossier_container_unit_id: "u1" });
    expect(again.writes).toEqual([]);
  });

  it("not on a closed file", async () => {
    held();
    const c = db("COMPLETED");
    await expect(add(c)).rejects.toMatchObject({ status: 422 });
    expect(c.writes).toEqual([]);
  });
});
