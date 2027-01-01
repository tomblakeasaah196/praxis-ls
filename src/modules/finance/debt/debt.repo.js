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
const { netAmountSql } = require("../../../shared/finance/cost-entry-sql");
const { sortable } = require("../../../shared/records/changed-at");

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
  "decided_by", "decided_at", "decision_note", "closed_on", "agreed_principal",
];

/** Principal and interest paid, and charged, for each loan. */
const OWED = `
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(r.principal_part), 0) AS principal, COALESCE(SUM(r.interest_part), 0) AS interest,
           COALESCE(SUM(r.fee_part), 0) AS fees, COALESCE(SUM(r.penalty_part), 0) AS penalties
      FROM debt_repayment r WHERE r.debt_engagement_id = e.debt_engagement_id AND r.status = 'POSTED') paid ON true
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(c.amount) FILTER (WHERE c.owed), 0) AS owed, COALESCE(SUM(c.amount), 0) AS cost,
           COALESCE(SUM(c.amount) FILTER (WHERE c.owed AND c.kind = 'PENALTY'), 0) AS penalties
      FROM debt_charge c WHERE c.debt_engagement_id = e.debt_engagement_id AND c.entry_id IS NOT NULL) charged ON true`;

const COLUMNS = `e.*,
  COALESCE(p.name, e.lender_name) AS party_name, COALESCE(p.kind, e.lender_kind) AS party_kind,
  ce.legal_name AS entity_name,
  ta.label AS treasury_account_label, ta.currency AS treasury_account_currency,
  ln.doc_number AS line_number, ln.principal AS line_limit,
  paid.principal AS principal_paid, paid.interest AS interest_paid, paid.fees AS fees_paid, paid.penalties AS penalty_paid,
  charged.owed AS interest_charged, charged.cost AS cost, charged.penalties AS penalty_charged`;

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
  const { rows } = await client.query(`SELECT user_id, COALESCE(NULLIF(full_name, ''), email) AS name, status, behind_wall FROM ${id}person_seen WHERE user_id = ANY($1::uuid[])`, [wanted]);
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

const ORDER = sortable("debt_engagement", "e", { created_at: "e.created_at", due_on: "e.due_on" });

async function list(client, { statuses = null, direction = null, facility = null, dossierId = null, partyId = null, q = null, sort, limit = 50, offset = 0 }) {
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
    `SELECT ${COLUMNS}, ${ORDER.changed} FROM ${FROM} ${where} ORDER BY ${ORDER.by({ sort }, "e.created_at DESC")}, e.debt_engagement_id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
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
/** Somebody the reader is not shown (the company wall) was not taken off by them: they stay. */
async function setPeople(client, id, userIds) {
  const logins = `${await identityPrefix(client)}app_user`;
  await client.query(
    `DELETE FROM debt_reminder_person p WHERE p.debt_engagement_id = $1 AND NOT (p.user_id = ANY($2::uuid[]))
        AND EXISTS (SELECT 1 FROM ${logins} u WHERE u.user_id = p.user_id)`, [id, userIds]);
  for (const userId of userIds) {
    await client.query(
      `INSERT INTO debt_reminder_person (debt_engagement_id, user_id) SELECT $1, $2
        WHERE NOT EXISTS (SELECT 1 FROM debt_reminder_person WHERE debt_engagement_id = $1 AND user_id = $2)`, [id, userId]);
  }
}
const setLines = (client, id, rows) => replaceAll(client, "debt_schedule_line", id, rows);

/** The lines still to come, replaced; those kept stay as they are. */
async function replaceLinesBut(client, id, keptIds, rows) {
  await client.query("DELETE FROM debt_schedule_line WHERE debt_engagement_id = $1 AND NOT (debt_schedule_line_id = ANY($2::uuid[]))", [id, keptIds]);
  for (const r of rows) await insertOne(client, "debt_schedule_line", { debt_engagement_id: id, ...r });
}

const LINE_WRITABLE = ["debt_engagement_id", "line_no", "due_on", "principal", "interest", "fees", "our_principal", "our_interest", "cash_request_id"];
const insertLine = (client, row) => insertOne(client, "debt_schedule_line", row, "*", LINE_WRITABLE);
const updateLine = (client, id, patch) => updateOne(client, "debt_schedule_line", "debt_schedule_line_id", id, patch, "*", LINE_WRITABLE);
/** Number the lines again, in the order of their dates. */
const renumber = (client, id) => client.query(
  `UPDATE debt_schedule_line l SET line_no = n.no
     FROM (SELECT debt_schedule_line_id, row_number() OVER (ORDER BY due_on, line_no) AS no FROM debt_schedule_line WHERE debt_engagement_id = $1) n
    WHERE n.debt_schedule_line_id = l.debt_schedule_line_id AND l.line_no <> n.no`, [id]);

async function fees(client, id) {
  const { rows } = await client.query("SELECT * FROM debt_fee WHERE debt_engagement_id = $1 ORDER BY created_at, debt_fee_id", [id]);
  return rows;
}

/** The repayment table, each line with what was paid on it, penalties aside, and the request that pays it. */
async function lines(client, id) {
  const { rows } = await client.query(
    `SELECT l.*, to_char(l.due_on, 'YYYY-MM-DD') AS due_on,
            to_char(done.paid_on, 'YYYY-MM-DD') AS paid_on, done.debt_repayment_id, done.paid_here, done.principal_here, done.fees_here,
            cr.doc_number AS request_number, cr.status AS request_status
       FROM debt_schedule_line l
       LEFT JOIN LATERAL (SELECT MAX(r.paid_on) AS paid_on, (array_agg(r.debt_repayment_id ORDER BY r.paid_on DESC, r.created_at DESC))[1] AS debt_repayment_id,
                                 SUM(r.principal_part + r.interest_part - r.penalty_part) AS paid_here, SUM(r.principal_part) AS principal_here, SUM(r.fee_part) AS fees_here
                            FROM debt_repayment r
                           WHERE r.debt_schedule_line_id = l.debt_schedule_line_id AND r.status = 'POSTED') done ON true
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
  return rows.filter((r) => names.has(r.user_id) && !names.get(r.user_id).behind_wall).map((r) => ({ user_id: r.user_id, name: names.get(r.user_id).name || null, active: names.get(r.user_id).status === "ACTIVE" }));
}

async function charges(client, id) {
  const { rows } = await client.query(
    `SELECT c.*, to_char(c.charged_on, 'YYYY-MM-DD') AS charged_on, to_char(c.booked_on, 'YYYY-MM-DD') AS booked_on,
            f.kind AS fee_kind, f.label AS fee_label, je.entry_no
       FROM debt_charge c
       LEFT JOIN debt_fee f ON f.debt_fee_id = c.debt_fee_id
       LEFT JOIN journal_entry je ON je.entry_id = c.entry_id
      WHERE c.debt_engagement_id = $1 ORDER BY c.charged_on, c.created_at, c.kind = 'CORRECTION', f.created_at, c.debt_charge_id`, [id]);
  return rows;
}
const insertCharge = (client, data) => insertOne(client, "debt_charge", data);
/** Each payment of a fee paid apart, with the request that pays it. */
async function feePayments(client, id) {
  const { rows } = await client.query(
    `SELECT c.debt_charge_id, c.debt_fee_id, to_char(c.charged_on, 'YYYY-MM-DD') AS charged_on, c.amount, c.entry_id, c.cash_request_id,
            f.kind AS fee_kind, f.label AS fee_label, cr.doc_number AS request_number, cr.status AS request_status
       FROM debt_charge c JOIN debt_fee f ON f.debt_fee_id = c.debt_fee_id
       LEFT JOIN cash_request cr ON cr.cash_request_id = c.cash_request_id
      WHERE c.debt_engagement_id = $1 AND f.taken = 'APART' ORDER BY c.charged_on`, [id]);
  return rows;
}
const updateCharge = (client, id, patch) => updateOne(client, "debt_charge", "debt_charge_id", id, patch);

async function repayments(client, id) {
  const { rows } = await client.query(
    `SELECT r.*, to_char(r.paid_on, 'YYYY-MM-DD') AS paid_on, ta.label AS treasury_account_label, cr.doc_number AS request_number, l.line_no,
            by_user.full_name AS created_by_name
       FROM debt_repayment r
       LEFT JOIN person_seen by_user ON by_user.user_id = r.created_by
       LEFT JOIN treasury_account ta ON ta.treasury_account_id = r.treasury_account_id
       LEFT JOIN cash_request cr ON cr.cash_request_id = r.cash_request_id
       LEFT JOIN debt_schedule_line l ON l.debt_schedule_line_id = r.debt_schedule_line_id
      WHERE r.debt_engagement_id = $1 ORDER BY r.paid_on, r.created_at`, [id]);
  return rows;
}
const insertRepayment = (client, data) => insertOne(client, "debt_repayment", data);
const updateRepayment = (client, id, patch) => updateOne(client, "debt_repayment", "debt_repayment_id", id, patch);
async function repaymentForUpdate(client, id) {
  const { rows } = await client.query("SELECT *, to_char(paid_on, 'YYYY-MM-DD') AS paid_on FROM debt_repayment WHERE debt_repayment_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

/** A request that can still pay: asked, or approved and not paid in full. */
const OPEN_REQUEST = "cr.status NOT IN ('REJECTED', 'DISBURSED', 'CLOSED_SHORT', 'JUSTIFIED')";

/**
 * What is asked for and not paid yet: { principal, interest, penalty, count },
 * `penalty` being the part of the interest that pays penalties of the books. A
 * request paid in part counts for the rest, and money a borrower paid back
 * counts from the day it is recorded, though it waits for approval. A penalty
 * that enters the books when it is paid (`late`) is left out until then.
 */
async function pendingRepayments(client, id) {
  const { rows } = await client.query(
    `SELECT asked.interest, asked.penalty, asked.total, late.amount AS late, paid.interest AS interest_paid, paid.penalty AS penalty_paid, paid.total AS paid
       FROM cash_request cr
       CROSS JOIN LATERAL (SELECT COALESCE(SUM(l.budget_amount) FILTER (WHERE l.label IN ('Interest', 'Penalty')), 0) AS interest,
                                  COALESCE(SUM(l.budget_amount) FILTER (WHERE l.label = 'Penalty'), 0) AS penalty,
                                  COALESCE(SUM(l.budget_amount) FILTER (WHERE l.label <> 'Fees'), 0) AS total
                             FROM cash_request_line l WHERE l.cash_request_id = cr.cash_request_id) asked
       CROSS JOIN LATERAL (SELECT COALESCE(SUM(c.amount), 0) AS amount
                             FROM debt_charge c WHERE c.cash_request_id = cr.cash_request_id AND c.kind = 'PENALTY' AND c.entry_id IS NULL) late
       CROSS JOIN LATERAL (SELECT COALESCE(SUM(r.interest_part), 0) AS interest, COALESCE(SUM(r.penalty_part), 0) AS penalty,
                                  COALESCE(SUM(r.principal_part + r.interest_part), 0) AS total
                             FROM debt_repayment r WHERE r.cash_request_id = cr.cash_request_id AND r.status = 'POSTED') paid
      WHERE cr.source_kind = 'LOAN_REPAYMENT' AND cr.source_id = $1 AND ${OPEN_REQUEST}
     UNION ALL
     SELECT 0, 0, r.amount, 0, 0, 0, 0 FROM debt_repayment r WHERE r.debt_engagement_id = $1 AND r.status = 'PENDING'`, [id]);
  const hundredths = (n) => Math.round(Number(n) * 100) / 100;
  const over = (asked, late, paid) => Math.max(0, hundredths(Number(asked) - Number(late) - Number(paid)));
  return rows.reduce((a, r) => {
    const left = over(r.total, r.late, r.paid);
    const interest = Math.min(left, over(r.interest, r.late, r.interest_paid));
    return {
      interest: hundredths(a.interest + interest), principal: hundredths(a.principal + left - interest),
      penalty: hundredths(a.penalty + Math.min(interest, over(r.penalty, r.late, r.penalty_paid))), count: a.count + 1,
    };
  }, { interest: 0, principal: 0, penalty: 0, count: 0 });
}

/** The penalties one request asks for that are not paid yet. */
async function penaltyAsked(client, cashRequestId) {
  const { rows: [r] } = await client.query(
    `SELECT COALESCE((SELECT SUM(budget_amount) FROM cash_request_line WHERE cash_request_id = $1 AND label = 'Penalty'), 0)
          - COALESCE((SELECT SUM(penalty_part) FROM debt_repayment WHERE cash_request_id = $1 AND status = 'POSTED'), 0) AS left`, [cashRequestId]);
  return Math.max(0, Number(r.left));
}

/** A request that will pay nothing: the penalty kept for it never enters the books. */
async function dropAskedPenalty(client, cashRequestId) {
  await client.query("DELETE FROM debt_charge WHERE cash_request_id = $1 AND kind = 'PENALTY' AND entry_id IS NULL", [cashRequestId]);
}

/* ── A loan we grant, as its money leaves ────────────────────────────────── */

/** Each payment that handed it over, oldest first: [{ paid_on, amount, entry_id }]. */
async function payouts(client, id) {
  const { rows } = await client.query(
    `SELECT to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, p.amount, p.entry_id
       FROM cash_request_payment p JOIN cash_request cr ON cr.cash_request_id = p.cash_request_id
      WHERE cr.source_kind = 'LOAN_ADVANCE' AND cr.source_id = $1 ORDER BY p.paid_on, p.created_at`, [id]);
  return rows;
}

/** Does more of it still have to leave? */
async function stillLeaving(client, id) {
  const { rows } = await client.query(`SELECT 1 FROM cash_request cr WHERE cr.source_kind = 'LOAN_ADVANCE' AND cr.source_id = $1 AND ${OPEN_REQUEST} LIMIT 1`, [id]);
  return rows.length > 0;
}

/* ── A penalty or a new rate, waiting for its approval ───────────────────── */

const CHANGE = "c.*, to_char(c.on_day, 'YYYY-MM-DD') AS on_day";
const insertChange = (client, data) => insertOne(client, "debt_change", data);
const updateChange = (client, id, patch) => updateOne(client, "debt_change", "debt_change_id", id, patch);
async function changeForUpdate(client, id) {
  const { rows } = await client.query(`SELECT ${CHANGE} FROM debt_change c WHERE c.debt_change_id = $1 FOR UPDATE`, [id]);
  return rows[0] || null;
}
async function changes(client, id) {
  const { rows } = await client.query(
    `SELECT ${CHANGE}, u.full_name AS created_by_name FROM debt_change c LEFT JOIN person_seen u ON u.user_id = c.created_by
      WHERE c.debt_engagement_id = $1 ORDER BY c.created_at`, [id]);
  return rows;
}

/** Every payment request a loan raised, newest first: of several made at once, the one still without its number, then the latest payment of the table. */
async function requests(client, id) {
  const { rows } = await client.query(
    `SELECT cr.cash_request_id, cr.doc_number, cr.source_kind, cr.status, cr.amount, cr.disbursed_amount, cr.currency, cr.created_at,
            l.debt_schedule_line_id, l.line_no, c.debt_charge_id, f.label AS fee_label, f.kind AS fee_kind
       FROM cash_request cr
       LEFT JOIN debt_schedule_line l ON l.cash_request_id = cr.cash_request_id
       LEFT JOIN debt_charge c ON c.cash_request_id = cr.cash_request_id AND cr.source_kind = 'LOAN_FEE'
       LEFT JOIN debt_fee f ON f.debt_fee_id = c.debt_fee_id
      WHERE cr.source_kind IN ('LOAN_REPAYMENT', 'LOAN_ADVANCE', 'LOAN_FEE') AND cr.source_id = $1 ORDER BY cr.created_at DESC, cr.doc_number DESC NULLS FIRST, l.line_no DESC NULLS LAST`, [id]);
  return rows;
}

/**
 * What the books hold of a loan on its lender's or borrower's own account, in
 * its currency and in francs: every entry that touched it, once each.
 */
async function onAccount(client, loan) {
  const { rows: [r] } = await client.query(
    `SELECT COALESCE(SUM(jl.credit - jl.debit), 0) AS own, COALESCE(SUM(jl.credit_base - jl.debit_base), 0) AS base
       FROM journal_line jl
      WHERE jl.account_code = $2 AND jl.entry_id IN (
        SELECT drawdown_entry_id FROM debt_engagement WHERE debt_engagement_id = $1 AND drawdown_entry_id IS NOT NULL
        UNION SELECT entry_id FROM debt_charge WHERE debt_engagement_id = $1 AND entry_id IS NOT NULL
        UNION SELECT entry_id FROM debt_repayment WHERE debt_engagement_id = $1 AND entry_id IS NOT NULL
        UNION SELECT p.entry_id FROM cash_request_payment p JOIN cash_request cr ON cr.cash_request_id = p.cash_request_id
               WHERE cr.source_kind = 'LOAN_ADVANCE' AND cr.source_id = $1 AND p.entry_id IS NOT NULL)`, [loan.debt_engagement_id, loan.coa_code]);
  const side = loan.direction === "LENT" ? -1 : 1;
  return { own: side * Number(r.own), base: side * Number(r.base) };
}

async function rateChanges(client, id) {
  const { rows } = await client.query(
    "SELECT debt_rate_change_id, to_char(from_on, 'YYYY-MM-DD') AS from_on, rate, note, created_by FROM debt_rate_change WHERE debt_engagement_id = $1 ORDER BY from_on", [id]);
  return rows;
}

/** The rate from a day on; said twice for one day, the last one holds. */
async function setRate(client, id, { from_on: from, rate, note = null, created_by: by = null }) {
  await client.query(
    `INSERT INTO debt_rate_change (debt_engagement_id, from_on, rate, note, created_by) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (debt_engagement_id, from_on) DO UPDATE SET rate = EXCLUDED.rate, note = EXCLUDED.note, created_by = EXCLUDED.created_by`,
    [id, from, rate, note, by]);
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

/** Has anybody done anything since the money came in? Then its entry stays. The interest it bore by itself goes back with it. */
async function hasMoved(client, id) {
  const { rows: [r] } = await client.query(
    `SELECT EXISTS (SELECT 1 FROM debt_repayment WHERE debt_engagement_id = $1 AND status <> 'REJECTED')
         OR EXISTS (SELECT 1 FROM debt_charge c JOIN debt_engagement e USING (debt_engagement_id)
                     WHERE c.debt_engagement_id = $1 AND NOT (c.owed AND c.kind IN ('INTEREST', 'CORRECTION'))
                       AND (c.entry_id IS NULL OR c.entry_id <> e.drawdown_entry_id))
         OR EXISTS (SELECT 1 FROM debt_schedule_line l JOIN cash_request cr ON cr.cash_request_id = l.cash_request_id
                     WHERE l.debt_engagement_id = $1 AND cr.status <> 'REJECTED') AS moved`, [id]);
  return r.moved === true;
}

/** Every loan whose money moved and is not repaid yet, oldest first. */
async function running(client) {
  const { rows } = await client.query("SELECT debt_engagement_id FROM debt_engagement WHERE status = 'ACTIVE' ORDER BY received_on NULLS LAST, created_at");
  return rows.map((r) => r.debt_engagement_id);
}

/** Forget every month's interest: their entries are being reversed. */
async function dropMonths(client, id) {
  await client.query("DELETE FROM debt_charge WHERE debt_engagement_id = $1 AND owed AND kind IN ('INTEREST', 'CORRECTION')", [id]);
}

/* ── What it costs the files ─────────────────────────────────────────────── */

/** What each charge already put on each file, net: [{ debt_charge_id, dossier_id, amount, n, costing_line_id }]. */
async function costsOf(client, chargeIds) {
  if (!chargeIds.length) return [];
  const { rows } = await client.query(
    `SELECT split_part(ce.source_ref, ':', 2)::uuid AS debt_charge_id, ce.dossier_id, ${netAmountSql("ce")} AS amount, COUNT(*)::int AS n,
            (array_agg(ce.costing_line_id ORDER BY ce.created_at DESC) FILTER (WHERE ce.costing_line_id IS NOT NULL))[1] AS costing_line_id
       FROM cost_entry ce
      WHERE ce.source_ref LIKE ANY(SELECT 'debt_charge:' || c || ':%' FROM unnest($1::text[]) c)
      GROUP BY 1, 2`, [chargeIds]);
  return rows;
}

/** What each file has carried of a loan's interest and fees, in francs. */
async function fileCosts(client, id) {
  const { rows } = await client.query("SELECT debt_charge_id FROM debt_charge WHERE debt_engagement_id = $1 AND entry_id IS NOT NULL", [id]);
  const out = new Map();
  for (const c of await costsOf(client, rows.map((r) => r.debt_charge_id))) out.set(c.dossier_id, (out.get(c.dossier_id) || 0) + Number(c.amount));
  return out;
}

/* ── Reminders sent ──────────────────────────────────────────────────────── */

/** Say a reminder is being sent. False when it was sent already: the caller then stays silent. */
async function claimReminder(client, id, key, sentTo) {
  const { rowCount } = await client.query(
    "INSERT INTO debt_reminder_sent (debt_engagement_id, reminder_key, sent_to) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [id, key, sentTo]);
  return rowCount === 1;
}

async function remindersSent(client, id) {
  const { rows } = await client.query("SELECT reminder_key, sent_to, sent_at FROM debt_reminder_sent WHERE debt_engagement_id = $1 AND sent_to > 0 ORDER BY sent_at DESC LIMIT 100", [id]);
  return rows;
}

/* ── The account that pays ───────────────────────────────────────────────── */

/** What an account of ours holds today, in its own currency: what it opened with and every validated entry since, as its own page says it. */
async function balanceOf(client, treasuryAccountId) {
  const { rows: [r] } = await client.query(
    `SELECT COALESCE(t.opening_balance, 0) + COALESCE((
              SELECT SUM(jl.debit - jl.credit) FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id
               WHERE jl.account_code = t.coa_code AND je.status = 'validated'), 0) AS balance
       FROM treasury_account t WHERE t.treasury_account_id = $1`, [treasuryAccountId]);
  return r ? Number(r.balance) : 0;
}

/** What an account held at the end of each day from `from` to `to`, by the books: [{ on, balance }]. */
async function dailyBalances(client, treasuryAccountId, { from, to }) {
  const { rows } = await client.query(
    `WITH acct AS (SELECT coa_code, COALESCE(opening_balance, 0) AS opening FROM treasury_account WHERE treasury_account_id = $1),
          moved AS (SELECT je.entry_date AS on_day, SUM(jl.debit - jl.credit) AS net
                      FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id
                     WHERE jl.account_code = (SELECT coa_code FROM acct) AND je.status = 'validated' AND je.entry_date <= $3::date
                     GROUP BY je.entry_date)
     SELECT to_char(d.on_day, 'YYYY-MM-DD') AS on_day,
            (SELECT opening FROM acct) + COALESCE((SELECT SUM(m.net) FROM moved m WHERE m.on_day <= d.on_day), 0) AS balance
       FROM generate_series($2::date, $3::date, interval '1 day') AS d(on_day) ORDER BY d.on_day`, [treasuryAccountId, from, to]);
  return rows.map((r) => ({ on: r.on_day, balance: Number(r.balance) }));
}

/** These accounts of the chart, whatever they are. */
async function accountsNamed(client, codes) {
  const { rows } = await client.query("SELECT code, label_fr, label_en, is_active, is_postable FROM chart_of_accounts WHERE code = ANY($1::text[])", [codes]);
  return rows;
}

/** The loans that run and are paid from one of our accounts. */
async function paidFrom(client, treasuryAccountId) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM ${FROM} WHERE e.status = 'ACTIVE' AND e.direction = 'BORROWED' AND e.treasury_account_id = $1`, [treasuryAccountId]);
  return rows;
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
       FROM ledger_seen h LEFT JOIN ${identity}person_seen u ON u.user_id = h.actor_user_id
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
  setFees, setFiles, setReminders, setPeople, setLines, replaceLinesBut, insertLine, updateLine, renumber, fees, lines, files, reminders, people, rateChanges, setRate,
  running, charges, insertCharge, dropCharges, dropMonths, costsOf, fileCosts, claimReminder, remindersSent, balanceOf, dailyBalances, accountsNamed, paidFrom, repayments, insertRepayment,
  updateRepayment, repaymentForUpdate, pendingRepayments, penaltyAsked, dropAskedPenalty, payouts, stillLeaving, requests, onAccount,
  insertChange, updateChange, changeForUpdate, changes, updateCharge, feePayments,
  drawnOn, drawings, treasuryAccount, treasuryAccounts, peopleToRemind, filesNamed, activePeople, hasMoved, history, lastRejectionNote, requestsAwaitingApproval,
};
