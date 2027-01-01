/**
 * Cycle count repository (MOD-38). Stock audits per location. Joins the location
 * for context and filters by location.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const insert = (client, data) => insertOne(client, "cycle_count", data);
const findById = (client, id) => getById(client, "cycle_count", "cycle_count_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "cycle_count", "cycle_count_id", id, fields, "*", null);
}

const ORDER = sortable("cycle_count", "cc", { created_at: "cc.created_at" });

const FROM = `cycle_count cc
       LEFT JOIN warehouse_location wl ON wl.location_id = cc.location_id
       LEFT JOIN person_seen p ON p.user_id = cc.counted_by`;
/** The lines of a count: a list of them, or a sheet that holds one. */
const LINES = `CASE jsonb_typeof(cc.discrepancy) WHEN 'array' THEN cc.discrepancy
                 WHEN 'object' THEN CASE jsonb_typeof(cc.discrepancy->'lines') WHEN 'array' THEN cc.discrepancy->'lines' ELSE '[]'::jsonb END
                 ELSE '[]'::jsonb END`;
/** Does the shelf say something else than the books? As `summariseDiscrepancy` says it of one count. */
const RESULT = `CASE WHEN EXISTS (
      SELECT 1 FROM jsonb_array_elements(${LINES}) l
       WHERE COALESCE(NULLIF(l->>'counted', '')::numeric, 0) <> COALESCE(NULLIF(l->>'expected', '')::numeric, 0)
    ) THEN 'OFF' ELSE 'MATCHED' END`;
/** What the count found: what the totals above the list count. */
const RESULTS = ["MATCHED", "OFF"];
/** What `?q=` reads: its number, its slot and who counted. */
const SEARCHED = "concat_ws(' ', cc.doc_number, wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard, p.full_name)";

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [];
  const wh = [];
  if (q.location_id) { params.push(q.location_id); wh.push("cc.location_id = $" + params.length); }
  if (q.q) { params.push(`%${q.q}%`); wh.push(`${SEARCHED} ILIKE $${params.length}`); }
  // Counted before the result narrows it: each total stays true while another one is pressed.
  const figures = await countByStatus(client, { column: RESULT, from: FROM, where: [...wh], params: [...params], statuses: RESULTS });
  if (q.result) { params.push(q.result); wh.push(`${RESULT} = $${params.length}`); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "cc.cycle_count_id");
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT cc.*, wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard, p.full_name AS counted_by_name, ${ORDER.changed}, ${TOTAL_COL}
       FROM ${FROM}
       ${where}
      ORDER BY ${first}${ORDER.by(q, "cc.created_at DESC")}, cc.cycle_count_id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const counts = listed(rows, { limit, offset });
  return sameList(counts, counts, figures);
}

/** One count as its page shows it: its slot, who counted, and each thing counted by name. */
async function read(client, id) {
  const { rows } = await client.query(
    `SELECT cc.*, wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard, p.full_name AS counted_by_name,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                       'inventory_item_id', l->>'inventory_item_id',
                       'item', COALESCE(l->>'item', l->>'label', i.description, i.sku),
                       'sku', i.sku,
                       'expected', COALESCE(NULLIF(l->>'expected', '')::numeric, 0),
                       'counted', COALESCE(NULLIF(l->>'counted', '')::numeric, 0)) ORDER BY n)
                FROM jsonb_array_elements(${LINES}) WITH ORDINALITY AS x(l, n)
                LEFT JOIN inventory_item i ON i.inventory_item_id::text = l->>'inventory_item_id'
            ), '[]'::jsonb) AS lines
       FROM ${FROM}
      WHERE cc.cycle_count_id = $1`,
    [id],
  );
  return rows[0] || null;
}

module.exports = { insert, findById, update, list, read };
