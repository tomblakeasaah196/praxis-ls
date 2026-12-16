"use strict";
const { makeRepo } = require("../../../shared/crud/resource");

const crud = makeRepo({
  // SEC H3. immutable_ledger is append-only and carries a forbid_mutation
  // trigger, but the shared CRUD kit still exposed create/update against it
  // with an unfiltered body — including before_json/after_json and, since
  // 0499, the chain hashes. An EMPTY allow-list is the correct statement: no
  // column of the audit trail is writable by a request. The trigger is the
  // final authority; this makes the intent explicit and fails earlier.
  writable: [],
  table: "immutable_ledger",
  pk: "ledger_id",
  activeColumn: null,
  searchColumn: null,
  orderBy: "ledger_id DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
  // API F-28: this repo uses makeRepo's list unchanged, which honours only
  // limit/offset/q — any other key was silently ignored. Now it is named.
  filterable: [],
});

async function listSoftDeletes(client, q = {}) {
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
  const { rows } = await client.query(
    `SELECT * FROM soft_delete WHERE restored_at IS NULL ORDER BY deleted_at DESC LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  return rows;
}

async function getSoftDelete(client, id) {
  const { rows } = await client.query(`SELECT * FROM soft_delete WHERE soft_delete_id = $1`, [id]);
  return rows[0] || null;
}

/** Step 1 of maker-checker: anyone with edit rights flags "please restore
 *  this" — doesn't touch the underlying record yet. */
async function requestRestore(client, id, requestedBy) {
  const { rows } = await client.query(
    `UPDATE soft_delete SET restore_requested_by = $2
     WHERE soft_delete_id = $1 AND restored_at IS NULL
     RETURNING *`,
    [id, requestedBy],
  );
  return rows[0] || null;
}

/** Step 2: a different admin actually confirms it (enforced by the
 *  service layer AND the DB's CHECK (restored_by <> deleted_by)). */
async function markRestored(client, id, restoredBy) {
  const { rows } = await client.query(
    `UPDATE soft_delete SET restored_by = $2, restored_at = now()
     WHERE soft_delete_id = $1 AND restored_at IS NULL
     RETURNING *`,
    [id, restoredBy],
  );
  return rows[0] || null;
}

/** table/pk/activeColumn always come from entity-registry.js (derived from
 *  our own module configs at boot, never from request input) — safe to
 *  interpolate directly, same trust boundary as query-helpers.js. */
async function rowExists(client, table, pk, id) {
  const { rows } = await client.query(`SELECT 1 FROM ${table} WHERE ${pk} = $1`, [id]);
  return rows.length > 0;
}

async function reactivate(client, table, pk, activeColumn, id) {
  const { rowCount } = await client.query(`UPDATE ${table} SET ${activeColumn} = true WHERE ${pk} = $1`, [
    id,
  ]);
  return rowCount > 0;
}

/** Fallback for a record that's actually gone from its table (nothing in
 *  this codebase does a real DELETE today — archive() only ever flips
 *  activeColumn — but payload_json exists precisely so this stays
 *  recoverable if that ever changes). */
async function reinsertFromPayload(client, table, payload) {
  const keys = Object.keys(payload || {});
  if (keys.length === 0) return;
  const cols = keys.join(", ");
  const params = keys.map((_, i) => `$${i + 1}`).join(", ");
  await client.query(`INSERT INTO ${table} (${cols}) VALUES (${params}) ON CONFLICT DO NOTHING`, keys.map((k) => payload[k]));
}

// ── Access reviews (4.1) ──
async function createReview(client, { name, createdBy }) {
  const { rows } = await client.query(
    "INSERT INTO access_review (name, created_by) VALUES ($1,$2) RETURNING *", [name, createdBy || null]);
  return rows[0];
}
/** Snapshot every ACTIVE user's roles into entries for a fresh review. */
async function snapshotEntries(client, reviewId) {
  await client.query(
    "INSERT INTO access_review_entry (review_id, user_id, roles_snapshot) " +
      "SELECT $1, u.user_id, " +
      "COALESCE(jsonb_agg(jsonb_build_object('role_id', r.role_id, 'code', r.code)) FILTER (WHERE r.role_id IS NOT NULL), '[]'::jsonb) " +
      "FROM app_user u " +
      "LEFT JOIN user_role ur ON ur.user_id = u.user_id " +
      "LEFT JOIN role r ON r.role_id = ur.role_id " +
      "WHERE u.status = 'ACTIVE' GROUP BY u.user_id",
    [reviewId]);
}
async function listReviews(client, q = {}) {
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
  const { rows } = await client.query("SELECT * FROM access_review ORDER BY created_at DESC LIMIT $1 OFFSET $2", [limit, offset]);
  return rows;
}
async function getReview(client, id) {
  const { rows } = await client.query("SELECT * FROM access_review WHERE review_id = $1", [id]);
  return rows[0] || null;
}
async function listEntries(client, reviewId) {
  const { rows } = await client.query("SELECT * FROM access_review_entry WHERE review_id = $1 ORDER BY entry_id", [reviewId]);
  return rows;
}
async function decideEntry(client, { reviewId, entryId, decision, note, decidedBy }) {
  const { rows } = await client.query(
    "UPDATE access_review_entry SET decision = $3, note = $4, decided_by = $5, decided_at = now() " +
      "WHERE entry_id = $2 AND review_id = $1 RETURNING *",
    [reviewId, entryId, decision, note || null, decidedBy || null]);
  return rows[0] || null;
}
async function completeReview(client, { id, completedBy }) {
  const { rows } = await client.query(
    "UPDATE access_review SET completed_at = now(), completed_by = $2 WHERE review_id = $1 AND completed_at IS NULL RETURNING *",
    [id, completedBy || null]);
  return rows[0] || null;
}

// Self-scoped ledger read for the Control Tower's "Recent activity" widget.
//
// Returns ONLY the fields the list card needs — the ledger's chunky payload
// columns (`before_json`/`after_json`) and `ip` stay off the wire until the
// user opens the detail modal, which fetches the full row via GET /audit/:id.
// Keeping them out cuts the JSON payload by an order of magnitude on a page
// where most rows are auth/RBAC (small) but a business write can have a full
// entity snapshot in `after_json`.
//
// LIMIT is a cap (30 in practice — see the controller), not a page size:
// paging happens in the controller after merging identity and tenant rows.
async function myFeed(client, userId, cap) {
  const { rows } = await client.query(
    `SELECT ledger_id, created_at, action, module_key, entity_ref,
            metadata, is_sensitive, actor_name_snapshot
       FROM immutable_ledger
      WHERE actor_user_id = $1
      ORDER BY created_at DESC
      LIMIT $2`,
    [userId, cap],
  );
  return rows;
}

// The Audit Log's list (USR-10..13, 10/12/2026). It replaced crud.list, which
// returned the newest rows with no period and no search, so the screen loaded
// one page and searched only what it had: last month was unreachable and a
// search never found it. Keyset paging on ledger_id (a per-schema identity,
// strictly increasing), so Load More is stable while new rows arrive; one row
// past the limit says whether there is more without a count over the table.
//
// `q` matches the action, the record reference, the module code, the person's
// name as it was when they acted and their role; `entityRefs` and `actorIds`
// are the records and people whose NAME matched, resolved by the controller. `moduleKeys` are the codes
// whose NAME matched in either language, resolved by the controller, so
// "Coffre" finds MOD-64 rows without the ledger storing a name.
const LOG_COLUMNS =
  "ledger_id, created_at, actor_user_id, actor_role, action, module_key, entity_ref, " +
  "metadata, is_sensitive, actor_name_snapshot";

const escapeLike = (s) => s.replace(/[\\%_]/g, (ch) => "\\" + ch);

async function searchLog(client, { q, from, to, before, limit, moduleKeys = [], entityRefs = [], actorIds = [] } = {}) {
  const params = [];
  const where = [];
  const add = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (from) where.push(`created_at >= ${add(from)}::timestamptz`);
  if (to) where.push(`created_at < ${add(to)}::timestamptz`);
  if (before) where.push(`ledger_id < ${add(before)}::bigint`);
  const term = String(q || "").trim();
  if (term) {
    const like = add(`%${escapeLike(term)}%`);
    const ors = [
      `action ILIKE ${like}`,
      `entity_ref ILIKE ${like}`,
      `module_key::text ILIKE ${like}`,
      `actor_name_snapshot ILIKE ${like}`,
      `actor_role ILIKE ${like}`,
    ];
    if (moduleKeys.length) ors.push(`upper(module_key::text) = ANY(${add(moduleKeys)}::text[])`);
    // The record and the person by NAME, resolved by the controller
    // (entity-label.js refsNamed): the ledger holds their ids, not their names.
    if (entityRefs.length) ors.push(`entity_ref = ANY(${add(entityRefs)}::text[])`);
    if (actorIds.length) ors.push(`actor_user_id::text = ANY(${add(actorIds)}::text[])`);
    where.push(`(${ors.join(" OR ")})`);
  }
  const cap = add(limit + 1);
  const { rows } = await client.query(
    `SELECT ${LOG_COLUMNS} FROM immutable_ledger` +
      (where.length ? ` WHERE ${where.join(" AND ")}` : "") +
      ` ORDER BY ledger_id DESC LIMIT ${cap}`,
    params,
  );
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
}

// ── Security-events read (4.2) — security-critical rows out of event_log ──
async function listSecurityEvents(client, q = {}) {
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
  const params = [limit, offset]; const wh = ["et.is_security_critical = true"];
  if (q.module) { params.push(q.module); wh.push("el.module_key = $" + params.length); }
  if (q.event_type) { params.push(q.event_type); wh.push("el.event_type_key = $" + params.length); }
  if (q.actor) { params.push(q.actor); wh.push("el.actor_user_id = $" + params.length); }
  if (q.from) { params.push(q.from); wh.push("el.created_at >= $" + params.length); }
  if (q.to) { params.push(q.to); wh.push("el.created_at <= $" + params.length); }
  const { rows } = await client.query(
    "SELECT el.event_id, el.event_type_key, el.module_key, el.entity_ref, el.actor_user_id, el.priority, el.payload, el.created_at " +
      "FROM event_log el JOIN event_type et ON et.key = el.event_type_key WHERE " + wh.join(" AND ") +
      " ORDER BY el.created_at DESC LIMIT $1 OFFSET $2",
    params);
  return rows;
}

module.exports = {
  ...crud,
  searchLog,
  listSoftDeletes,
  getSoftDelete,
  requestRestore,
  markRestored,
  rowExists,
  reactivate,
  reinsertFromPayload,
  createReview, snapshotEntries, listReviews, getReview, listEntries, decideEntry, completeReview,
  listSecurityEvents,
  myFeed,
};
