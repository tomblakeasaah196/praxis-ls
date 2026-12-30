/** AI Governance repository. All SQL for feature flags, grants, budgets, usage
 *  and vendor credentials lives here (tenant-scoped ai_* tables, 0400_ai.sql). */
"use strict";
const { insertOne, page, updateOne } = require("../../../shared/db/query-helpers");
const { asRead } = require("../../../shared/db/wall-words");

// ── Feature flags ──
async function listFlags(client) {
  const { rows } = await client.query("SELECT * FROM ai_feature_flag ORDER BY feature_key");
  return rows;
}
async function getFlag(client, key) {
  const { rows } = await client.query("SELECT * FROM ai_feature_flag WHERE feature_key = $1", [key]);
  return rows[0] || null;
}
async function setFlag(client, key, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and writable allow-list in query-helpers.
  return updateOne(client, "ai_feature_flag", "feature_key", key, fields, "*", null, { touch: "updated_at" });
}
/** Level-1 entitlement: is `key` switched ON in the platform-projected
 *  feature_state (the ceiling the platform console controls)? feature_state is
 *  the documented single source of truth the tenant app reads (0130). Missing
 *  row → off. */
async function featureStateOn(client, key) {
  const { rows } = await client.query("SELECT state FROM feature_state WHERE feature_key = $1", [key]);
  return rows.length > 0 && rows[0].state === "on";
}

// ── Access grants ──
// Gone (3 Dec 2026). Who may use Praxis AI is the MOD-78 line in role
// permissions; `ai_access_grant` stays in the schema with its history and is no
// longer read or written.

// ── Budget periods + usage ──
async function activeBudget(client, onDate) {
  const { rows } = await client.query("SELECT * FROM ai_budget_period WHERE is_active = true AND period_start <= $1 AND period_end >= $1 ORDER BY period_start DESC LIMIT 1", [onDate]);
  return rows[0] || null;
}
/**
 * The organisation's monthly AI cap: the newest active budget row that has
 * started, whatever its period_end. The cap is one standing monthly figure
 * (3 Dec 2026), so a row set for December keeps applying in January until
 * somebody changes it, rather than leaving January uncapped.
 */
async function currentCap(client, onDate) {
  const { rows } = await client.query(
    "SELECT * FROM ai_budget_period WHERE is_active = true AND period_start <= $1 ORDER BY period_start DESC, created_at DESC LIMIT 1",
    [onDate],
  );
  return rows[0] || null;
}
const insertBudget = (client, data) => insertOne(client, "ai_budget_period", data);
/** Retire every standing cap before a new one is set, so exactly one applies. */
async function deactivateBudgets(client) {
  await client.query("UPDATE ai_budget_period SET is_active = false WHERE is_active = true");
}
async function spentInPeriod(client, periodId) {
  const { rows } = await client.query("SELECT COALESCE(SUM(cost_xaf),0) AS spent FROM ai_usage_ledger WHERE period_id = $1", [periodId]);
  return Number(rows[0].spent);
}
/** AI spend in [from, to): the month the cap is measured over. */
async function spentBetween(client, from, to) {
  const { rows } = await client.query(
    "SELECT COALESCE(SUM(cost_xaf),0) AS spent FROM ai_usage_ledger WHERE occurred_at >= $1::date AND occurred_at < $2::date",
    [from, to],
  );
  return Number((rows[0] && rows[0].spent) || 0);
}

/**
 * Claim the (month, level) alert. Returns true for exactly one caller per
 * month and level across every process (primary key + ON CONFLICT), which is
 * what lets the caller notify without a second "already sent?" read.
 */
async function claimBudgetAlert(client, { month, level, spentXaf, capXaf }) {
  const { rows } = await client.query(
    `INSERT INTO ai_budget_alert (month, level, spent_xaf, cap_xaf)
     VALUES ($1::date, $2, $3, $4)
     ON CONFLICT (month, level) DO NOTHING
     RETURNING month`,
    [month, level, spentXaf, capXaf],
  );
  return rows.length > 0;
}

/**
 * One row per QUESTION in [from, to): the AI calls a single question cost,
 * summed, with who asked and when.
 *
 * A question is the ledger rows of one assistant turn, which share a
 * `turn_id` (14910). Rows written before that column existed have none; for
 * them a turn is found by its question instead: the first user message saved
 * in the same conversation at or after the call (the orchestrator saves the
 * exchange after the model has answered). The question's TEXT is found that
 * way for every row, so a question asked in Test, whose messages live in the
 * sandbox while the ledger is live, shows its feature name rather than its
 * words. Calls with no conversation and no turn (mail drafting, a quotation
 * draft, a voice note) are one question each, named by their feature.
 */
const TURNS_SQL = `
  WITH calls AS (
    SELECT l.usage_id, l.turn_id, l.user_id, l.feature_key, l.occurred_at, l.cost_xaf,
           q.ai_message_id AS question_id, q.content AS question
      FROM ai_usage_ledger l
      LEFT JOIN LATERAL (
        SELECT m.ai_message_id, m.content
          FROM ai_message m
         WHERE l.conversation_id IS NOT NULL
           AND m.conversation_id = l.conversation_id
           AND m.role = 'user'
           AND m.created_at >= l.occurred_at
         ORDER BY m.created_at
         LIMIT 1
      ) q ON true
     WHERE l.occurred_at >= $1::date AND l.occurred_at < $2::date
  )
  SELECT COALESCE(c.turn_id::text, c.question_id::text, 'call:' || c.usage_id) AS turn_key,
         (array_agg(c.user_id) FILTER (WHERE c.user_id IS NOT NULL))[1] AS user_id,
         (array_agg(c.feature_key ORDER BY c.occurred_at))[1]          AS feature_key,
         max(c.question)                                               AS question,
         min(c.occurred_at)                                            AS asked_at,
         COALESCE(sum(c.cost_xaf), 0)                                  AS cost_xaf,
         count(*)::int                                                 AS calls
    FROM calls c
   GROUP BY 1`;

async function questionsBetween(client, from, to, { limit = 20 } = {}) {
  const n = Math.max(1, Math.min(Number(limit) || 20, 200));
  const { rows } = await client.query(
    `SELECT t.*, u.full_name, u.email
       FROM (${TURNS_SQL}) t
       LEFT JOIN person_seen u ON u.user_id = t.user_id
      ORDER BY t.asked_at DESC
      LIMIT $3`,
    [from, to, n],
  );
  return asRead(client, rows, ["question"]);
}

/**
 * The people who look after the AI budget: active users whose role holds
 * MOD-70 (Settings) `view` (warned at 80% and 100%) or `edit` (may raise the
 * cap), plus CEO-role users, who hold every grant whether or not a row says so
 * (rbac.js). Names come back so a refusal can say who to ask.
 */
async function budgetAdmins(client, { action = "view" } = {}) {
  const col = action === "approve" ? "can_approve" : action === "edit" ? "can_update" : "can_read";
  const { rows } = await client.query(
    `SELECT DISTINCT u.user_id, u.full_name, u.email
       FROM app_user u
       JOIN user_role ur ON ur.user_id = u.user_id
       JOIN role r       ON r.role_id  = ur.role_id
       LEFT JOIN permission p ON p.role_id = ur.role_id AND p.module_key = 'MOD-70'
      WHERE u.status = 'ACTIVE'
        AND (r.code = 'CEO' OR p.${col} = true)
      ORDER BY u.full_name NULLS LAST, u.email`,
  );
  return rows;
}

/** Per person, this month: questions asked and what they cost. */
async function spendByPerson(client, from, to) {
  const { rows } = await client.query(
    `SELECT t.user_id, u.full_name, u.email,
            count(*)::int                     AS questions,
            COALESCE(sum(t.cost_xaf), 0)      AS spent_xaf
       FROM (${TURNS_SQL}) t
       LEFT JOIN person_seen u ON u.user_id = t.user_id
      GROUP BY t.user_id, u.full_name, u.email
      ORDER BY spent_xaf DESC`,
    [from, to],
  );
  return rows;
}
const insertUsage = (client, data) => insertOne(client, "ai_usage_ledger", data);
async function listUsage(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset]; const wh = [];
  if (q.user_id) { params.push(q.user_id); wh.push("user_id = $" + params.length); }
  if (q.feature_key) { params.push(q.feature_key); wh.push("feature_key = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query("SELECT * FROM ai_usage_ledger " + where + " ORDER BY occurred_at DESC LIMIT $1 OFFSET $2", params);
  return rows;
}

// ── Vendor credentials (api_key_enc never returned by read APIs) ──
const SAFE_VENDOR_COLS = "credential_id, vendor, display_name, endpoint_url, default_model, current_model, cost_per_1k_input_tokens, cost_per_1k_output_tokens, cost_per_audio_minute, cost_native_currency, per_vendor_monthly_cap_xaf, is_active, last_rotated_at, created_at, updated_at";
async function listVendors(client) {
  const { rows } = await client.query("SELECT " + SAFE_VENDOR_COLS + " FROM ai_vendor_credential ORDER BY vendor");
  return rows;
}
async function getVendorSafe(client, vendor) {
  const { rows } = await client.query("SELECT " + SAFE_VENDOR_COLS + " FROM ai_vendor_credential WHERE vendor = $1", [vendor]);
  return rows[0] || null;
}
async function getVendorFull(client, vendor) {
  const { rows } = await client.query("SELECT * FROM ai_vendor_credential WHERE vendor = $1", [vendor]);
  return rows[0] || null;
}
/**
 * Writable columns for upsertVendor (audit 3.10).
 *
 * The service layer (`governance.service.setVendor`) already constrains which
 * keys reach this function via an allowlist loop. But the repo function itself
 * was NOT defensively coded — it interpolated `Object.keys(fields)` directly
 * into SQL column positions. A future caller passing unchecked keys would
 * introduce SQL injection in the column names. The same pattern in `setFlag`
 * was already fixed (PERF S19/S20) to use `query-helpers.updateOne`.
 *
 * This allowlist is the defense-in-depth layer: even if the service's filter
 * is bypassed, only these columns can be written. Keys not in this set are
 * silently dropped.
 */
const WRITABLE_VENDOR_COLS = new Set([
  "display_name", "api_key_enc", "endpoint_url", "default_model", "current_model",
  "cost_per_1k_input_tokens", "cost_per_1k_output_tokens", "cost_per_audio_minute",
  "cost_native_currency", "per_vendor_monthly_cap_xaf", "is_active",
  "last_rotated_at", "last_rotated_by",
]);

async function upsertVendor(client, vendor, fields) {
  // Filter to writable columns — silently drops anything not in the allowlist.
  const cols = Object.keys(fields).filter((k) => WRITABLE_VENDOR_COLS.has(k));
  if (cols.length === 0) {
    // Nothing to write — just return the current row.
    return getVendorSafe(client, vendor);
  }
  const insertCols = ["vendor", ...cols].join(", ");
  const insertVals = ["$1", ...cols.map((_, i) => "$" + (i + 2))].join(", ");
  const updateSet = cols.map((k) => k + " = EXCLUDED." + k).join(", ");
  const { rows } = await client.query(
    "INSERT INTO ai_vendor_credential (" + insertCols + ") VALUES (" + insertVals + ") " +
      "ON CONFLICT (vendor) DO UPDATE SET " + updateSet + ", updated_at = now() " +
      "RETURNING " + SAFE_VENDOR_COLS,
    [vendor, ...cols.map((k) => fields[k])],
  );
  return rows[0];
}

module.exports = {
  listFlags, getFlag, setFlag, featureStateOn,
  activeBudget, currentCap, insertBudget, deactivateBudgets, spentInPeriod, spentBetween, insertUsage, listUsage,
  claimBudgetAlert, questionsBetween, spendByPerson, budgetAdmins,
  listVendors, getVendorSafe, getVendorFull, upsertVendor,
};
