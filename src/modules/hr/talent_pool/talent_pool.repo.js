/**
 * Talent pool repository (MOD-19). Candidate bench (optionally linked to a job
 * applicant). Adds skill/name search over the pool.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const insert = (client, data) => insertOne(client, "talent_pool", data);
const findById = (client, id) => getById(client, "talent_pool", "talent_pool_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "talent_pool", "talent_pool_id", id, fields, "*", null);
}

const ORDER = sortable("talent_pool", "talent_pool", { created_at: "created_at", last_considered_at: "last_considered_at" });

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  // Somebody removed from the bench is off this list; the recycle bin has them.
  const wh = ["is_active"];
  if (q.q) {
    params.push("%" + q.q + "%");
    const n = "$" + params.length;
    wh.push(`(full_name ILIKE ${n} OR skills ILIKE ${n} OR job_title ILIKE ${n} OR email::text ILIKE ${n} OR phone ILIKE ${n})`);
  }
  const where = "WHERE " + wh.join(" AND ");
  const { rows } = await client.query(
    `SELECT *, ${ORDER.changed}, ${TOTAL_COL} FROM talent_pool ${where} ORDER BY ${ORDER.by(q, "created_at DESC")}, talent_pool_id DESC LIMIT $1 OFFSET $2`,
    params,
  );
  // The shared list's shape: a plain array that carries its true count on
  // non-enumerable properties, which makeController reads into `meta`.
  const split = splitTotal(rows);
  Object.defineProperty(split.rows, "_total", { value: split.total, enumerable: false });
  Object.defineProperty(split.rows, "_page", { value: { limit, offset }, enumerable: false });
  return split.rows;
}

module.exports = { insert, findById, update, list };
