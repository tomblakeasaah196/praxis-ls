/**
 * SOP repository (MOD-16). Standard-operating-procedure documents and their
 * versions: each version is its own row, tied to the first by `version_of`.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

/** The name the register gives a procedure that has no category. */
const UNCATEGORISED = "Uncategorised";

const insert = (client, data) => insertOne(client, "sop_document", data);
const findById = (client, id) => getById(client, "sop_document", "sop_document_id", id);

/** Which procedure a row is a version of. */
const FAMILY = (alias) => `coalesce(${alias}.version_of, ${alias}.sop_document_id)`;

/** A procedure is ONE line of the register, however many versions it has had:
 *  the one in force, or the last one when none is. */
const LEADS = `NOT EXISTS (
  SELECT 1 FROM sop_document n
   WHERE ${FAMILY("n")} = ${FAMILY("s")} AND n.sop_document_id <> s.sop_document_id
     AND (n.is_active, n.version_no) > (s.is_active, s.version_no))`;

/** The row, held until the change is saved: two people starting a new version
 *  at once must not both succeed. */
async function lock(client, id) {
  const { rows } = await client.query("SELECT * FROM sop_document WHERE sop_document_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

/** Every version of the procedure this row belongs to, newest first. */
async function versions(client, row) {
  const { rows } = await client.query(
    `SELECT s.sop_document_id, s.version_no, s.is_active, s.effective_on, s.pdf_vault_id
       FROM sop_document s WHERE ${FAMILY("s")} = $1 ORDER BY s.version_no DESC`,
    [row.version_of || row.sop_document_id],
  );
  return rows;
}

/** What points at one version points at another: house rules, onboarding
 *  templates, and the tasks still to do on checklists still open. A task
 *  already ticked keeps the version it was done from. */
async function moveLinks(client, fromId, toId) {
  await client.query("UPDATE hr_rule SET sop_document_id = $2 WHERE sop_document_id = $1", [fromId, toId]);
  await client.query("UPDATE onboarding_template_item SET sop_document_id = $2 WHERE sop_document_id = $1", [fromId, toId]);
  await client.query(
    `UPDATE onboarding_item i SET sop_document_id = $2
       FROM onboarding_checklist c
      WHERE c.onboarding_checklist_id = i.onboarding_checklist_id
        AND c.status = 'OPEN' AND NOT i.is_done AND i.sop_document_id = $1`,
    [fromId, toId],
  );
}

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findById(client, id);
  return updateOne(client, "sop_document", "sop_document_id", id, fields, "*", null);
}

const ORDER = sortable("sop_document", "s", { name: "title", created_at: "s.created_at" });

/** Where a procedure stands, as the totals above the register say it and filter by it. */
const STATES = {
  ACTIVE: "s.is_active",
  ARCHIVED: "NOT s.is_active",
  UNWRITTEN: "coalesce(btrim(s.body_md), '') = ''",
};
const FIGURES = Object.entries(STATES).map(([name, sql]) => `(count(*) FILTER (WHERE ${sql}))::int AS ${name.toLowerCase()}`).join(", ");

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [];
  const wh = [LEADS];
  // The screen calls a procedure with no category "Uncategorised", so asking for
  // that means the rows with none.
  if (q.category === UNCATEGORISED) wh.push("category IS NULL");
  else if (q.category) { params.push(q.category); wh.push("category = $" + params.length); }
  if (q.active !== undefined) { params.push(q.active === "true" || q.active === true); wh.push("is_active = $" + params.length); }
  if (q.q) { params.push("%" + q.q + "%"); wh.push("(title ILIKE $" + params.length + " OR coalesce(category, '') ILIKE $" + params.length + ")"); }
  // Counted before the state narrows it: each total stays true while another one is pressed.
  const { rows: [figures] } = await client.query(
    `SELECT count(*)::int AS "all", ${FIGURES} FROM sop_document s WHERE ${wh.join(" AND ")}`,
    [...params],
  );
  if (Object.prototype.hasOwnProperty.call(STATES, q.state || "")) wh.push(STATES[q.state]);
  const first = focusFirst(q, params, "s.sop_document_id");
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT s.*, ${ORDER.changed}, ${TOTAL_COL} FROM sop_document s WHERE ${wh.join(" AND ")}
      ORDER BY ${first}${ORDER.by(q, "s.created_at DESC")}, sop_document_id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const procedures = listed(rows, { limit, offset });
  return sameList(procedures, procedures, figures);
}

/** What the figures above the register count, and the categories to filter by: every procedure, not the page in view. */
async function summary(client) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS total,
            (count(*) FILTER (WHERE is_active))::int AS active,
            (count(*) FILTER (WHERE body_md IS NOT NULL AND body_md <> ''))::int AS drafted,
            coalesce(array_agg(DISTINCT coalesce(category, $1)) , '{}') AS categories
       FROM sop_document s WHERE ${LEADS}`,
    [UNCATEGORISED],
  );
  const r = rows[0];
  return { ...r, categories: [...(r.categories || [])].sort() };
}

module.exports = { insert, findById, lock, versions, moveLinks, update, list, summary, UNCATEGORISED };
