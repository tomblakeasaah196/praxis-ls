/**
 * Succession plan repository (MOD-19). Role → incumbent/successor with a
 * readiness horizon. list() resolves the two employee FKs to names so the
 * board can render without a second round-trip.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");

const insert = (client, data) => insertOne(client, "succession_plan", data);
const findById = (client, id) => getById(client, "succession_plan", "succession_plan_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "succession_plan", "succession_plan_id", id, fields, "*", null);
}

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.q) { params.push("%" + q.q + "%"); wh.push("sp.role_title ILIKE $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT sp.*, inc.full_name AS incumbent_name, suc.full_name AS successor_name
       FROM succession_plan sp
       LEFT JOIN employee inc ON inc.employee_id = sp.incumbent_id
       LEFT JOIN employee suc ON suc.employee_id = sp.successor_id
       ${where}
      ORDER BY sp.role_title ASC LIMIT $1 OFFSET $2`,
    params,
  );
  return rows;
}

/**
 * A page of plans and their true total, for the Succession Plans sub-tab.
 *
 * `q` matches the role, the incumbent and the successor, so "Ama" finds the
 * plan she is named in as either; `readiness` narrows to one horizon. The
 * answer is the same shape as `list()`, plus the total.
 */
async function listPage(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  const text = String(q.q || "").trim();
  if (text) {
    params.push("%" + text + "%");
    const n = params.length;
    wh.push(`(sp.role_title ILIKE $${n} OR inc.full_name ILIKE $${n} OR suc.full_name ILIKE $${n})`);
  }
  if (q.readiness) { params.push(String(q.readiness)); wh.push("sp.readiness = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT sp.*, inc.full_name AS incumbent_name, suc.full_name AS successor_name, ${TOTAL_COL}
       FROM succession_plan sp
       LEFT JOIN employee inc ON inc.employee_id = sp.incumbent_id
       LEFT JOIN employee suc ON suc.employee_id = sp.successor_id
       ${where}
      ORDER BY sp.role_title ASC LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

module.exports = { insert, findById, update, list, listPage };
