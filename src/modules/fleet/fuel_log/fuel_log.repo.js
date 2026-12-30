/**
 * Fuel log repository (MOD-43). Fuel fills per vehicle, optionally tagged to a
 * dossier for cost attribution. Adds by-vehicle/dossier listing, the last
 * odometer reading (monotonic guard) and a consumption summary.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, figureCols, listed, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const insert = (client, data) => insertOne(client, "fuel_log", data);
const findById = (client, id) => getById(client, "fuel_log", "fuel_log_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "fuel_log", "fuel_log_id", id, fields, "*", null);
}

/** What the screen adds up above one vehicle's fills: the distance is from its first reading to its last. */
const FIGURES = {
  litres: "SUM(f.litres)",
  cost: "SUM(f.cost)",
  first_km: "MIN(f.odometer)",
  last_km: "MAX(f.odometer)",
};

const ORDER = sortable("fuel_log", "f", { created_at: "f.created_at" });

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.vehicle_id) { params.push(q.vehicle_id); wh.push("f.vehicle_id = $" + params.length); }
  if (q.dossier_id) { params.push(q.dossier_id); wh.push("f.dossier_id = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "f.fuel_log_id");
  const { rows } = await client.query(
    `SELECT f.*, v.registration, ${ORDER.changed}, ${TOTAL_COL}${figureCols(FIGURES)}
       FROM fuel_log f
       LEFT JOIN vehicle v ON v.vehicle_id = f.vehicle_id
       ${where}
      ORDER BY ${first}${ORDER.by(q, "f.created_at DESC")}, f.fuel_log_id
      LIMIT $1 OFFSET $2`,
    params,
  );
  return listed(rows, { limit, offset }, FIGURES);
}

/** Highest odometer recorded for a vehicle (monotonic guard). */
async function lastOdometer(client, vehicleId) {
  const { rows } = await client.query(
    "SELECT max(odometer) AS odo FROM fuel_log WHERE vehicle_id = $1",
    [vehicleId],
  );
  return rows[0] && rows[0].odo !== null ? Number(rows[0].odo) : null;
}

/** Totals for a vehicle: litres, cost, distance span. */
async function summary(client, vehicleId) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS fills,
            coalesce(sum(litres),0) AS total_litres,
            coalesce(sum(cost),0)   AS total_cost,
            max(odometer) - min(odometer) AS distance
       FROM fuel_log WHERE vehicle_id = $1`,
    [vehicleId],
  );
  return rows[0];
}

module.exports = { insert, findById, update, list, lastOdometer, summary };
