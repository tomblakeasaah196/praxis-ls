/**
 * Appraisal repository (MOD-13). Performance ratings against KPI targets. Joins
 * the linked kpi_target so the service can compute attainment, and filters by
 * employee/period.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");

const insert = (client, data) => insertOne(client, "appraisal", data);
const findById = (client, id) => getById(client, "appraisal", "appraisal_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "appraisal", "appraisal_id", id, fields, "*", null);
}

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.employee_id) { params.push(q.employee_id); wh.push("a.employee_id = $" + params.length); }
  if (q.period_code) { params.push(q.period_code); wh.push("a.period_code = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT a.*, e.full_name AS employee_name, kt.metric, kt.target_value, kt.weight, kt.scale_max,
            c.name AS cycle_name
       FROM appraisal a
       LEFT JOIN employee e ON e.employee_id = a.employee_id
       LEFT JOIN kpi_target kt ON kt.kpi_target_id = a.kpi_target_id
       LEFT JOIN appraisal_cycle c ON c.appraisal_cycle_id = a.appraisal_cycle_id
       ${where}
      ORDER BY a.period_code DESC, e.full_name
      LIMIT $1 OFFSET $2`,
    params,
  );
  return rows;
}

/**
 * A page of KPI ratings and their true total.
 *
 * `rated` leaves out the empty line a round opens for every KPI of every person:
 * those are for the employee to rate themselves, and listing hundreds of rows of
 * dashes would bury the ratings that exist. `q` matches the person, the KPI and
 * the round, by its name or its code.
 */
async function listPage(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.employee_id) { params.push(q.employee_id); wh.push("a.employee_id = $" + params.length); }
  if (q.period_code) { params.push(q.period_code); wh.push("a.period_code = $" + params.length); }
  if (String(q.rated || "") === "1") wh.push("a.rating IS NOT NULL");
  const text = String(q.q || "").trim();
  if (text) {
    params.push("%" + text + "%");
    const n = params.length;
    wh.push(`(e.full_name ILIKE $${n} OR kt.metric ILIKE $${n} OR a.period_code ILIKE $${n} OR c.name ILIKE $${n})`);
  }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT a.*, e.full_name AS employee_name, kt.metric, kt.target_value, kt.weight, kt.scale_max,
            c.name AS cycle_name, ${TOTAL_COL}
       FROM appraisal a
       LEFT JOIN employee e ON e.employee_id = a.employee_id
       LEFT JOIN kpi_target kt ON kt.kpi_target_id = a.kpi_target_id
       LEFT JOIN appraisal_cycle c ON c.appraisal_cycle_id = a.appraisal_cycle_id
       ${where}
      ORDER BY a.period_code DESC, e.full_name
      LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

/** The round's own name ("Second Half Review 2026"), for words a person reads. */
async function cycleName(client, cycleId) {
  if (!cycleId) return null;
  const { rows } = await client.query("SELECT name FROM appraisal_cycle WHERE appraisal_cycle_id = $1", [cycleId]);
  return rows[0] ? rows[0].name : null;
}

/** The KPI target a rating is measured against (target_value + weight). */
async function getTarget(client, kpiTargetId) {
  return getById(client, "kpi_target", "kpi_target_id", kpiTargetId);
}

module.exports = { insert, findById, update, list, listPage, getTarget, cycleName };
