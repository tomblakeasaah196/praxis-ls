/**
 * SQL for a file's equipment. Reads that join the registry live in
 * `shipment_details.repo` (they are part of the projection); this file owns the
 * writes and the reference checks.
 */
"use strict";

const { updateOne } = require("../../../shared/db/query-helpers");

/** Which of these ref_ids are live rows of the given kind. A Set so the caller
 *  can report exactly which ones were not, instead of "something is wrong". */
async function refsOfKind(client, ids, kind) {
  if (!ids.length) return new Set();
  const { rows } = await client.query(
    "SELECT ref_id FROM dictionary_ref WHERE kind = $1 AND is_active AND ref_id = ANY($2::uuid[])",
    [kind, ids],
  );
  return new Set(rows.map((r) => r.ref_id));
}

/** The boxes, and the unnumbered part of each line, that a note already out or
 *  signed hands over: one row per box or line and note, the latest note last. */
async function onLiveNotes(client, dossierId) {
  const { rows } = await client.query(
    `SELECT c.dossier_container_unit_id, c.dossier_container_line_id, n.doc_number, n.status, sum(c.qty)::int AS qty
       FROM delivery_note_container c
       JOIN delivery_note n ON n.delivery_note_id = c.delivery_note_id
      WHERE n.dossier_id = $1 AND n.status IN ('ISSUED', 'DELIVERED')
        AND (c.dossier_container_unit_id IS NOT NULL OR c.dossier_container_line_id IS NOT NULL)
      GROUP BY c.dossier_container_unit_id, c.dossier_container_line_id, n.delivery_note_id, n.doc_number, n.status, n.created_at
      ORDER BY n.created_at`,
    [dossierId],
  );
  return rows;
}

/**
 * Let go of boxes and lines that are leaving the file, before they are deleted.
 *
 * A DRAFT note stops offering them. A cancelled one keeps its row as it was
 * printed, so the type is written onto it first: the link is about to go, and a
 * line that had no container number would be left naming nothing.
 */
async function releaseFromNotes(client, { unitIds, lineIds }) {
  await client.query(
    `DELETE FROM delivery_note_container c USING delivery_note n
      WHERE n.delivery_note_id = c.delivery_note_id AND n.status = 'DRAFT'
        AND (c.dossier_container_unit_id = ANY($1::uuid[]) OR c.dossier_container_line_id = ANY($2::uuid[]))`,
    [unitIds, lineIds],
  );
  await client.query(
    `UPDATE delivery_note_container c SET container_type_code = ct.code
       FROM dossier_container_line l JOIN dictionary_ref ct ON ct.ref_id = l.container_type_ref_id
      WHERE c.container_type_code IS NULL
        AND ((c.dossier_container_line_id = ANY($2::uuid[]) AND l.dossier_container_line_id = c.dossier_container_line_id)
          OR (c.dossier_container_unit_id = ANY($1::uuid[]) AND l.dossier_container_line_id =
               (SELECT u.dossier_container_line_id FROM dossier_container_unit u WHERE u.dossier_container_unit_id = c.dossier_container_unit_id)))`,
    [unitIds, lineIds],
  );
}

async function deleteUnits(client, ids) {
  if (!ids.length) return 0;
  const { rowCount } = await client.query("DELETE FROM dossier_container_unit WHERE dossier_container_unit_id = ANY($1::uuid[])", [ids]);
  return rowCount;
}

/** The boxes left on a deleted line go with it, by foreign key: move one to its
 *  new line BEFORE its old line is deleted. */
async function deleteLines(client, ids) {
  if (!ids.length) return 0;
  const { rowCount } = await client.query("DELETE FROM dossier_container_line WHERE dossier_container_line_id = ANY($1::uuid[])", [ids]);
  return rowCount;
}

/** What a save may write on a line and on a box. */
const LINE_COLUMNS = new Set(["seq", "container_type_ref_id", "load_mode_ref_id", "qty", "gross_weight_kg", "volume_cbm", "notes"]);
const UNIT_COLUMNS = new Set([
  "dossier_container_line_id", "container_no", "seal_no", "tare_kg", "gross_weight_kg", "temperature_c",
  "imdg_class", "discharged_on", "out_of_port_on", "returned_on", "notes",
]);
/** Only what the caller SAID: a key it left out keeps what the file had. */
const said = (row, columns) => Object.fromEntries(Object.entries(row).filter(([k, v]) => columns.has(k) && v !== undefined));

const updateLine = (client, id, line) =>
  updateOne(client, "dossier_container_line", "dossier_container_line_id", id, said(line, LINE_COLUMNS), "*", LINE_COLUMNS);
const updateUnit = (client, id, unit) =>
  updateOne(client, "dossier_container_unit", "dossier_container_unit_id", id, said(unit, UNIT_COLUMNS), "*", UNIT_COLUMNS);

async function insertLine(client, dossierId, l) {
  const { rows } = await client.query(
    `INSERT INTO dossier_container_line
       (dossier_id, seq, container_type_ref_id, load_mode_ref_id, qty, gross_weight_kg, volume_cbm, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [
      dossierId,
      l.seq ?? 0,
      l.container_type_ref_id,
      l.load_mode_ref_id ?? null,
      l.qty ?? 1,
      l.gross_weight_kg ?? null,
      l.volume_cbm ?? null,
      l.notes ?? null,
    ],
  );
  return rows[0];
}

async function insertUnit(client, dossierId, lineId, u) {
  const { rows } = await client.query(
    `INSERT INTO dossier_container_unit
       (dossier_container_line_id, dossier_id, container_no, seal_no, tare_kg, gross_weight_kg,
        temperature_c, imdg_class, discharged_on, out_of_port_on, returned_on, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [
      lineId,
      dossierId,
      u.container_no ?? null,
      u.seal_no ?? null,
      u.tare_kg ?? null,
      u.gross_weight_kg ?? null,
      u.temperature_c ?? null,
      u.imdg_class ?? null,
      u.discharged_on ?? null,
      u.out_of_port_on ?? null,
      u.returned_on ?? null,
      u.notes ?? null,
    ],
  );
  return rows[0];
}

module.exports = { refsOfKind, onLiveNotes, releaseFromNotes, deleteUnits, deleteLines, insertLine, updateLine, insertUnit, updateUnit };
