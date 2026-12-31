"use strict";
const { insertOne, getById, updateOne, page, TOTAL_COL, listed, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

/**
 * Columns a caller may write on an advance. Everything else — the two cached
 * totals, the entry ids, doc_number — is SYSTEM-DERIVED and set by the service
 * from recomputed values, never taken from a request body. See the mass
 * assignment note in query-helpers.
 */
const ADVANCE_WRITABLE = new Set([
  "holder_user_id", "amount", "currency", "exchange_rate_to_xaf",
  "issued_on", "policy_window_days", "state", "doc_number",
  "issue_entry_id", "aged_entry_id", "entity_id", "closed_on",
  "justified_amount", "returned_amount",
]);

const RETIREMENT_WRITABLE = new Set([
  "regie_advance_id", "kind", "dossier_id", "amount",
  "proof_vault_id", "entry_id", "memo", "retired_on", "created_by",
  "treasury_account_id",
]);

const insertAdvance = (client, data) => insertOne(client, "regie_advance", data, "*", ADVANCE_WRITABLE);
const get = (client, id) => getById(client, "regie_advance", "regie_advance_id", id);

/**
 * Lock one advance for update.
 *
 * REQUIRED before any retirement. The totals are recomputed from the child rows
 * rather than incremented, and that is only correct if the read and the write
 * are serialised — two receipts filed at the same instant would otherwise both
 * read the same pre-insert total and the second would overwrite the first.
 * `issue` and `ageOne` never needed this because they touch one row once.
 */
async function getForUpdate(client, id) {
  const { rows } = await client.query(
    "SELECT * FROM regie_advance WHERE regie_advance_id = $1 FOR UPDATE",
    [id],
  );
  return rows[0] || null;
}

const ORDER = sortable("regie_advance", "regie_advance", { issued_on: "issued_on" });

/** The advances by the day the cash was handed over, the newest first. */
async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.state) { params.push(q.state); wh.push("state = $" + params.length); }
  if (q.holder_user_id) { params.push(q.holder_user_id); wh.push("holder_user_id = $" + params.length); }
  // `open=true` — the watchlist / "my advances" filter. Expressed against the
  // stored totals so the database does the arithmetic, matching openBalance().
  if (q.open === "true" || q.open === true) {
    wh.push("(amount - justified_amount - returned_amount) > 0");
  }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "regie_advance_id");
  // `pending_claims` (15570): what the holder declared and Finance has not yet
  // checked, so the register can say which advances are waiting on Finance.
  const { rows } = await client.query(
    "SELECT regie_advance.*, (SELECT COUNT(*)::int FROM regie_claim c WHERE c.regie_advance_id = regie_advance.regie_advance_id AND c.status = 'PENDING') AS pending_claims, "
      + `${ORDER.changed}, ${TOTAL_COL} FROM regie_advance ${where} ORDER BY ${first}${ORDER.by(q, "issued_on DESC, created_at DESC")}, regie_advance_id LIMIT $1 OFFSET $2`,
    params,
  );
  return listed(rows, { limit, offset });
}

async function listAgeable(client) {
  const { rows } = await client.query(
    "SELECT * FROM regie_advance WHERE state IN ('ISSUED','PARTIALLY_JUSTIFIED')",
  );
  return rows;
}

async function setState(client, id, patch) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and writable allow-list in query-helpers.
  return updateOne(client, "regie_advance", "regie_advance_id", id, patch, "*", ADVANCE_WRITABLE);
}

const insertRetirement = (client, data) =>
  insertOne(client, "regie_retirement", data, "*", RETIREMENT_WRITABLE);

/** Every retirement of one advance, oldest first — the detail view's ledger. */
async function listRetirements(client, advanceId) {
  const { rows } = await client.query(
    "SELECT * FROM regie_retirement WHERE regie_advance_id = $1 ORDER BY retired_on, created_at",
    [advanceId],
  );
  return rows;
}

/* ── What the holder declares (15570) ────────────────────────────────────── */
const CLAIM_WRITABLE = new Set([
  "regie_advance_id", "kind", "amount", "dossier_id", "proof_vault_id",
  "treasury_account_id", "memo", "submitted_by",
]);
const insertClaim = (client, data) => insertOne(client, "regie_claim", data, "*", CLAIM_WRITABLE);

/** One advance's declarations, newest first, with who made and decided each. */
async function listClaims(client, advanceId) {
  const { rows } = await client.query(
    `SELECT c.*, s.full_name AS submitted_by_name, d.full_name AS decided_by_name
       FROM regie_claim c
       LEFT JOIN person_seen s ON s.user_id = c.submitted_by
       LEFT JOIN person_seen d ON d.user_id = c.decided_by
      WHERE c.regie_advance_id = $1
      ORDER BY c.submitted_at DESC`,
    [advanceId],
  );
  return rows;
}

async function getClaimForUpdate(client, claimId) {
  const { rows } = await client.query("SELECT * FROM regie_claim WHERE regie_claim_id = $1 FOR UPDATE", [claimId]);
  return rows[0] || null;
}

async function decideClaim(client, claimId, { status, decided_by, decision_reason = null, regie_retirement_id = null }) {
  const { rows } = await client.query(
    `UPDATE regie_claim
        SET status = $2, decided_by = $3, decided_at = now(), decision_reason = $4, regie_retirement_id = $5
      WHERE regie_claim_id = $1
      RETURNING *`,
    [claimId, status, decided_by, decision_reason, regie_retirement_id],
  );
  return rows[0] || null;
}

module.exports = {
  insertAdvance, get, getForUpdate, list, listAgeable, setState,
  insertRetirement, listRetirements,
  insertClaim, listClaims, getClaimForUpdate, decideClaim,
  ADVANCE_WRITABLE, RETIREMENT_WRITABLE,
};
