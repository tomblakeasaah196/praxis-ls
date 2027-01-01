/**
 * Driver licence repository (MOD-44). Licences per employee with expiry. Adds an
 * employee join, by-employee filter and the expiring-soon scan that feeds renewal
 * alerts (mirrors vehicle_compliance).
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, listed, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const insert = (client, data) => insertOne(client, "driver_license", data);
const findById = (client, id) => getById(client, "driver_license", "driver_license_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "driver_license", "driver_license_id", id, fields, "*", null);
}

const ORDER = sortable("driver_license", "dl", { expires_on: "dl.expires_on" });

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.employee_id) { params.push(q.employee_id); wh.push("dl.employee_id = $" + params.length); }
  if (q.license_class) { params.push(q.license_class); wh.push("dl.license_class = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "dl.driver_license_id");
  const { rows } = await client.query(
    `SELECT dl.*, e.full_name AS driver_name, ${ORDER.changed}, ${TOTAL_COL}
       FROM driver_license dl
       LEFT JOIN staff_seen e ON e.employee_id = dl.employee_id
       ${where}
      ORDER BY ${first}${ORDER.by(q, "dl.expires_on ASC NULLS LAST")}, dl.driver_license_id
      LIMIT $1 OFFSET $2`,
    params,
  );
  return listed(rows, { limit, offset });
}

/** Licences expiring within `days` (or already lapsed), soonest first. */
async function expiringWithin(client, days = 30) {
  const { rows } = await client.query(
    `SELECT dl.*, e.full_name AS driver_name,
            (dl.expires_on - (SELECT company_today())) AS days_left
       FROM driver_license dl
       LEFT JOIN staff_seen e ON e.employee_id = dl.employee_id
      WHERE dl.expires_on IS NOT NULL
        AND dl.expires_on <= (SELECT company_today()) + ($1 || ' days')::interval
      ORDER BY dl.expires_on ASC`,
    [String(days)],
  );
  return rows;
}

module.exports = { insert, findById, update, list, expiringWithin };
