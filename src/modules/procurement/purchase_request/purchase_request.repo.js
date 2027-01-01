/** Purchase-request repository (MOD-62). All SQL lives here. */
"use strict";
const { insertOne, updateOne, appendLine, getById, page, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { acrossTheWall } = require("../../../shared/db/viewer");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const insertPR = (client, data) => insertOne(client, "purchase_request", data);
const getPR = (client, id) => getById(client, "purchase_request", "pr_id", id);
const lockPR = async (client, id) => (await client.query("SELECT * FROM purchase_request WHERE pr_id = $1 FOR UPDATE", [id])).rows[0] || null;
const updatePR = (client, id, patch) => updateOne(client, "purchase_request", "pr_id", id, patch);
const deleteLines = (client, id) => client.query("DELETE FROM purchase_request_line WHERE pr_id = $1", [id]);
const insertLine = (client, data) => appendLine(client, "purchase_request_line", "pr_id", data);
const listLines = async (client, prId) =>
  (await client.query("SELECT * FROM purchase_request_line WHERE pr_id = $1 ORDER BY line_no NULLS FIRST, purchase_request_line_id", [prId])).rows;

async function setStatus(client, id, status) {
  const { rows } = await client.query("UPDATE purchase_request SET status = $2 WHERE pr_id = $1 RETURNING *", [id, status]);
  return rows[0] || null;
}
async function setDocNumber(client, id, docNumber) {
  const { rows } = await client.query("UPDATE purchase_request SET doc_number = $2 WHERE pr_id = $1 RETURNING *", [id, docNumber]);
  return rows[0] || null;
}
/** The company a request is for: its requester's, else the main one. */
const companyOf = acrossTheWall(async (client, id) => {
  const { rows } = await client.query(
    `SELECT e.entity_id FROM purchase_request pr
       JOIN app_user u ON u.user_id = pr.requested_by
       JOIN employee e ON e.employee_id = u.employee_id
      WHERE pr.pr_id = $1`,
    [id],
  );
  return (rows[0] && rows[0].entity_id) || require("../../master/corporate_entity/corporate_entity.repo").mainEntityId(client);
});
/** Who asked for it, by name. */
async function askedBy(client, id) {
  const { rows } = await client.query("SELECT u.full_name FROM purchase_request pr JOIN person_seen u ON u.user_id = pr.requested_by WHERE pr.pr_id = $1", [id]);
  return rows[0]?.full_name || null;
}
/** Did this person ask for it, or answer it when it waited for its approval? */
async function tookPart(client, id, userId) {
  const { rows } = await client.query(
    `SELECT 1 FROM purchase_request WHERE pr_id = $1::uuid AND requested_by = $2::uuid
      UNION ALL
     SELECT 1 FROM approval_task WHERE entity_ref = 'purchase_request:' || $1::text AND acted_by = $2::uuid
      LIMIT 1`,
    [id, userId],
  );
  return rows.length > 0;
}
/** Where a request can stand, as the totals above the list count them. */
const STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "ORDERED", "REJECTED"];
const ORDER = sortable("purchase_request", "pr", { created_at: "pr.created_at" });
/** Found by its number, its reason, its department, who asked (`u`) and what they asked for. The words are the query's parameter `n`. */
const says = (n) => `strpos(search_fold(concat_ws(' ', pr.doc_number, pr.justification, pr.department, u.full_name,
              (SELECT string_agg(l.label, ' ') FROM purchase_request_line l WHERE l.pr_id = pr.pr_id))), search_fold($${n}::text)) > 0`;
const words = (q) => String(q || "").trim() || null;
/** Refused, and not sent again yet: the last answer on a draft was no (services/workflow/refusal.js says why). */
const SENT_BACK = `(pr.status = 'DRAFT' AND 'REJECTED' = (
              SELECT a.status FROM approval_task a WHERE a.entity_ref = 'purchase_request:' || pr.pr_id AND a.status <> 'CANCELLED'
               ORDER BY (a.status = 'PENDING') DESC, a.created_at DESC, a.acted_at DESC NULLS LAST LIMIT 1)) IS TRUE AS sent_back`;
const TOTAL = "COALESCE((SELECT SUM(l.qty * l.unit_price) FROM purchase_request_line l WHERE l.pr_id = pr.pr_id), 0) AS total";

/**
 * `scopeIds` is the caller's scope closure (their organigramme nodes plus
 * everything beneath), or null when they have no assignment at all — in which
 * case they are unrestricted, as before. Record-level scope (audit finding A2);
 * this list is hand-written rather than makeRepo's, so it applies the same rule
 * itself.
 *
 * A request with a NULL scope stays visible to everyone: most records predate
 * the organigramme, and hiding them would empty a scoped user's list.
 */
async function listPR(client, q = {}, scopeIds = null) {
  const { limit, offset } = page(q);
  const params = [];
  const wh = ["1=1"];
  if (words(q.q)) { params.push(words(q.q)); wh.push(says(params.length)); }
  if (scopeIds) {
    params.push(scopeIds);
    wh.push(`(pr.scope_id IS NULL OR pr.scope_id = ANY($${params.length}::uuid[]))`);
  }
  // Before the status narrows it: each total stays true while another one is pressed.
  const from = "purchase_request pr LEFT JOIN person_seen u ON u.user_id = pr.requested_by";
  const counts = await countByStatus(client, { column: "pr.status", from, where: [...wh], params: [...params], statuses: STATUSES });
  if (q.status) { params.push(q.status); wh.push("pr.status = $" + params.length); }
  const first = focusFirst(q, params, "pr.pr_id");
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT pr.*, pr.doc_number AS ref, u.full_name AS asked_by, ${TOTAL}, ${SENT_BACK}, ${ORDER.changed}, ${TOTAL_COL}
       FROM ${from}
      WHERE ${wh.join(" AND ")}
      ORDER BY ${first}${ORDER.by(q, "pr.created_at DESC")}, pr.pr_id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const requests = listed(rows, { limit, offset });
  return sameList(requests, requests, counts);
}
/** The approved ones, the latest first: `id` for one of them, `q` reads the number, the reason, the department and the items. */
async function listToOrder(client, { id = null, q = null, limit = null, offset = 0 } = {}, scopeIds = null) {
  const at = page({ limit: limit || 20, offset });
  const { rows } = await client.query(
    `SELECT pr.pr_id, pr.doc_number AS ref, pr.department, pr.justification, pr.created_at::date::text AS asked_on, u.full_name AS asked_by
       FROM purchase_request pr LEFT JOIN person_seen u ON u.user_id = pr.requested_by
      WHERE pr.status = 'APPROVED' AND ($1::uuid IS NULL OR pr.pr_id = $1)
        AND ($2::uuid[] IS NULL OR pr.scope_id IS NULL OR pr.scope_id = ANY($2))
        AND ($3::text IS NULL OR ${says(3)})
      ORDER BY pr.created_at DESC, pr.pr_id LIMIT $4 OFFSET $5`,
    [id, scopeIds, words(q), at.limit, at.offset],
  );
  return rows;
}
/**
 * My purchase requests (TRX-72): the requests the person signed in raised,
 * newest first, each with its total so the list says what was asked for.
 * `userId` comes from the session, never from the query.
 */
async function listMine(client, userId, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset, userId];
  const wh = ["pr.requested_by = $3"];
  if (q.status) { params.push(q.status); wh.push("pr.status = $" + params.length); }
  const { rows } = await client.query(
    `SELECT pr.*, pr.doc_number AS ref,
            ${TOTAL}, ${SENT_BACK},
            (SELECT COUNT(*)::int FROM purchase_request_line l WHERE l.pr_id = pr.pr_id) AS line_count
       FROM purchase_request pr
      WHERE ${wh.join(" AND ")}
      ORDER BY pr.created_at DESC, pr.pr_id
      LIMIT $1 OFFSET $2`,
    params,
  );
  return rows;
}
module.exports = { insertPR, askedBy, tookPart, getPR, lockPR, updatePR, deleteLines, listToOrder, setStatus, setDocNumber, companyOf, listPR, listMine, insertLine, listLines };
