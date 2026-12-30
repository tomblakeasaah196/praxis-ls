"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, listed } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const crud = makeRepo({ table: "tax_declaration", pk: "tax_declaration_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
  // API F-28: this repo uses makeRepo's list unchanged, which honours only
  // limit/offset/q — any other key was silently ignored. Now it is named.
  filterable: [],
});

// Upsert on the natural key (entity_id, kind, period_code) — re-filing a period
// recomputes the same row rather than duplicating it.
async function upsertDeclaration(client, d) {
  const { rows } = await client.query(
    "INSERT INTO tax_declaration (entity_id, kind, period_code, computed_dataset, amount_due, status, due_on) " +
      "VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7) " +
      "ON CONFLICT (entity_id, kind, period_code) DO UPDATE SET " +
      "computed_dataset = EXCLUDED.computed_dataset, amount_due = EXCLUDED.amount_due, status = EXCLUDED.status, " +
      "due_on = COALESCE(EXCLUDED.due_on, tax_declaration.due_on), updated_at = now() RETURNING *",
    [d.entity_id || null, d.kind, d.period_code, JSON.stringify(d.computed_dataset || {}), d.amount_due, d.status || "COMPUTED", d.due_on || null]);
  return rows[0];
}
async function getDeclaration(client, id) {
  const { rows } = await client.query("SELECT * FROM tax_declaration WHERE tax_declaration_id = $1", [id]);
  return rows[0] || null;
}
const ORDER = sortable("tax_declaration", "tax_declaration", { period_code: "period_code", due_on: "due_on" });

/** The returns by the period they are for, the latest first. */
async function listDeclarations(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset]; const wh = [];
  if (q.entity_id) { params.push(q.entity_id); wh.push("entity_id = $" + params.length); }
  if (q.kind) { params.push(q.kind); wh.push("kind = $" + params.length); }
  if (q.status) { params.push(q.status); wh.push("status = $" + params.length); }
  if (q.period_code) { params.push(q.period_code); wh.push("period_code = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT *, ${ORDER.changed}, ${TOTAL_COL} FROM tax_declaration ${where} ORDER BY ${ORDER.by(q, "period_code DESC, created_at DESC")}, tax_declaration_id LIMIT $1 OFFSET $2`,
    params,
  );
  return listed(rows, { limit, offset });
}
async function setStatus(client, id, patch) {
  const params = [id, patch.status]; const sets = ["status = $2"];
  if (patch.filed_on !== undefined) { params.push(patch.filed_on); sets.push("filed_on = $" + params.length); }
  if (patch.filed_ref !== undefined) { params.push(patch.filed_ref); sets.push("filed_ref = $" + params.length); }
  const { rows } = await client.query(
    "UPDATE tax_declaration SET " + sets.join(", ") + ", updated_at = now() WHERE tax_declaration_id = $1 RETURNING *", params);
  return rows[0] || null;
}

module.exports = { ...crud, upsertDeclaration, getDeclaration, listDeclarations, setStatus };
