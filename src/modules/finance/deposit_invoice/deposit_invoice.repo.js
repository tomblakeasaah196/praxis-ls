/**
 * Deposit invoices (BIL-01): all SQL on `deposit_invoice`.
 *
 * What was received on one is the sum of the deposits recorded on it, never a
 * column: the money is in `advance`, and two figures for it could disagree. One
 * the bank took back was never received, so it is asked for again; one given back
 * to the client was, and says so apart (shared/finance/deposits.sql). What a
 * refund still waiting to be paid keeps is not left to deduct either (INV-56).
 */
"use strict";

const { insertOne, updateOne, page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { standsSql, refundedSql, refundAskedSql, leftSql } = require("../../../shared/finance/deposits.sql");
const { ordered, changedAt } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");
const { depositInvoice: { STATUSES } } = require("@praxis/shared");

const insert = (client, data) => insertOne(client, "deposit_invoice", data);
const update = (client, id, fields) => updateOne(client, "deposit_invoice", "deposit_invoice_id", id, fields);

/** Where it stands, from what was asked and what came: one reading for the list, the page and the paper. */
const STATUS_SQL = `CASE WHEN di.cancelled_at IS NOT NULL THEN 'CANCELLED' WHEN p.received >= di.amount THEN 'PAID'
                         WHEN p.received > 0 THEN 'PART_PAID' ELSE 'UNPAID' END`;
/** The deposits that can be given back, each with what is left of it. */
const refundableOf = (alias) =>
  `COALESCE(jsonb_agg(jsonb_build_object('advance_id', ${alias}.advance_id, 'number', ${alias}.doc_number, 'left', ${alias}.left_of_it::float)
     ORDER BY ${alias}.received_on, ${alias}.created_at) FILTER (WHERE ${alias}.left_of_it > 0), '[]')`;
/** What stands of a deposit: whether it came, what was given back, what the next invoice can take, and what a refund waiting to be paid keeps. */
const HELD = `${standsSql("adv")} AS stands, ${refundedSql("adv")} AS refunded, ${leftSql("adv")} AS left_of_it,
                     ${refundAskedSql("adv")} - ${refundedSql("adv")} AS kept`;
const PAID_JOIN = `LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(a.amount) FILTER (WHERE a.stands), 0) AS received, COALESCE(SUM(a.applied_amount), 0) AS applied,
                  COALESCE(SUM(a.refunded), 0) AS refunded, COALESCE(SUM(a.left_of_it), 0) AS left_to_deduct, COALESCE(SUM(a.kept), 0) AS kept_for_refund, COALESCE(SUM(a.vat_amount) FILTER (WHERE a.stands), 0) AS vat_amount,
                  MAX(a.received_on) FILTER (WHERE a.stands) AS received_on,
                  COALESCE(array_agg(a.advance_id ORDER BY a.received_on, a.created_at) FILTER (WHERE a.advance_id IS NOT NULL), '{}') AS advance_ids,
                  ${refundableOf("a")} AS refundable
             FROM (SELECT adv.*, ${HELD}
                     FROM advance adv WHERE adv.deposit_invoice_id = di.deposit_invoice_id) a
         ) p ON true`;

const COLUMNS = `di.deposit_invoice_id, di.doc_number, di.entity_id, di.client_id, di.dossier_id, di.quotation_id, di.amount::float AS amount,
       di.disbursement_amount::float AS disbursement_amount, di.service_amount::float AS service_amount, di.vat_counted, di.issued_on, di.created_at,
       di.cancelled_at, di.cancel_reason, p.received::float AS received, p.applied::float AS applied, p.refunded::float AS refunded, p.vat_amount::float AS vat_amount,
       p.received_on, p.advance_ids, ${STATUS_SQL} AS status`;

/** One, with what came on it. `forUpdate` holds it while money is recorded or it is cancelled. */
async function get(client, id, { forUpdate = false } = {}) {
  if (forUpdate) await client.query("SELECT 1 FROM deposit_invoice WHERE deposit_invoice_id = $1 FOR UPDATE", [id]);
  const { rows } = await client.query(
    `SELECT ${COLUMNS}, c.name AS client_name, d.ref AS dossier_ref, q.doc_number AS quotation_number
       FROM deposit_invoice di ${PAID_JOIN}
       LEFT JOIN client_master c ON c.client_id = di.client_id
       LEFT JOIN dossier_visible d ON d.dossier_id = di.dossier_id
       LEFT JOIN quotation q ON q.quotation_id = di.quotation_id
      WHERE di.deposit_invoice_id = $1`, [id]);
  return rows[0] || null;
}

/** The money received on one, oldest first, as its paper lists it. */
async function paymentsOn(client, id) {
  const { rows } = await client.query(
    `SELECT a.advance_id, a.doc_number AS number, a.received_on, a.amount::float AS amount, a.vat_amount::float AS vat,
            a.disbursement_amount::float AS disbursement, a.service_amount::float AS service
       FROM advance a WHERE a.deposit_invoice_id = $1 AND ${standsSql("a")} ORDER BY a.received_on, a.created_at, a.doc_number`, [id]);
  return rows;
}

/**
 * What the deposits already asked for on a file, and not paid yet, will cover:
 * the next one starts where they stop. A part payment took its share already,
 * so only what is left of each counts, disbursements first.
 */
async function askedOn(client, { dossierId, entityId }) {
  const { rows } = await client.query(
    `SELECT di.quotation_id, di.created_at AS at, di.amount::float AS amount, COALESCE(di.disbursement_amount, 0)::float AS disbursement, COALESCE(di.service_amount, 0)::float AS service, p.received::float AS received
       FROM deposit_invoice di ${PAID_JOIN}
      WHERE di.dossier_id = $1 AND di.entity_id = $2 AND di.cancelled_at IS NULL AND p.received < di.amount`, [dossierId, entityId]);
  return rows;
}

/**
 * The register: every deposit invoice, and every deposit recorded before there
 * were any, which keeps its own number and was paid when it was recorded.
 */
const REGISTER = `(
    SELECT 'DEPOSIT_INVOICE' AS kind, di.deposit_invoice_id AS id, di.doc_number, di.client_id, di.dossier_id, di.quotation_id,
           di.amount, di.issued_on, di.created_at, p.received, p.applied, p.refunded, p.left_to_deduct, p.kept_for_refund, p.vat_amount, p.received_on, p.advance_ids, p.refundable, ${STATUS_SQL} AS status, di.cancel_reason
      FROM deposit_invoice di ${PAID_JOIN}
    UNION ALL
    SELECT 'ADVANCE', a.advance_id, a.doc_number, a.client_id, a.dossier_id, NULL,
           a.amount, a.received_on, a.created_at, CASE WHEN a.stands THEN a.amount ELSE 0 END, a.applied_amount, a.refunded, a.left_of_it, a.kept, a.vat_amount, a.received_on, ARRAY[a.advance_id],
           ${refundableOf("a")}, CASE WHEN a.stands THEN 'PAID' ELSE 'CANCELLED' END, NULL
      FROM (SELECT adv.*, ${HELD}
              FROM advance adv WHERE adv.deposit_invoice_id IS NULL) a
     GROUP BY a.advance_id, a.doc_number, a.client_id, a.dossier_id, a.amount, a.received_on, a.created_at, a.stands, a.applied_amount, a.refunded, a.left_of_it, a.kept, a.vat_amount
  ) r
  LEFT JOIN client_master c ON c.client_id = r.client_id
  LEFT JOIN dossier_visible d ON d.dossier_id = r.dossier_id`;

/** `status` apart: the totals above the list count the rest. */
function filters(q, params, keys = ["client_id", "dossier_id", "quotation_id", "status"]) {
  const wh = [];
  for (const key of keys) {
    if (q[key]) { params.push(q[key]); wh.push(`r.${key} = $${params.length}`); }
  }
  if (q.q) {
    params.push(`%${q.q}%`);
    wh.push(`(c.name ILIKE $${params.length} OR r.doc_number ILIKE $${params.length} OR d.ref ILIKE $${params.length})`);
  }
  return wh;
}

/** Each row is named in the trail by its kind: `deposit_invoice:<id>`, `advance:<id>`. */
const ORDER = ordered(changedAt("lower(r.kind) || ':' || r.id", "r.created_at"), { issued_on: "r.issued_on", received_on: "r.received_on" });

/** What a row of the register says, of a deposit invoice and of a deposit that has none. */
const ROW = `r.kind, r.id, r.doc_number, r.client_id, r.dossier_id, r.quotation_id, r.amount::float AS amount, r.issued_on, r.created_at,
            r.received::float AS received, r.applied::float AS applied, r.refunded::float AS refunded, r.left_to_deduct::float AS left_to_deduct, r.kept_for_refund::float AS kept_for_refund, r.vat_amount::float AS vat_amount, r.received_on, r.advance_ids, r.refundable,
            r.status, r.cancel_reason, c.name AS client_name, d.ref AS dossier_ref`;

/** How many in each status, over the whole register, whatever status is asked for. */
async function countsOf(client, q) {
  const params = [];
  const where = filters(q, params, ["client_id", "dossier_id", "quotation_id"]);
  return countByStatus(client, { column: "r.status", from: REGISTER, where, params, statuses: STATUSES });
}

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = filters(q, params);
  const where = wh.length ? `WHERE ${wh.join(" AND ")}` : "";
  let first = "";
  if (q.focus) {
    // As text, like focusFirst: an address holding no uuid finds nothing instead of failing.
    params.push(String(q.focus));
    first = `(r.id::text = $${params.length} OR $${params.length} = ANY(r.advance_ids::text[])) DESC, `;
  }
  const { rows } = await client.query(
    `SELECT ${ROW}, ${ORDER.changed}, ${TOTAL_COL}
       FROM ${REGISTER} ${where} ORDER BY ${first}${ORDER.by(q, "r.issued_on DESC, r.created_at DESC, r.doc_number DESC")}, r.id LIMIT $1 OFFSET $2`, params);
  return { ...splitTotal(rows), figures: await countsOf(client, q) };
}

/** Where one deposit stands: by its deposit invoice, or by a deposit recorded on it. As text, like the list's `focus`. */
async function standing(client, id) {
  const { rows } = await client.query(`SELECT ${ROW} FROM ${REGISTER} WHERE r.id::text = $1 OR $1 = ANY(r.advance_ids::text[])`, [id]);
  return rows[0] || null;
}

/** What is still to come, what is held for invoices to deduct, and what is kept for the refunds asked for, whatever page is open. */
async function totals(client) {
  const { rows } = await client.query(
    `SELECT COUNT(*) FILTER (WHERE r.status IN ('UNPAID','PART_PAID'))::int AS unpaid_count,
            COALESCE(SUM(r.amount - r.received) FILTER (WHERE r.status IN ('UNPAID','PART_PAID')), 0)::float AS unpaid_amount,
            COALESCE(SUM(r.left_to_deduct), 0)::float AS held_amount, COALESCE(SUM(r.kept_for_refund), 0)::float AS kept_amount
       FROM ${REGISTER}`);
  return rows[0];
}

module.exports = { insert, update, get, paymentsOn, askedOn, list, standing, totals };
