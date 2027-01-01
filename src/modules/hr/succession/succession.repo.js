/**
 * Succession plan repository (MOD-19). Role → incumbent/successor with a
 * readiness horizon. list() resolves the two employee FKs to names so the
 * board can render without a second round-trip.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const insert = (client, data) => insertOne(client, "succession_plan", data);
const findById = (client, id) => getById(client, "succession_plan", "succession_plan_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "succession_plan", "succession_plan_id", id, fields, "*", null);
}

/** Both people by name, and whether each has left: a successor who is gone is
 *  not a successor, and the card used to go on naming them (PAY-24). */
const PEOPLE = `inc.full_name AS incumbent_name, suc.full_name AS successor_name,
            (coalesce(NOT inc.is_active, false) OR coalesce(inc.terminated_on < (SELECT company_today()), false)) AS incumbent_left,
            (coalesce(NOT suc.is_active, false) OR coalesce(suc.terminated_on < (SELECT company_today()), false)) AS successor_left`;

/** Gone for good. The archive note and the audit line keep what it said. */
async function remove(client, id) {
  const { rows } = await client.query("DELETE FROM succession_plan WHERE succession_plan_id = $1 RETURNING *", [id]);
  return rows[0] || null;
}

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.q) { params.push("%" + q.q + "%"); wh.push("sp.role_title ILIKE $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT sp.*, ${PEOPLE}
       FROM succession_plan sp
       LEFT JOIN employee inc ON inc.employee_id = sp.incumbent_id
       LEFT JOIN employee suc ON suc.employee_id = sp.successor_id
       ${where}
      ORDER BY sp.role_title ASC LIMIT $1 OFFSET $2`,
    params,
  );
  return rows;
}

const ORDER = sortable("succession_plan", "sp", { name: "sp.role_title" });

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
    `SELECT sp.*, ${PEOPLE}, ${ORDER.changed}, ${TOTAL_COL}
       FROM succession_plan sp
       LEFT JOIN employee inc ON inc.employee_id = sp.incumbent_id
       LEFT JOIN employee suc ON suc.employee_id = sp.successor_id
       ${where}
      ORDER BY ${ORDER.by(q, "sp.role_title ASC")}, sp.succession_plan_id LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

module.exports = { insert, findById, update, remove, list, listPage };
