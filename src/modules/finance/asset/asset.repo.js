/**
 * Asset repository (MOD-54). Fixed assets + their depreciation schedule rows.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, figureCols, listed, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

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

/** What Accounting › Assets counts above its list. */
const FIGURES = {
  active: "COUNT(*) FILTER (WHERE status = 'ACTIVE')",
  cost: "SUM(acquisition_cost)",
};

const ORDER = sortable("asset", "asset", { acquired_on: "acquired_on" });

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.entity_id) { params.push(q.entity_id); wh.push("entity_id = $" + params.length); }
  if (q.status) { params.push(q.status); wh.push("status = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "asset_id");
  const { rows } = await client.query(
    `SELECT *, ${ORDER.changed}, ${TOTAL_COL}${figureCols(FIGURES)} FROM asset ${where}
      ORDER BY ${first}${ORDER.by(q, "acquired_on DESC, created_at DESC")}, asset_id LIMIT $1 OFFSET $2`,
    params,
  );
  return listed(rows, { limit, offset }, FIGURES);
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

module.exports = { insert, findById, lockById, update, list, insertScheduleRow, listSchedule, scheduleRow, markPosted, accumulatedPosted };
