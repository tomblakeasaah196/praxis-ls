/**
 * Treasury transfers (MOD-82): SQL only. The rules are the service's.
 *
 * Every read joins both accounts, so the list reads "Main bank → Head-office
 * cash box" without a second call, and names the people by their names.
 */
"use strict";

const { treasuryTransfer: { STATUSES } } = require("@praxis/shared");
const { insertOne, updateOne } = require("../../../shared/db/query-helpers");
const { identityPrefix } = require("../../../shared/db/identity-schema");
const { overdraftLimit } = require("../../../shared/finance/overdraft-limit");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const TABLE = "treasury_transfer";
const PK = "treasury_transfer_id";

/** The columns a write may touch. Everything else is the database's. */
const WRITABLE = [
  "doc_number", "entity_id", "source_account_id", "target_account_id", "amount", "currency",
  "target_amount", "target_currency", "exchange_rate", "fee_amount", "purpose", "planned_on",
  "status", "slip_vault_ids", "sent_on", "send_entry_id", "sent_rate_to_xaf", "received_on",
  "receive_entry_id", "received_rate_to_xaf", "fee_request_id", "counted_amount", "count_note",
  "shortfall_request_id", "created_by", "submitted_by", "submitted_at", "approved_by", "approved_at",
  "rejected_by", "rejected_at", "rejection_reason", "sent_by", "received_by", "cancelled_by",
  "cancelled_at", "cancel_reason",
];

const COLUMNS = `t.*,
  s.label AS source_label, s.kind AS source_kind, s.coa_code AS source_coa, s.currency AS source_currency,
  g.label AS target_label, g.kind AS target_kind, g.coa_code AS target_coa, g.currency AS target_account_currency,
  g.custodian_user_id AS target_custodian_user_id, g.float_limit AS target_float_limit,
  fr.doc_number AS fee_request_number, fr.status AS fee_request_status,
  sr.doc_number AS shortfall_request_number, sr.status AS shortfall_request_status`;

const FROM = `treasury_transfer t
  JOIN treasury_account s ON s.treasury_account_id = t.source_account_id
  JOIN treasury_account g ON g.treasury_account_id = t.target_account_id
  LEFT JOIN cash_request fr ON fr.cash_request_id = t.fee_request_id
  LEFT JOIN cash_request sr ON sr.cash_request_id = t.shortfall_request_id`;

/** Each person column and the name it is read out as. */
const NAME_OF = {
  created_by: "created_by_name", submitted_by: "submitted_by_name", approved_by: "approved_by_name",
  rejected_by: "rejected_by_name", sent_by: "sent_by_name", received_by: "received_by_name",
  cancelled_by: "cancelled_by_name", target_custodian_user_id: "target_custodian_name",
};

/** The people on a row, by name: identity data, read from the live schema. */
async function withNames(client, rows) {
  const keys = Object.keys(NAME_OF);
  const ids = new Set();
  for (const r of rows) for (const k of keys) if (r[k]) ids.add(r[k]);
  if (!ids.size) return rows;
  const id = await identityPrefix(client);
  const { rows: users } = await client.query(
    `SELECT user_id, full_name, email FROM ${id}person_seen WHERE user_id = ANY($1::uuid[])`,
    [[...ids]],
  );
  const name = new Map(users.map((u) => [u.user_id, u.full_name || u.email || null]));
  return rows.map((r) => {
    const out = { ...r };
    for (const k of keys) out[NAME_OF[k]] = r[k] ? name.get(r[k]) || null : null;
    return out;
  });
}

async function get(client, id) {
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE t.treasury_transfer_id = $1`, [id]);
  if (!rows[0]) return null;
  return (await withNames(client, rows))[0];
}

/** The row alone, locked: every write reads it this way first. */
async function getForUpdate(client, id) {
  const { rows } = await client.query("SELECT * FROM treasury_transfer WHERE treasury_transfer_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

const insert = (client, data) => insertOne(client, TABLE, data, "*", WRITABLE);
const update = (client, id, patch) => updateOne(client, TABLE, PK, id, patch, "*", WRITABLE);

/** The day the register shows for a transfer: the last thing that happened to it, or was planned. */
const DAY = "COALESCE(t.received_on, t.sent_on, t.planned_on, t.created_at::date)";
const ORDER = sortable("treasury_transfer", "t", { date: DAY });

/**
 * The list, newest first by the date its row shows: the day it arrived, else
 * was sent, else is planned for, else was drafted. `statuses` is the stage tab;
 * `accountId` either end; `q` the number, the purpose or either account's label.
 * `figures` counts each status under the same search, whichever stage is shown.
 */
async function list(client, { statuses = null, accountId = null, q = null, sort, limit = 50, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (accountId) { params.push(accountId); where.push(`(t.source_account_id = $${params.length} OR t.target_account_id = $${params.length})`); }
  if (q) {
    params.push(`%${q}%`);
    const p = `$${params.length}`;
    where.push(`(t.doc_number ILIKE ${p} OR t.purpose ILIKE ${p} OR s.label ILIKE ${p} OR g.label ILIKE ${p})`);
  }
  const figures = await countByStatus(client, { column: "t.status", from: FROM, where: [...where], params: [...params], statuses: STATUSES });
  if (statuses && statuses.length) { params.push(statuses); where.push(`t.status = ANY($${params.length}::text[])`); }
  const w = where.length ? "WHERE " + where.join(" AND ") : "";
  const { rows: [{ total }] } = await client.query(`SELECT count(*)::int AS total FROM ${FROM} ${w}`, params);
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT ${COLUMNS}, ${ORDER.changed} FROM ${FROM} ${w}
      ORDER BY ${ORDER.by({ sort }, `${DAY} DESC, t.created_at DESC`)}, t.treasury_transfer_id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { rows: await withNames(client, rows), total, limit, offset, figures };
}

/** The tiles: waiting approval, approved not sent, in transit (count and value), received this month. */
async function kpis(client) {
  const { rows: [k] } = await client.query(
    `SELECT count(*) FILTER (WHERE status = 'SUBMITTED')::int AS to_approve,
            count(*) FILTER (WHERE status = 'APPROVED')::int AS to_send,
            count(*) FILTER (WHERE status = 'IN_TRANSIT')::int AS in_transit,
            COALESCE(SUM(amount * COALESCE(sent_rate_to_xaf, 1)) FILTER (WHERE status = 'IN_TRANSIT'), 0)::numeric AS in_transit_value,
            count(*) FILTER (WHERE status = 'RECEIVED' AND received_on >= date_trunc('month', (SELECT company_today())))::int AS received_this_month
       FROM treasury_transfer`,
  );
  return {
    to_approve: k.to_approve, to_send: k.to_send, in_transit: k.in_transit,
    in_transit_value: Number(k.in_transit_value || 0), received_this_month: k.received_this_month,
  };
}

/** One account as a transfer needs it, with its ledger balance (the 360's arithmetic). */
async function account(client, id) {
  const { rows: [a] } = await client.query(
    "SELECT treasury_account_id, entity_id, label, kind, coa_code, currency, is_active, opening_balance, float_limit, custodian_user_id "
      + "FROM treasury_account WHERE treasury_account_id = $1",
    [id],
  );
  if (!a) return null;
  const { rows: [b] } = a.coa_code
    ? await client.query(
      "SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS posted FROM journal_line jl "
        + "JOIN journal_entry je ON je.entry_id = jl.entry_id WHERE jl.account_code = $1 AND je.status = 'validated'",
      [a.coa_code],
    )
    : { rows: [{ posted: 0 }] };
  return { ...a, overdraft_limit: await overdraftLimit(client, id), balance: Math.round((Number(a.opening_balance || 0) + Number((b && b.posted) || 0)) * 100) / 100 };
}

/** The base value 585 holds for this transfer: what its send entry debited. */
async function transitValue(client, sendEntryId, transitCoa) {
  const { rows: [r] } = await client.query(
    "SELECT COALESCE(SUM(debit_base), 0) AS v FROM journal_line WHERE entry_id = $1 AND account_code = $2",
    [sendEntryId, transitCoa],
  );
  return Number((r && r.v) || 0);
}

/** Per account, what is on its way out and on its way in (the Accounts board, §7.1). */
async function inTransitByAccount(client) {
  const { rows } = await client.query(
    `SELECT a.id, SUM(a.out_amount)::numeric AS out_amount, SUM(a.in_amount)::numeric AS in_amount FROM (
       SELECT source_account_id AS id, amount AS out_amount, 0 AS in_amount FROM treasury_transfer WHERE status = 'IN_TRANSIT'
       UNION ALL
       SELECT target_account_id, 0, target_amount FROM treasury_transfer WHERE status = 'IN_TRANSIT'
     ) a GROUP BY a.id`,
  );
  return new Map(rows.map((r) => [r.id, { out: Number(r.out_amount || 0), in: Number(r.in_amount || 0) }]));
}

/** The note the deciding step left, for a chain that rejected. */
async function lastRejectionNote(client, entityRef) {
  const { rows } = await client.query(
    "SELECT note FROM approval_task WHERE entity_ref = $1 AND status = 'REJECTED' ORDER BY acted_at DESC NULLS LAST LIMIT 1",
    [entityRef],
  );
  return rows[0] ? rows[0].note : null;
}

module.exports = { get, getForUpdate, insert, update, list, kpis, account, transitValue, inTransitByAccount, lastRejectionNote, WRITABLE };
