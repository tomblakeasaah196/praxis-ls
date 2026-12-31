/**
 * Cycle count repository (MOD-38). Stock audits per location. Joins the location
 * for context and filters by location.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, listed, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const insert = (client, data) => insertOne(client, "cycle_count", data);
const findById = (client, id) => getById(client, "cycle_count", "cycle_count_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "cycle_count", "cycle_count_id", id, fields, "*", null);
}

const ORDER = sortable("cycle_count", "cc", { created_at: "cc.created_at" });

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.location_id) { params.push(q.location_id); wh.push("cc.location_id = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "cc.cycle_count_id");
  const { rows } = await client.query(
    `SELECT cc.*, wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard, ${ORDER.changed}, ${TOTAL_COL}
       FROM cycle_count cc
       LEFT JOIN warehouse_location wl ON wl.location_id = cc.location_id
       ${where}
      ORDER BY ${first}${ORDER.by(q, "cc.created_at DESC")}, cc.cycle_count_id
      LIMIT $1 OFFSET $2`,
    params,
  );
  return listed(rows, { limit, offset });
}

module.exports = { insert, findById, update, list };
