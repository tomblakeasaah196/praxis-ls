/**
 * The equipment on an operations file — "2 flat racks and 3 × 40' HC".
 *
 * WHAT WAS MISSING. The container TYPE registry has existed since 0630/0632 and
 * is priced per carrier per type by `expense_rate` (0634). What never existed
 * was any link from a FILE to the boxes on it, so the question "how many 40' HC
 * are on this job" had no answer anywhere in the system and anything charged
 * per container could only ever be estimated.
 *
 * THE WHOLE LIST IN ONE CALL, deliberately.
 *
 * The UI for this is a small window with a handful of rows: add a row, change a
 * quantity, delete a row, save. Modelling that as per-row POST/PATCH/DELETE
 * means a half-applied save leaves the file in a state nobody asked for, and
 * "3 x 40HC" briefly becomes "0 x 40HC" between two requests. One PUT of the
 * whole list, in one transaction, cannot half-apply.
 *
 * SAVED IN PLACE. The list is compared with what the file holds, so a box keeps
 * its id, its seal, its dates and the delivery notes that hand it over: see
 * dossier_container.rules.
 */
"use strict";

const { fileContainers } = require("@praxis/shared");
const repo = require("./dossier_container.repo");
const rules = require("./dossier_container.rules");
const detailRepo = require("../shipment_details/shipment_details.repo");
const { audit } = require("../../../shared/events/emit");
const { refreshMarks } = require("../_shared/file-marks");
const { isTerminal, closedFile } = require("../operations_file/operations_file.rules");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");

const MODULE = "MOD-29";
const REPLACED = "dossier.containers_replaced";

/** The file must exist, and its service type must actually capture equipment —
 *  otherwise a caller could quietly attach containers to a representation
 *  mandate and the panel would have nowhere to show them. */
async function assertCaptures(client, dossierId) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, st.captures_containers, st.key AS service_key
       FROM dossier d LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
      WHERE d.dossier_id = $1`,
    [dossierId],
  );
  const row = rows[0];
  if (!row) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  if (row.captures_containers !== true) {
    throw new AppError(
      "CONTAINERS_DISABLED",
      "This service does not track containers. You can switch them on for it on its Service Types page, in the Details tab.",
      422,
    );
  }
  return row;
}

async function list(client, dossierId) {
  const { rows } = await client.query(
    "SELECT captures_containers FROM service_type st JOIN dossier d ON d.service_type_id = st.service_type_id WHERE d.dossier_id = $1",
    [dossierId],
  );
  const cfg = rows[0] || {};
  const held = cfg.captures_containers ? await detailRepo.containersFor(client, dossierId) : [];
  const lines = held.length ? rules.withNotes(held, await repo.onLiveNotes(client, dossierId)) : held;
  return {
    enabled: cfg.captures_containers === true,
    lines,
  };
}

/**
 * Every container type id in the payload must be a live CONTAINER_TYPE row, and
 * every load mode a live LOAD_MODE row. Checked in ONE query rather than per
 * line: a typo'd uuid would otherwise fail on the foreign key with a 23503 that
 * names a constraint instead of the row the user was editing.
 *
 * What the file already holds is not asked about again: a type archived since
 * would otherwise stop somebody writing a seal number on a box of it.
 */
async function assertRefs(client, lines, before) {
  const asked = (key) => {
    const held = new Set(before.map((l) => l[key]));
    return [...new Set(lines.map((l) => l[key]).filter((id) => id && !held.has(id)))];
  };
  const typeIds = asked("container_type_ref_id");
  const modeIds = asked("load_mode_ref_id");
  if (typeIds.length) {
    const known = await repo.refsOfKind(client, typeIds, "CONTAINER_TYPE");
    if (typeIds.some((id) => !known.has(id))) {
      throw new AppError("UNKNOWN_CONTAINER_TYPE", "One of these container types is no longer offered. Choose another one.", 422);
    }
  }
  if (modeIds.length) {
    const known = await repo.refsOfKind(client, modeIds, "LOAD_MODE");
    if (modeIds.some((id) => !known.has(id))) {
      throw new AppError("UNKNOWN_LOAD_MODE", "One of these load modes is no longer offered. Choose another one.", 422);
    }
  }
}

/** Why a list is refused because of a delivery note, in words a person can act on. */
const ON_A_NOTE = {
  UNIT: "This container is already on a delivery note, so it stays on the file.",
  NUMBER: "This container is already on a delivery note, so it needs its number.",
  LINE: "Part of this line is already on a delivery note, so it stays on the file.",
  QUANTITY: "Part of this line is already on a delivery note. Raise the quantity, or remove a container number.",
};

/** The list as it can be kept: enough quantity for its boxes, no number twice,
 *  and a whole number on every box but those the file already had without one. */
function checkList(lines, before) {
  const [wrong] = fileContainers.problems(lines, before.flatMap((l) => l.units || []).map((u) => u.container_no));
  if (wrong) throw new AppError(wrong.code, wrong.message, 422);
  return lines.map((l, i) => ({ ...l, seq: l.seq === undefined ? (i + 1) * 10 : l.seq, units: Array.isArray(l.units) ? l.units : [] }));
}

/**
 * Save a file's equipment: the whole list, in one transaction.
 *
 * Each line is `{ container_type_ref_id, qty, load_mode_ref_id?, gross_weight_kg?,
 * volume_cbm?, notes?, units?[] }`. `units` is optional at every level: a file
 * that only knows its counts is complete, and the numbers arrive later.
 *
 * SAVED IN PLACE. What the file already holds is updated, what is new is added
 * and what was taken off is deleted, so a box keeps its id and the delivery
 * notes that hand it over keep pointing at it (see dossier_container.rules).
 * What a note has already handed over cannot be taken off.
 */
async function replace(client, { dossierId, lines, actor = {} }) {
  const file = await assertCaptures(client, dossierId);

  await atomically(client, async () => {
    // One save at a time on one file, and none on a file that is closed.
    const { rows: [held] } = await client.query("SELECT status FROM dossier WHERE dossier_id = $1 FOR UPDATE", [dossierId]);
    if (held && isTerminal(held.status)) throw closedFile(held.status);

    const before = await detailRepo.containersFor(client, dossierId);
    const kept = checkList(lines, before);
    await assertRefs(client, kept, before);
    const paired = rules.pairUp(before, kept);
    const clash = rules.againstTheNotes(paired, await repo.onLiveNotes(client, dossierId));
    if (clash) throw new AppError("CONTAINER_ON_NOTE", ON_A_NOTE[clash], 409);

    // Lines first, then boxes, then the deletions: a box that moved to another
    // line must be on it before its old line goes, or it would go with it.
    for (const { line, held: stored, units } of paired.lines) {
      const row = stored
        ? await repo.updateLine(client, stored.dossier_container_line_id, line)
        : await repo.insertLine(client, dossierId, line);
      for (const { unit, held: box } of units) {
        const write = unit.container_no === undefined ? unit : { ...unit, container_no: rules.numberOf(unit) };
        if (box) await repo.updateUnit(client, box.dossier_container_unit_id, { ...write, dossier_container_line_id: row.dossier_container_line_id });
        else await repo.insertUnit(client, dossierId, row.dossier_container_line_id, write);
      }
    }
    const goneUnits = paired.goneUnits.map((u) => u.dossier_container_unit_id);
    const goneLines = paired.goneLines.map((l) => l.dossier_container_line_id);
    if (goneUnits.length || goneLines.length) {
      await repo.releaseFromNotes(client, { unitIds: goneUnits, lineIds: goneLines });
      await repo.deleteUnits(client, goneUnits);
      await repo.deleteLines(client, goneLines);
    }

    // Inside the transaction, deliberately: marks and equipment are one fact,
    // and a commit that saved the boxes but not the string they print as would
    // leave the file describing itself two ways. An emptied list hands the marks
    // to the packages.
    const marksNow = await refreshMarks(client, dossierId);

    await audit(client, {
      actorUserId: actor.user_id || null,
      action: REPLACED,
      moduleKey: MODULE,
      entityRef: "dossier:" + dossierId,
      before: { lines: before.length },
      after: { lines: paired.lines.length, ref: file.ref, marks_numbers: marksNow },
    });
  });

  return list(client, dossierId);
}

/**
 * One container more, by its number (DEL-06): somebody writing a delivery note
 * types a number the file does not have yet, and adds it to the file from there
 * instead of leaving the note. A number the file already has is given back as it is.
 *
 * @returns {Promise<{ dossier_container_unit_id: string, container_no: string }>}
 */
async function addNumber(client, { dossierId, containerNo, containerTypeId, actor = {} }) {
  const file = await assertCaptures(client, dossierId);
  return atomically(client, async () => {
    const { rows: [held] } = await client.query("SELECT status FROM dossier WHERE dossier_id = $1 FOR UPDATE", [dossierId]);
    if (held && isTerminal(held.status)) throw closedFile(held.status);

    const { lines } = await list(client, dossierId);
    const same = lines.flatMap((l) => l.units || []).find((u) => rules.numberOf(u) === containerNo);
    if (same) return { dossier_container_unit_id: same.dossier_container_unit_id, container_no: containerNo };

    const place = rules.placeFor(lines, containerTypeId);
    let lineId = place.line && place.line.dossier_container_line_id;
    if (!lineId) {
      await assertRefs(client, [{ container_type_ref_id: containerTypeId }], []);
      lineId = (await repo.insertLine(client, dossierId, {
        container_type_ref_id: containerTypeId, qty: 1, seq: (lines.length + 1) * 10,
      })).dossier_container_line_id;
    } else if (place.qty !== Number(place.line.qty)) {
      await repo.updateLine(client, lineId, { qty: place.qty });
    }
    const box = place.unit
      ? await repo.updateUnit(client, place.unit.dossier_container_unit_id, { container_no: containerNo })
      : await repo.insertUnit(client, dossierId, lineId, { container_no: containerNo });
    const marksNow = await refreshMarks(client, dossierId);
    await audit(client, {
      actorUserId: actor.user_id || null, action: REPLACED, moduleKey: MODULE, entityRef: "dossier:" + dossierId,
      before: { lines: lines.length },
      after: { ref: file.ref, added: containerNo, marks_numbers: marksNow, from: "delivery_note" },
    });
    return { dossier_container_unit_id: box.dossier_container_unit_id, container_no: containerNo };
  });
}

/**
 * The boxes a won request asked for, put on the file it opens (E2E-46).
 *
 * The desk types "3 x 40' HC" on the request, prices them and wins the deal;
 * the file then said "No containers recorded yet" and somebody typed them again.
 *
 * BOUNDARY-FREE: the win owns the transaction, so this neither begins nor
 * commits one, and the lines, the marks and the file stand or fall together. It
 * refuses nothing either: a service that tracks no containers gets none, and a
 * type archived since the request was priced is left off rather than stopping a
 * file the client is waiting for. Returns the lines written.
 */
async function addAtOpening(client, { dossierId, lines = [], actor = {} }) {
  const asked = (Array.isArray(lines) ? lines : []).filter((l) => l && l.container_type_ref_id && Number(l.qty) > 0);
  if (!asked.length) return [];
  const { rows } = await client.query(
    `SELECT d.ref, st.captures_containers
       FROM dossier d LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
      WHERE d.dossier_id = $1`,
    [dossierId],
  );
  if (!rows[0] || rows[0].captures_containers !== true) return [];
  const live = await repo.refsOfKind(client, [...new Set(asked.map((l) => l.container_type_ref_id))], "CONTAINER_TYPE");
  const out = [];
  for (const l of asked.filter((x) => live.has(x.container_type_ref_id))) {
    out.push(await repo.insertLine(client, dossierId, {
      container_type_ref_id: l.container_type_ref_id, qty: Math.round(Number(l.qty)), seq: (out.length + 1) * 10,
    }));
  }
  if (!out.length) return [];
  const marksNow = await refreshMarks(client, dossierId);
  await audit(client, {
    actorUserId: actor.user_id || null,
    action: REPLACED,
    moduleKey: MODULE,
    entityRef: "dossier:" + dossierId,
    before: { lines: 0 },
    after: { lines: out.length, ref: rows[0].ref, marks_numbers: marksNow, from: "quote_request" },
  });
  return out;
}

module.exports = { list, replace, addNumber, addAtOpening, assertCaptures, MODULE, REPLACED };
