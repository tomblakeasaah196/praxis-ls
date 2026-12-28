/**
 * Loans and bank credits (MOD-53, BIL-11): SQL only. The rules are the
 * service's and @praxis/shared's (rules/loan.js, schemas/financing.js).
 *
 * What is owed is never stored: it is the loan's principal, less what was
 * repaid, plus the interest and penalties charged and not paid yet. `OWED` is
 * the one statement that says so.
 */
"use strict";

const { insertOne, updateOne } = require("../../../shared/db/query-helpers");
const { identityPrefix } = require("../../../shared/db/identity-schema");

const TABLE = "debt_engagement";
const PK = "debt_engagement_id";

/** The columns a write may touch. Everything else is the database's. */
const WRITABLE = [
  "doc_number", "entity_id", "direction", "facility", "origin", "party_id", "lender_kind", "lender_name", "line_id",
  "treasury_account_id", "counterpart_account", "coa_code", "principal", "currency",
  "interest_method", "interest_rate", "rate_period", "day_basis", "interest_on", "penalty_rate", "early_fee_percent",
  "started_on", "due_on", "plan", "payment_every", "first_payment_on", "grace_months", "down_payment", "residual_amount",
  "instalment_fee", "schedule_source", "bank_debits", "purpose", "bank_reference", "invoice_id", "guarantee_kind",
  "beneficiary", "securities", "notes", "status", "drawdown_entry_id", "received_on", "created_by", "submitted_at",
  "decided_by", "decided_at", "decision_note", "closed_on",
];

/** Principal and interest paid, and charged, for each loan. */
const OWED = `
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(r.principal_part), 0) AS principal, COALESCE(SUM(r.interest_part), 0) AS interest,
           COALESCE(SUM(r.fee_part), 0) AS fees
      FROM debt_repayment r WHERE r.debt_engagement_id = e.debt_engagement_id AND r.status = 'POSTED') paid ON true
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(c.amount) FILTER (WHERE c.owed), 0) AS owed, COALESCE(SUM(c.amount), 0) AS cost
      FROM debt_charge c WHERE c.debt_engagement_id = e.debt_engagement_id AND c.entry_id IS NOT NULL) charged ON true`;

const COLUMNS = `e.*,
  COALESCE(p.name, e.lender_name) AS party_name, COALESCE(p.kind, e.lender_kind) AS party_kind,
  ce.legal_name AS entity_name,
  ta.label AS treasury_account_label, ta.currency AS treasury_account_currency,
  ln.doc_number AS line_number, ln.principal AS line_limit,
  paid.principal AS principal_paid, paid.interest AS interest_paid, paid.fees AS fees_paid,
  charged.owed AS interest_charged, charged.cost AS cost`;

const FROM = `debt_engagement e
  LEFT JOIN debt_party p ON p.debt_party_id = e.party_id
  LEFT JOIN corporate_entity ce ON ce.entity_id = e.entity_id
  LEFT JOIN treasury_account ta ON ta.treasury_account_id = e.treasury_account_id
  LEFT JOIN debt_engagement ln ON ln.debt_engagement_id = e.line_id
  ${OWED}`;

/** People by name: identity is read from the live schema. */
async function namesOf(client, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const id = await identityPrefix(client);
  const { rows } = await client.query(`SELECT user_id, COALESCE(NULLIF(full_name, ''), email) AS name, status FROM ${id}app_user WHERE user_id = ANY($1::uuid[])`, [wanted]);
  return new Map(rows.map((r) => [r.user_id, r]));
}

async function get(client, id) {
  const { rows: [row] } = await client.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE e.debt_engagement_id = $1`, [id]);
  if (!row) return null;
  const names = await namesOf(client, [row.created_by, row.decided_by]);
  const of = (k) => (row[k] && names.get(row[k]) ? names.get(row[k]).name : null);
  return { ...row, created_by_name: of("created_by"), decided_by_name: of("decided_by") };
}

/** The row alone, held: every write reads it this way first. */
async function getForUpdate(client, id) {
  const { rows } = await client.query("SELECT * FROM debt_engagement WHERE debt_engagement_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

const insert = (client, data) => insertOne(client, TABLE, data, "*", WRITABLE);
const update = (client, id, patch) => updateOne(client, TABLE, PK, id, patch, "*", WRITABLE);

async function list(client, { statuses = null, direction = null, facility = null, dossierId = null, partyId = null, q = null, limit = 50, offset = 0 }) {
  const params = [];
  const wh = [];
  const add = (sql, v) => { params.push(v); wh.push(sql.replace("?", `$${params.length}`)); };
  if (statuses) add("e.status = ANY(?::text[])", statuses);
  if (direction) add("e.direction = ?", direction);
  if (facility) add("e.facility = ?", facility);
  if (partyId) add("e.party_id = ?::uuid", partyId);
  if (dossierId) add("EXISTS (SELECT 1 FROM debt_file_share s WHERE s.debt_engagement_id = e.debt_engagement_id AND s.dossier_id = ?::uuid)", dossierId);
  if (q) {
    params.push(`%${String(q).replace(/[\\%_]/g, "\\$&")}%`);
    wh.push(`(e.doc_number ILIKE $${params.length} OR p.name ILIKE $${params.length} OR e.lender_name ILIKE $${params.length} OR e.bank_reference ILIKE $${params.length} OR e.purpose ILIKE $${params.length})`);
  }
  const where = wh.length ? `WHERE ${wh.join(" AND ")}` : "";
  const { rows: [{ n }] } = await client.query(
    `SELECT COUNT(*)::int AS n FROM debt_engagement e LEFT JOIN debt_party p ON p.debt_party_id = e.party_id ${where}`, params);
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM ${FROM} ${where} ORDER BY e.created_at DESC, e.debt_engagement_id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
  );
  return { rows, total: n };
}

/** Every loan in one of these statuses, with what it owes. */
async function inStatus(client, statuses) {
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE e.status = ANY($1::text[]) ORDER BY e.due_on NULLS LAST`, [statuses]);
  return rows;
}

/* ── Who lends, or borrows ───────────────────────────────────────────────── */

const PARTY_WRITABLE = ["kind", "name", "contact_name", "phone", "email", "notes", "is_active", "created_by"];
const insertParty = (client, data) => insertOne(client, "debt_party", data, "*", PARTY_WRITABLE);
const updateParty = (client, id, patch) => updateOne(client, "debt_party", "debt_party_id", id, patch, "*", PARTY_WRITABLE);

async function getParty(client, id) {
  const { rows } = await client.query("SELECT * FROM debt_party WHERE debt_party_id = $1", [id]);
  return rows[0] || null;
}

/** The same name written twice is the same lender. */
async function partyNamed(client, { kind, name }) {
  const { rows } = await client.query("SELECT * FROM debt_party WHERE kind = $1 AND lower(btrim(name)) = lower(btrim($2))", [kind, name]);
  return rows[0] || null;
}

async function listParties(client, { active = true } = {}) {
  const { rows } = await client.query(
    `SELECT p.*,
            (SELECT array_agg(a.coa_code ORDER BY a.coa_code) FROM debt_party_account a WHERE a.debt_party_id = p.debt_party_id) AS accounts,
            (SELECT COUNT(*)::int FROM debt_engagement e WHERE e.party_id = p.debt_party_id AND e.status IN ('PENDING', 'APPROVED', 'ACTIVE')) AS open_loans
       FROM debt_party p WHERE ($1::boolean IS NOT TRUE OR p.is_active) ORDER BY lower(p.name)`,
    [active],
  );
  return rows;
}

/* ── What a loan is made of ──────────────────────────────────────────────── */

/** Replace the rows of one part of a loan. `rows` are its columns, the loan's id aside. */
async function replaceAll(client, table, id, rows) {
  await client.query(`DELETE FROM ${table} WHERE debt_engagement_id = $1`, [id]);
  const out = [];
  for (const r of rows) out.push(await insertOne(client, table, { debt_engagement_id: id, ...r }));
  return out;
}

/** The fees keep the order they were typed in: rows of one transaction share its clock, so each is a millisecond after the last. */
const setFees = (client, id, rows, from = Date.now()) => replaceAll(client, "debt_fee", id, rows.map((r, k) => ({ ...r, created_at: new Date(from + k).toISOString() })));
const setFiles = (client, id, rows) => replaceAll(client, "debt_file_share", id, rows);
const setReminders = (client, id, rows) => replaceAll(client, "debt_reminder", id, rows);
const setPeople = (client, id, userIds) => replaceAll(client, "debt_reminder_person", id, userIds.map((user_id) => ({ user_id })));
const setLines = (client, id, rows) => replaceAll(client, "debt_schedule_line", id, rows);

/** The lines still to come, replaced; those kept stay as they are. */
async function replaceLinesAfter(client, id, keptIds, rows) {
  await client.query("DELETE FROM debt_schedule_line WHERE debt_engagement_id = $1 AND NOT (debt_schedule_line_id = ANY($2::uuid[]))", [id, keptIds]);
  for (const r of rows) await insertOne(client, "debt_schedule_line", { debt_engagement_id: id, ...r });
}

async function fees(client, id) {
  const { rows } = await client.query("SELECT * FROM debt_fee WHERE debt_engagement_id = $1 ORDER BY created_at, debt_fee_id", [id]);
  return rows;
}

/** The repayment table, each line with what was paid on it and the request that pays it. */
async function lines(client, id) {
  const { rows } = await client.query(
    `SELECT l.*, to_char(l.due_on, 'YYYY-MM-DD') AS due_on,
            to_char(r.paid_on, 'YYYY-MM-DD') AS paid_on, r.debt_repayment_id,
            cr.doc_number AS request_number, cr.status AS request_status
       FROM debt_schedule_line l
       LEFT JOIN LATERAL (SELECT paid_on, debt_repayment_id FROM debt_repayment r
                           WHERE r.debt_schedule_line_id = l.debt_schedule_line_id AND r.status = 'POSTED'
                           ORDER BY paid_on DESC LIMIT 1) r ON true
       LEFT JOIN cash_request cr ON cr.cash_request_id = l.cash_request_id
      WHERE l.debt_engagement_id = $1 ORDER BY l.line_no`, [id]);
  return rows;
}

async function files(client, id) {
  const { rows } = await client.query(
    `SELECT s.dossier_id, s.amount_used, d.ref AS dossier_ref, c.name AS client_name
       FROM debt_file_share s
       LEFT JOIN dossier_visible d ON d.dossier_id = s.dossier_id
       LEFT JOIN client_master c ON c.client_id = d.client_id
      WHERE s.debt_engagement_id = $1 ORDER BY d.ref`, [id]);
  return rows;
}

async function reminders(client, id) {
  const { rows } = await client.query(
    `SELECT debt_reminder_id, timing, days_before, to_char(remind_on, 'YYYY-MM-DD') AS remind_on, note, user_ids
       FROM debt_reminder WHERE debt_engagement_id = $1
      ORDER BY array_position(ARRAY['BEFORE', 'ON', 'LATE', 'DATE'], timing), days_before DESC NULLS LAST, remind_on`, [id]);
  return rows;
}

/** The people picked to be reminded, by name; one who has left is said to have. */
async function people(client, id) {
  const { rows } = await client.query("SELECT user_id FROM debt_reminder_person WHERE debt_engagement_id = $1 ORDER BY added_at", [id]);
  const names = await namesOf(client, rows.map((r) => r.user_id));
  return rows.map((r) => ({ user_id: r.user_id, name: (names.get(r.user_id) || {}).name || null, active: (names.get(r.user_id) || {}).status === "ACTIVE" }));
}

async function charges(client, id) {
  const { rows } = await client.query(
    `SELECT c.*, to_char(c.charged_on, 'YYYY-MM-DD') AS charged_on, to_char(c.booked_on, 'YYYY-MM-DD') AS booked_on,
            f.kind AS fee_kind, f.label AS fee_label, je.entry_no
       FROM debt_charge c
       LEFT JOIN debt_fee f ON f.debt_fee_id = c.debt_fee_id
       LEFT JOIN journal_entry je ON je.entry_id = c.entry_id
      WHERE c.debt_engagement_id = $1 ORDER BY c.charged_on, c.created_at, f.created_at, c.debt_charge_id`, [id]);
  return rows;
}
const insertCharge = (client, data) => insertOne(client, "debt_charge", data);

async function repayments(client, id) {
  const { rows } = await client.query(
    `SELECT r.*, to_char(r.paid_on, 'YYYY-MM-DD') AS paid_on, ta.label AS treasury_account_label, cr.doc_number AS request_number, l.line_no
       FROM debt_repayment r
       LEFT JOIN treasury_account ta ON ta.treasury_account_id = r.treasury_account_id
       LEFT JOIN cash_request cr ON cr.cash_request_id = r.cash_request_id
       LEFT JOIN debt_schedule_line l ON l.debt_schedule_line_id = r.debt_schedule_line_id
      WHERE r.debt_engagement_id = $1 ORDER BY r.paid_on, r.created_at`, [id]);
  return rows;
}
const insertRepayment = (client, data) => insertOne(client, "debt_repayment", data);

async function rateChanges(client, id) {
  const { rows } = await client.query(
    "SELECT debt_rate_change_id, to_char(from_on, 'YYYY-MM-DD') AS from_on, rate, note FROM debt_rate_change WHERE debt_engagement_id = $1 ORDER BY from_on", [id]);
  return rows;
}

/* ── Credit lines ────────────────────────────────────────────────────────── */

/** What the drawings of a line owe or are about to take, one left aside. */
async function drawnOn(client, lineId, exceptId = null) {
  const { rows: [r] } = await client.query(
    `SELECT COALESCE(SUM(e.principal - COALESCE(paid.principal, 0)), 0) AS drawn
       FROM debt_engagement e
       LEFT JOIN LATERAL (SELECT SUM(r.principal_part) AS principal FROM debt_repayment r
                           WHERE r.debt_engagement_id = e.debt_engagement_id AND r.status = 'POSTED') paid ON true
      WHERE e.line_id = $1 AND e.status IN ('APPROVED', 'ACTIVE') AND ($2::uuid IS NULL OR e.debt_engagement_id <> $2::uuid)`,
    [lineId, exceptId],
  );
  return Number(r.drawn);
}

async function drawings(client, lineId) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM ${FROM} WHERE e.line_id = $1 ORDER BY e.started_on DESC, e.created_at DESC`, [lineId]);
  return rows;
}

/* ── Things a loan points at ─────────────────────────────────────────────── */

async function treasuryAccount(client, id) {
  if (!id) return null;
  const { rows } = await client.query(
    "SELECT treasury_account_id, entity_id, label, kind, coa_code, currency, is_active FROM treasury_account WHERE treasury_account_id = $1", [id]);
  return rows[0] || null;
}

async function filesNamed(client, ids) {
  const { rows } = await client.query("SELECT dossier_id, ref FROM dossier_visible WHERE dossier_id = ANY($1::uuid[])", [ids]);
  return rows;
}

/** Our own accounts that hold money, for a form to offer. */
async function treasuryAccounts(client) {
  const { rows } = await client.query(
    `SELECT t.treasury_account_id, t.entity_id, t.label, t.kind, t.currency, t.coa_code, t.is_primary, e.legal_name AS entity_name
       FROM treasury_account t LEFT JOIN corporate_entity e ON e.entity_id = t.entity_id
      WHERE t.is_active AND t.coa_code IS NOT NULL ORDER BY t.is_primary DESC, lower(t.label)`);
  return rows;
}

/** Everyone who can sign in, to pick who is reminded. */
async function peopleToRemind(client) {
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT user_id, COALESCE(NULLIF(full_name, ''), email) AS name FROM ${id}app_user WHERE status = 'ACTIVE' AND archived_at IS NULL ORDER BY 2`);
  return rows;
}

/** Which of these people can sign in today. */
async function activePeople(client, ids) {
  const id = await identityPrefix(client);
  const { rows } = await client.query(`SELECT user_id FROM ${id}app_user WHERE user_id = ANY($1::uuid[]) AND status = 'ACTIVE' AND archived_at IS NULL`, [ids]);
  return new Set(rows.map((r) => r.user_id));
}

/** Has anything happened since the money came in? Then its entry stays. */
async function hasMoved(client, id) {
  const { rows: [r] } = await client.query(
    `SELECT EXISTS (SELECT 1 FROM debt_repayment WHERE debt_engagement_id = $1 AND status <> 'REJECTED')
         OR EXISTS (SELECT 1 FROM debt_charge c JOIN debt_engagement e USING (debt_engagement_id)
                     WHERE c.debt_engagement_id = $1 AND (c.entry_id IS NULL OR c.entry_id <> e.drawdown_entry_id))
         OR EXISTS (SELECT 1 FROM debt_schedule_line l JOIN cash_request cr ON cr.cash_request_id = l.cash_request_id
                     WHERE l.debt_engagement_id = $1 AND cr.status <> 'REJECTED') AS moved`, [id]);
  return r.moved === true;
}

/** Forget the fees and the interest one entry charged: it is being reversed. */
async function dropCharges(client, entryId) {
  await client.query("DELETE FROM debt_charge WHERE entry_id = $1", [entryId]);
}

async function lastRejectionNote(client, entityRef) {
  const { rows } = await client.query(
    "SELECT note FROM approval_task WHERE entity_ref = $1 AND status = 'REJECTED' AND note IS NOT NULL ORDER BY acted_at DESC NULLS LAST LIMIT 1", [entityRef]);
  return rows[0] ? rows[0].note : null;
}

/** Who did what to a loan, and when, newest first: read from the audit trail, which every act writes. */
async function history(client, id) {
  const identity = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT h.action, h.created_at AS at, COALESCE(h.actor_name_snapshot, u.full_name) AS by,
            NULLIF(h.after_json->>'decision_note', '') AS note
       FROM immutable_ledger h LEFT JOIN ${identity}app_user u ON u.user_id = h.actor_user_id
      WHERE h.entity_ref = $1 AND split_part(h.action, '.', 1) = 'debt'
      ORDER BY h.created_at DESC, h.ledger_id DESC LIMIT 200`,
    [`debt_engagement:${id}`],
  );
  return rows;
}

/** Payment requests a loan raised that still wait for a yes: count and francs. */
async function requestsAwaitingApproval(client) {
  const { rows: [r] } = await client.query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount * COALESCE(exchange_rate_to_xaf, 1)), 0)::numeric AS v
       FROM cash_request WHERE source_kind = ANY($1::text[]) AND status IN ('SUBMITTED', 'VALIDATED')`,
    [["LOAN_REPAYMENT", "LOAN_ADVANCE", "LOAN_FEE"]],
  );
  return { count: r.n, amount: Number(r.v) };
}

module.exports = {
  get, getForUpdate, insert, update, list, inStatus, namesOf,
  insertParty, updateParty, getParty, partyNamed, listParties,
  setFees, setFiles, setReminders, setPeople, setLines, replaceLinesAfter, fees, lines, files, reminders, people, rateChanges,
  charges, insertCharge, dropCharges, repayments, insertRepayment,
  drawnOn, drawings, treasuryAccount, treasuryAccounts, peopleToRemind, filesNamed, activePeople, hasMoved, history, lastRejectionNote, requestsAwaitingApproval,
};
