/**
 * SOP repository (MOD-16). Standard-operating-procedure documents with
 * versioning. Adds category/active filtering and a supersede helper (new version
 * deactivates the prior one).
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");

/** The name the register gives a procedure that has no category. */
const UNCATEGORISED = "Uncategorised";

const insert = (client, data) => insertOne(client, "sop_document", data);
const findById = (client, id) => getById(client, "sop_document", "sop_document_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "sop_document", "sop_document_id", id, fields, "*", null);
}

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  // The screen calls a procedure with no category "Uncategorised", so asking for
  // that means the rows with none.
  if (q.category === UNCATEGORISED) wh.push("category IS NULL");
  else if (q.category) { params.push(q.category); wh.push("category = $" + params.length); }
  if (q.active !== undefined) { params.push(q.active === "true" || q.active === true); wh.push("is_active = $" + params.length); }
  if (q.q) { params.push("%" + q.q + "%"); wh.push("(title ILIKE $" + params.length + " OR coalesce(category, '') ILIKE $" + params.length + ")"); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT *, ${TOTAL_COL} FROM sop_document ${where} ORDER BY title, version_no DESC, sop_document_id LIMIT $1 OFFSET $2`,
    params,
  );
  // The shared list's shape: a plain array that carries its true count on
  // non-enumerable properties, which makeController reads into `meta`.
  const split = splitTotal(rows);
  Object.defineProperty(split.rows, "_total", { value: split.total, enumerable: false });
  Object.defineProperty(split.rows, "_page", { value: { limit, offset }, enumerable: false });
  return split.rows;
}

/** What the figures above the register count, and the categories to filter by: every procedure, not the page in view. */
async function summary(client) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS total,
            (count(*) FILTER (WHERE is_active))::int AS active,
            (count(*) FILTER (WHERE body_md IS NOT NULL AND body_md <> ''))::int AS drafted,
            coalesce(array_agg(DISTINCT coalesce(category, $1)) , '{}') AS categories
       FROM sop_document`,
    [UNCATEGORISED],
  );
  const r = rows[0];
  return { ...r, categories: [...(r.categories || [])].sort() };
}

module.exports = { insert, findById, update, list, summary, UNCATEGORISED };
