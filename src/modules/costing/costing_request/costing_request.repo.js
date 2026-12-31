/**
 * Costing requests (ENG-04): SQL only. The rules are the service's.
 *
 * Every read joins the request it prices and the company row it sits on, so
 * the queue reads "SLAS-SQ-2026-0012 · Example Trading · Sea Freight Import" without a
 * second call, and Operations never need Leads to know what they are pricing.
 */
"use strict";

const { identityPrefix } = require("../../../shared/db/identity-schema");
const { sentBackAtSql, sentBackWhySql } = require("../costing/sent-back.sql");
const { sortable } = require("../../../shared/records/changed-at");

/**
 * The containers the request asks for (15610, E2E-18), as Operations read
 * them: "2 × 40' High Cube, 1 × 20' Dry", in each language. A type no longer
 * in the registry is left out rather than shown as an id.
 */
const containersText = (lang) => `(
  SELECT string_agg((x.item->>'qty') || ' × ' || ${lang === "fr" ? "COALESCE(dr.name_fr, dr.name_en, dr.code)" : "COALESCE(dr.name_en, dr.name_fr, dr.code)"}, ', ' ORDER BY x.n)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(qr.containers) = 'array' THEN qr.containers ELSE '[]'::jsonb END)
         WITH ORDINALITY AS x(item, n)
    JOIN dictionary_ref dr ON dr.kind = 'CONTAINER_TYPE' AND dr.ref_id::text = x.item->>'container_type_ref_id'
)`;
const CONTAINERS_TEXT = `${containersText("en")} AS containers_en, ${containersText("fr")} AS containers_fr`;

/** The queue's columns: the ask, its request, its company, the people. */
const COLUMNS = `cr.*,
  qr.public_ref, qr.title AS request_title, qr.stage AS request_stage, qr.service_type_id,
  qr.origin_location, qr.destination_location, qr.cargo_description, qr.estimated_weight,
  qr.incoterm, qr.file_details,
  qr.package_count, qr.package_sizes, qr.volume_cbm, qr.collection_location, qr.delivery_location,
  ${CONTAINERS_TEXT},
  st.name_en AS service_name_en, st.name_fr AS service_name_fr,
  l.company_name, l.client_id,
  c.doc_number AS costing_doc_number, c.status AS costing_status,
  ${sentBackAtSql("c")} AS costing_sent_back_at, ${sentBackWhySql("c")} AS costing_sent_back_why`;

const FROM = `costing_request cr
  JOIN quote_request qr ON qr.quote_request_id = cr.quote_request_id
  LEFT JOIN lead l ON l.lead_id = COALESCE(cr.lead_id, qr.lead_id)
  LEFT JOIN service_type st ON st.service_type_id = qr.service_type_id
  LEFT JOIN costing c ON c.costing_id = cr.costing_id`;

/** The people on a row, by name: identity data, read from the live schema. */
async function withNames(client, rows) {
  const ids = new Set();
  for (const r of rows) {
    for (const k of ["requested_by", "assigned_to", "priced_by"]) if (r[k]) ids.add(r[k]);
    for (const w of r.watcher_ids || []) ids.add(w);
    if (r.costing_sent_back_why?.by) ids.add(r.costing_sent_back_why.by);
  }
  if (!ids.size) return rows;
  const id = await identityPrefix(client);
  const { rows: users } = await client.query(
    `SELECT user_id, full_name, email FROM ${id}person_seen WHERE user_id = ANY($1::uuid[])`,
    [[...ids]],
  );
  const name = new Map(users.map((u) => [u.user_id, u.full_name || u.email || null]));
  return rows.map(({ costing_sent_back_why: why, ...r }) => ({
    ...r,
    costing_sent_back_by_name: why?.by ? name.get(why.by) || null : null,
    costing_sent_back_reason: why?.reason || null,
    requested_by_name: r.requested_by ? name.get(r.requested_by) || null : null,
    assigned_to_name: r.assigned_to ? name.get(r.assigned_to) || null : null,
    priced_by_name: r.priced_by ? name.get(r.priced_by) || null : null,
    watchers: (r.watcher_ids || []).map((w) => ({ user_id: w, name: name.get(w) || null })),
  }));
}

async function get(client, id) {
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE cr.costing_request_id = $1`, [id]);
  return rows[0] ? (await withNames(client, rows))[0] : null;
}

/** Locked for a write, so two officers starting at once make one costing. */
async function lock(client, id) {
  const { rows } = await client.query("SELECT * FROM costing_request WHERE costing_request_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

/** The live ask on a request (OPEN or IN_PROGRESS), if any. */
async function liveForRequest(client, quoteRequestId) {
  const { rows } = await client.query(
    "SELECT * FROM costing_request WHERE quote_request_id = $1 AND status IN ('OPEN', 'IN_PROGRESS') LIMIT 1",
    [quoteRequestId],
  );
  return rows[0] || null;
}

/** The ask a costing answers, the latest when it answered more than one. */
async function forCosting(client, costingId) {
  const { rows } = await client.query(
    "SELECT * FROM costing_request WHERE costing_id = $1 ORDER BY created_at DESC LIMIT 1",
    [costingId],
  );
  return rows[0] || null;
}

/** Every ask on one company's requests, newest first: the lead's record reads them. */
async function forLead(client, leadId) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM ${FROM}
      WHERE qr.lead_id = $1
      ORDER BY cr.created_at DESC`,
    [leadId],
  );
  return withNames(client, rows);
}

async function insert(client, r) {
  const { rows } = await client.query(
    `INSERT INTO costing_request (quote_request_id, lead_id, status, note, due_at, requested_by, assigned_to, watcher_ids)
     VALUES ($1, $2, 'OPEN', $3, $4, $5, $6, $7::uuid[])
     RETURNING *`,
    [r.quote_request_id, r.lead_id || null, r.note || null, r.due_at, r.requested_by || null, r.assigned_to || null, r.watcher_ids || []],
  );
  return rows[0];
}

const PATCHABLE = new Set(["status", "assigned_to", "task_id", "costing_id", "priced_at", "priced_by", "cancelled_at", "cancelled_by"]);

async function update(client, id, patch) {
  const keys = Object.keys(patch).filter((k) => PATCHABLE.has(k));
  if (!keys.length) return lock(client, id);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const { rows } = await client.query(
    `UPDATE costing_request SET ${sets.join(", ")}, updated_at = now() WHERE costing_request_id = $1 RETURNING *`,
    [id, ...keys.map((k) => patch[k])],
  );
  return rows[0] || null;
}

/** The queue's WHERE, shared by its rows, its total and its tiles. */
function where(q = {}, userId = null) {
  const params = [];
  const wh = [];
  const view = q.view || "open";
  if (view === "open") wh.push("cr.status IN ('OPEN', 'IN_PROGRESS')");
  if (view === "mine") {
    params.push(userId);
    wh.push(`cr.status IN ('OPEN', 'IN_PROGRESS') AND cr.assigned_to = $${params.length}`);
  }
  if (view === "priced") wh.push("cr.status = 'PRICED'");
  if (q.q) {
    params.push(q.q);
    const i = params.length;
    wh.push(`(strpos(search_fold(l.company_name), search_fold($${i})) > 0
      OR strpos(search_fold(qr.public_ref), search_fold($${i})) > 0
      OR strpos(search_fold(qr.title), search_fold($${i})) > 0)`);
  }
  return { where: wh.length ? "WHERE " + wh.join(" AND ") : "", params };
}

const ORDER = sortable("costing_request", "cr", { due_at: "cr.due_at", created_at: "cr.created_at" });

/** One page of the queue, soonest deadline first while working; the last changed first after. */
async function list(client, q = {}, { userId = null } = {}) {
  const limit = Math.min(Number(q.limit) || 50, 200);
  const offset = Number(q.offset) || 0;
  const { where: w, params } = where(q, userId);
  const order = ORDER.by(q, q.view === "priced" || q.view === "all" ? "changed_at DESC" : "cr.due_at ASC, cr.created_at");
  const { rows } = await client.query(
    `SELECT ${COLUMNS}, ${ORDER.changed} FROM ${FROM} ${w} ORDER BY ${order}, cr.costing_request_id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    params.concat([limit, offset]),
  );
  const { rows: t } = await client.query(`SELECT count(*)::int AS n FROM ${FROM} ${w}`, params);
  return { rows: await withNames(client, rows), total: t[0] ? t[0].n : 0, limit, offset };
}

/**
 * The four tiles (owner Q5: "a counter and about 4 KPIs"): New (nobody has it
 * yet), Due Today, Overdue, and Priced This Week. Over the whole queue, never
 * the page: a tile that counts the 50 rows on screen is a wrong tile.
 */
async function kpis(client, { todayEnd, weekStart }) {
  const { rows } = await client.query(
    `SELECT count(*) FILTER (WHERE status = 'OPEN' AND assigned_to IS NULL)::int AS new,
            count(*) FILTER (WHERE status IN ('OPEN', 'IN_PROGRESS') AND due_at >= now() AND due_at < $1::timestamptz)::int AS due_today,
            count(*) FILTER (WHERE status IN ('OPEN', 'IN_PROGRESS') AND due_at < now())::int AS overdue,
            count(*) FILTER (WHERE status = 'PRICED' AND priced_at >= $2::timestamptz)::int AS priced_this_week,
            count(*) FILTER (WHERE status IN ('OPEN', 'IN_PROGRESS'))::int AS open
       FROM costing_request`,
    [todayEnd, weekStart],
  );
  return rows[0] || { new: 0, due_today: 0, overdue: 0, priced_this_week: 0, open: 0 };
}

/** Whether a costing has a line yet: an empty sheet is not a price. */
async function costingLineCount(client, costingId) {
  const { rows } = await client.query("SELECT count(*)::int AS n FROM costing_line WHERE costing_id = $1", [costingId]);
  return rows[0] ? rows[0].n : 0;
}

/** A costing's status, read before its price goes to Sales. */
async function costingStatus(client, costingId) {
  const { rows } = await client.query("SELECT status FROM costing WHERE costing_id = $1", [costingId]);
  return rows[0] ? rows[0].status : null;
}

/** The request with what a costing ask reads: its stage, its company, its service. */
async function requestFor(client, quoteRequestId) {
  const { rows } = await client.query(
    `SELECT qr.quote_request_id, qr.lead_id, qr.stage, qr.public_ref, qr.title, qr.service_type_id, qr.file_details,
            qr.owner_user_id, qr.entity_id, l.company_name, l.owner_user_id AS lead_owner_user_id, l.entity_id AS lead_entity_id
       FROM quote_request qr
       LEFT JOIN lead l ON l.lead_id = qr.lead_id
      WHERE qr.quote_request_id = $1`,
    [quoteRequestId],
  );
  return rows[0] || null;
}

/* ── who was told (15766) ──────────────────────────────────────────────────── */

/** One row per person about to be told; `bell` and `chat` are set as each goes. */
async function insertNotices(client, { id, kind, userIds, sentBy = null }) {
  if (!userIds.length) return [];
  const { rows } = await client.query(
    `INSERT INTO costing_request_notice (costing_request_id, kind, user_id, sent_by)
     SELECT $1::uuid, $2::text, u.user_id, $4::uuid FROM unnest($3::uuid[]) AS u(user_id)
     RETURNING costing_request_notice_id, user_id, created_at`,
    [id, kind, userIds, sentBy],
  );
  return rows;
}

async function markNotice(client, noticeId, { bell, chat }) {
  await client.query(
    "UPDATE costing_request_notice SET bell = $2, chat = $3 WHERE costing_request_notice_id = $1",
    [noticeId, Boolean(bell), Boolean(chat)],
  );
}

/** Everyone told about these requests, by name, oldest first. */
async function noticesFor(client, ids) {
  if (!ids.length) return [];
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT n.costing_request_id, n.kind, n.user_id, n.sent_by, n.bell, n.chat, n.created_at,
            COALESCE(u.full_name, u.email) AS user_name, COALESCE(s.full_name, s.email) AS sent_by_name
       FROM costing_request_notice n
       LEFT JOIN ${id}person_seen u ON u.user_id = n.user_id
       LEFT JOIN ${id}person_seen s ON s.user_id = n.sent_by
      WHERE n.costing_request_id = ANY($1::uuid[])
      ORDER BY n.created_at, COALESCE(u.full_name, u.email)`,
    [ids],
  );
  return rows;
}

/** When Remind was last used on this request, or null. */
async function lastReminder(client, id) {
  const { rows } = await client.query(
    "SELECT max(created_at) AS at FROM costing_request_notice WHERE costing_request_id = $1 AND kind = 'REMINDER'",
    [id],
  );
  return rows[0] ? rows[0].at : null;
}

/* ── the papers on the request ─────────────────────────────────────────────── */

/** The documents filed on the request this ask prices, the main one first. */
async function documentsOf(client, id) {
  const { rows } = await client.query(
    `SELECT a.vault_id AS doc_id, v.original_name AS name, a.kind, a.document_kind, a.created_at
       FROM costing_request cr
       JOIN quote_request_attachment a ON a.quote_request_id = cr.quote_request_id
       JOIN document_vault v ON v.doc_id = a.vault_id
      WHERE cr.costing_request_id = $1
      ORDER BY (a.kind = 'PRIMARY') DESC, a.created_at`,
    [id],
  );
  return rows;
}

/** Whether this document is one of them: what opening it is checked against. */
async function hasDocument(client, id, docId) {
  const { rows } = await client.query(
    `SELECT 1
       FROM costing_request cr
       JOIN quote_request_attachment a ON a.quote_request_id = cr.quote_request_id
      WHERE cr.costing_request_id = $1 AND a.vault_id = $2
      LIMIT 1`,
    [id, docId],
  );
  return rows.length > 0;
}

async function setFileDetails(client, quoteRequestId, details) {
  await client.query(
    "UPDATE quote_request SET file_details = $2::jsonb, updated_at = now() WHERE quote_request_id = $1",
    [quoteRequestId, JSON.stringify(details || {})],
  );
}

/** The officer who had the request's costing to price, on the newest ask not withdrawn. */
async function officerFor(client, quoteRequestId) {
  const { rows } = await client.query(
    `SELECT assigned_to FROM costing_request
      WHERE quote_request_id = $1 AND status <> 'CANCELLED' AND assigned_to IS NOT NULL
      ORDER BY created_at DESC LIMIT 1`,
    [quoteRequestId],
  );
  return rows[0] ? rows[0].assigned_to : null;
}

module.exports = {
  officerFor,
  get, lock, liveForRequest, forCosting, forLead, insert, update, list, kpis, costingLineCount, costingStatus, requestFor, setFileDetails,
  insertNotices, markNotice, noticesFor, lastReminder, documentsOf, hasDocument,
};
