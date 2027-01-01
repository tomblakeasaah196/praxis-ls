/**
 * Asset repository (MOD-54). Fixed assets + their depreciation schedule rows.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const insert = (client, data) => insertOne(client, "asset", data);
const findById = (client, id) => getById(client, "asset", "asset_id", id);

/** The asset, held until the caller's transaction ends. */
async function lockById(client, id) {
  const { rows } = await client.query("SELECT * FROM asset WHERE asset_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "asset", "asset_id", id, fields, "*", null);
}

const STATUSES = ["ACTIVE", "DISPOSED"];

/** What Accounting › Assets counts above its list: how many in each status, and what they cost, whatever status is shown. */
async function figuresOf(client, { where, params }) {
  const counts = await countByStatus(client, { column: "a.status", from: "asset a", where, params, statuses: STATUSES });
  const { rows } = await client.query(`SELECT COALESCE(SUM(a.acquisition_cost), 0)::float AS cost FROM asset a ${where.length ? "WHERE " + where.join(" AND ") : ""}`, params);
  return { ...counts, cost: rows[0].cost };
}

/** One asset with the company that holds it, for its page. */
async function inFull(client, id) {
  const { rows } = await client.query(
    `SELECT a.*, COALESCE(e.trading_name, e.legal_name) AS company_name
       FROM asset a LEFT JOIN corporate_entity e ON e.entity_id = a.entity_id WHERE a.asset_id = $1`, [id]);
  return rows[0] || null;
}

const ORDER = sortable("asset", "a", { acquired_on: "a.acquired_on" });

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [];
  const wh = [];
  if (q.entity_id) { params.push(q.entity_id); wh.push("a.entity_id = $" + params.length); }
  if (q.q) { params.push(`%${q.q}%`); wh.push(`(a.label ILIKE $${params.length} OR a.tag ILIKE $${params.length})`); }
  const figures = await figuresOf(client, { where: [...wh], params: [...params] });
  if (q.status) { params.push(q.status); wh.push("a.status = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "a.asset_id");
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT a.*, ${ORDER.changed}, ${TOTAL_COL} FROM asset a ${where}
      ORDER BY ${first}${ORDER.by(q, "a.acquired_on DESC, a.created_at DESC")}, a.asset_id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const found = listed(rows, { limit, offset });
  return sameList(found, found, figures);
}

const insertScheduleRow = (client, row) => insertOne(client, "depreciation_schedule", row);

async function listSchedule(client, assetId) {
  const { rows } = await client.query(
    "SELECT * FROM depreciation_schedule WHERE asset_id = $1 ORDER BY period_code",
    [assetId],
  );
  return rows;
}

async function scheduleRow(client, assetId, periodCode) {
  const { rows } = await client.query(
    "SELECT * FROM depreciation_schedule WHERE asset_id = $1 AND period_code = $2",
    [assetId, periodCode],
  );
  return rows[0] || null;
}

async function markPosted(client, depreciationId, { entryId, amount }) {
  const { rows } = await client.query(
    "UPDATE depreciation_schedule SET posted = true, entry_id = $2, amount = $3 WHERE depreciation_id = $1 RETURNING *",
    [depreciationId, entryId, amount],
  );
  return rows[0] || null;
}

/** Accumulated depreciation already posted for an asset. */
async function accumulatedPosted(client, assetId) {
  const { rows } = await client.query(
    "SELECT coalesce(sum(amount),0) AS acc FROM depreciation_schedule WHERE asset_id = $1 AND posted = true",
    [assetId],
  );
  return Number(rows[0].acc || 0);
}

module.exports = { insert, findById, inFull, lockById, update, list, insertScheduleRow, listSchedule, scheduleRow, markPosted, accumulatedPosted };
