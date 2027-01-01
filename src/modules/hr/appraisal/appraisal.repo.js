/**
 * Appraisal repository (MOD-13). Performance ratings against KPI targets. Joins
 * the linked kpi_target so the service can compute attainment, and filters by
 * employee/period.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, listed, sameList } = require("../../../shared/db/query-helpers");
const { countByStatus } = require("../../../shared/records/status-counts");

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

/** Where the reward of a rating stands, as the totals above the list say it and filter by it. */
const REWARDS = ["NONE", "PENDING", "APPLIED"];
const REWARD = "CASE WHEN ee.status IN ('PENDING', 'APPLIED') THEN ee.status ELSE 'NONE' END";

/**
 * A page of KPI ratings, the newest round first, and their true total.
 *
 * `rated` leaves out the empty line a round opens for every KPI of every person:
 * those are for the employee to rate themselves, and listing hundreds of rows of
 * dashes would bury the ratings that exist. `q` matches the person, the KPI and
 * the round, by its name or its code. `reward` keeps those with no reward, one
 * waiting for its payroll, or one paid.
 */
async function listPage(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [];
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
  const from = `appraisal a
       LEFT JOIN employee e ON e.employee_id = a.employee_id
       LEFT JOIN kpi_target kt ON kt.kpi_target_id = a.kpi_target_id
       LEFT JOIN appraisal_cycle c ON c.appraisal_cycle_id = a.appraisal_cycle_id
       LEFT JOIN employee_earning ee ON ee.source_ref = 'appraisal:' || a.appraisal_id`;
  const figures = await countByStatus(client, { column: REWARD, from, where: wh, params: [...params], statuses: REWARDS });
  if (REWARDS.includes(q.reward)) wh.push(`${REWARD} = '${q.reward}'`);
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT a.*, e.full_name AS employee_name, kt.metric, kt.target_value, kt.weight, kt.scale_max,
            c.name AS cycle_name, r.appraisal_review_id, ${TOTAL_COL}
       FROM ${from}
       LEFT JOIN appraisal_review r ON r.appraisal_cycle_id = a.appraisal_cycle_id AND r.employee_id = a.employee_id
       ${wh.length ? "WHERE " + wh.join(" AND ") : ""}
      ORDER BY coalesce(c.ends_on, a.created_at::date) DESC, e.full_name, a.appraisal_id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const ratings = listed(rows, { limit, offset });
  return sameList(ratings, ratings, figures);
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
