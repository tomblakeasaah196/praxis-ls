/**
 * The Clients and Suppliers lists, one page at a time (audit X-01, X-02, A-06).
 *
 * The lists used to load the 50 newest records and search those 50 in the
 * browser by name, so client 51 could not be found and a ⌘K, notification or
 * approval link to an older record opened on "No client selected". They now
 * page from here, with the true total, and search the whole register.
 *
 *   q       name, legal name, trading name, reference, NIU, RCCM and email,
 *           and a code the party had before its codes were renumbered (NUM-02)
 *   order   name, then id: stable, so records created together (an import, the
 *           TEST data) no longer swap places on every load (X-02); or `?sort=`,
 *           by the day somebody last changed them (records/changed-at.js)
 *   usable  `usable=1`, suppliers only: the ones an order may be given to and a
 *           bill entered from, which are active, verified and approved. In the
 *           query, not on the form: a form that kept the usable ones of the
 *           first 50 offered none of the others (owner, 30/12/2026)
 *   merged  a merged duplicate (`merged_into_id` set) is history, not a record
 *           to work on: left out unless `include_merged=true` (A-06). It stays
 *           openable by id.
 */
"use strict";
const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

/** `%` and `_` typed in the box are characters, not wildcards. */
const likeOf = (s) => `%${String(s).trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

const SEARCHED = ["name", "legal_name", "trading_name", "ref", "niu", "rccm", "email"];

const KIND = { client_master: "client", supplier_master: "supplier" };

/** A code the party had before (written by numbering_setting.renumber.js). */
const formerCode = ({ table, pk }, n) =>
  `EXISTS (SELECT 1 FROM party_alias pa
            WHERE pa.party_kind = '${KIND[table]}' AND pa.party_id = ${table}.${pk}
              AND pa.kind = 'FORMER_CODE' AND pa.alias ILIKE $${n})`;

function build(spec, q = {}) {
  const params = [];
  const wh = [];
  if (q.entity_id) { params.push(q.entity_id); wh.push(`entity_id = $${params.length}`); }
  if (q.q && String(q.q).trim()) {
    params.push(likeOf(q.q));
    const n = params.length;
    wh.push(`(${[...SEARCHED.map((col) => `${col} ILIKE $${n}`), formerCode(spec, n)].join(" OR ")})`);
  }
  if (q.active !== undefined) { params.push(q.active === "true" || q.active === true); wh.push(`is_active = $${params.length}`); }
  if (q.registration_status) { params.push(String(q.registration_status).toUpperCase()); wh.push(`registration_status = $${params.length}`); }
  if (spec.table === "supplier_master" && String(q.usable || "") === "1") {
    wh.push("registration_status = 'ACTIVE' AND verification_status = 'VERIFIED' AND avl_status = 'APPROVED'");
  }
  if (!(q.include_merged === "true" || q.include_merged === true)) wh.push("merged_into_id IS NULL");
  return { params, where: wh.length ? `WHERE ${wh.join(" AND ")}` : "" };
}

/** One page and the total matching the filter. `table`/`pk` are constants from the repos. */
async function listPaged(client, { table, pk }, q = {}) {
  const { limit, offset } = page(q);
  const { params, where } = build({ table, pk }, q);
  const order = sortable(KIND[table], table, { name: "lower(name)" });
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT *, ${order.changed}, ${TOTAL_COL} FROM ${table} ${where}
      ORDER BY ${order.by(q, "lower(name) ASC")}, ${pk} ASC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return splitTotal(rows);
}

/** Bare rows: the pickers' and the AI's contract, unchanged in shape. */
async function list(client, spec, q = {}) {
  return (await listPaged(client, spec, q)).rows;
}

module.exports = { listPaged, list, likeOf, SEARCHED };
