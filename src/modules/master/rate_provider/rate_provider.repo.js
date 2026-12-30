/** Rate provider repository (MOD-10) — carriers and rate-setting authorities. */
"use strict";
const { insertOne, updateOne, getById, page } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const WRITABLE = ["kind", "code", "name", "carrier_code", "country_code", "sort_order", "is_active"];
const insert = (client, data) => insertOne(client, "rate_provider", data, "*", WRITABLE);
const get = (client, id) => getById(client, "rate_provider", "rate_provider_id", id);
const update = (client, id, patch) => updateOne(client, "rate_provider", "rate_provider_id", id, patch, "*", WRITABLE);

/** The same carrier already there: by its code, or by its name, since a code 0634
 *  made from an old rate follows another rule. */
async function findSame(client, { kind, code, name }) {
  const { rows } = await client.query(
    "SELECT * FROM rate_provider WHERE kind = $1 AND (code = $2 OR lower(name) = lower($3)) ORDER BY is_active DESC LIMIT 1",
    [kind, code, name],
  );
  return rows[0] || null;
}

const ORDER = sortable("rate_provider", "rate_provider", { name: "name" });

async function list(client, q = {}) {
  const { limit, offset } = page({ ...q, limit: q.limit || 200 });
  const params = [limit, offset];
  const wh = [];
  // `kind` takes a comma-separated list: an inland carrier picker offers
  // TRUCKING and RAIL, which one value could not express and which the browser
  // should not have to fetch everything to filter down to.
  if (q.kind) {
    const kinds = String(q.kind).split(",").map((k) => k.trim().toUpperCase()).filter(Boolean);
    if (kinds.length) { params.push(kinds); wh.push("kind = ANY($" + params.length + ")"); }
  }
  if (q.active !== undefined) { params.push(q.active === "true" || q.active === true); wh.push("is_active = $" + params.length); }
  if (q.q) { params.push(`%${q.q}%`); wh.push(`(code::text ILIKE $${params.length} OR name ILIKE $${params.length})`); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT *, ${ORDER.changed} FROM rate_provider ${where}
      ORDER BY ${ORDER.by(q, "kind, sort_order, name")}, rate_provider_id LIMIT $1 OFFSET $2`,
    params,
  );
  return rows;
}

module.exports = { insert, get, update, findSame, list };
