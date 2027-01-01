"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, listed, sameList } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const crud = makeRepo({ table: "tax_declaration", pk: "tax_declaration_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
  // API F-28: this repo uses makeRepo's list unchanged, which honours only
  // limit/offset/q — any other key was silently ignored. Now it is named.
  filterable: [],
});

/**
 * What is taken in turns: one tax of one period, whichever company it is for. A
 * company's own return and the one for every company owe the same money, so
 * making one, filing one and asking for its payment all wait here
 * (`cash_request.repo.holdSource`).
 */
const moneyOf = ({ kind, period_code: period }) => ({ kind: "TAX", id: `${kind} ${period}` });
const holdPeriod = (client, d) => require("../../costing/cash_request/cash_request.repo").holdSource(client, moneyOf(d));

/**
 * The return made already for this company, tax and period, or null. It is held
 * until the caller commits, and so is the right to make the first one: two
 * people who work out the same return take turns. One for every company together
 * has no company, which the table's own key does not compare, so several may
 * have been made: the furthest along is the return.
 */
async function holdReturn(client, { entity_id: entityId, kind, period_code: period }) {
  await holdPeriod(client, { kind, period_code: period });
  const { rows } = await client.query(
    `SELECT * FROM tax_declaration WHERE entity_id IS NOT DISTINCT FROM $1 AND kind = $2 AND period_code = $3
      ORDER BY array_position(ARRAY['PAID', 'FILED', 'APPROVED'], status) NULLS LAST, created_at DESC LIMIT 1 FOR UPDATE`,
    [entityId || null, kind, period],
  );
  return rows[0] || null;
}
/** Its figures, worked out now: on the return held, or on a new one. */
async function saveComputed(client, held, d) {
  const figures = [JSON.stringify(d.computed_dataset || {}), d.amount_due, d.due_on || null];
  const { rows } = held
    ? await client.query(
      "UPDATE tax_declaration SET computed_dataset = $2::jsonb, amount_due = $3, due_on = COALESCE($4, due_on), status = 'COMPUTED', updated_at = now() WHERE tax_declaration_id = $1 RETURNING *",
      [held.tax_declaration_id, ...figures])
    : await client.query(
      "INSERT INTO tax_declaration (entity_id, kind, period_code, computed_dataset, amount_due, due_on, status) VALUES ($1, $2, $3, $4::jsonb, $5, $6, 'COMPUTED') RETURNING *",
      [d.entity_id || null, d.kind, d.period_code, ...figures]);
  return rows[0];
}
/** `hold` keeps the row until the caller commits: two people who decide it take turns. */
async function getDeclaration(client, id, { hold = false } = {}) {
  const { rows } = await client.query(`SELECT * FROM tax_declaration WHERE tax_declaration_id = $1${hold ? " FOR UPDATE" : ""}`, [id]);
  return rows[0] || null;
}
const ORDER = sortable("tax_declaration", "t", { period_code: "t.period_code", due_on: "t.due_on" });
const STATUSES = ["COMPUTED", "APPROVED", "FILED", "PAID"];
const FROM = "tax_declaration t LEFT JOIN corporate_entity e ON e.entity_id = t.entity_id";
const COMPANY = "COALESCE(e.trading_name, e.legal_name)";

/** Whether a payment request asks for the money of return `t`, or paid it. A refused one does not. */
const paymentAsked = (t) => `EXISTS (SELECT 1 FROM cash_request r WHERE r.source_kind = 'TAX' AND r.source_id = ${t}.tax_declaration_id AND r.status <> 'REJECTED')`;
/** Return `o` covers a company that `company` covers too: one of them is for every company, or both are for the same one. */
const sameCompany = (o, company) => `(${o}.entity_id IS NULL OR ${company} IS NULL OR ${o}.entity_id = ${company})`;
/** The furthest along first. */
const FURTHEST = (o) => `array_position(ARRAY['PAID', 'FILED'], ${o}.status) NULLS LAST, ${paymentAsked(o)} DESC, (${o}.status = 'APPROVED') DESC, ${o}.created_at DESC`;

/**
 * Every return that covers this tax and period for this company: its own and the
 * one for every company, or all of them when it is for every company. Each with
 * the day it reached its status, in the time zone of the company.
 */
async function returnsCovering(client, { entity_id: entityId, kind, period_code: period }) {
  const zone = await require("../../../services/documents/numbering.service").tenantZone(client);
  const { rows } = await client.query(
    `SELECT o.tax_declaration_id, o.entity_id, o.status, ${COMPANY} AS company_name, ${paymentAsked("o")} AS payment_asked,
            (CASE o.status WHEN 'PAID' THEN o.paid_on WHEN 'FILED' THEN o.filed_on END)::text AS reached_on,
            (o.updated_at AT TIME ZONE $4)::date::text AS changed_on
       FROM tax_declaration o LEFT JOIN corporate_entity e ON e.entity_id = o.entity_id
      WHERE o.kind = $2 AND o.period_code = $3 AND ${sameCompany("o", "$1::uuid")}
      ORDER BY ${FURTHEST("o")}`,
    [entityId || null, kind, period, zone],
  );
  return rows.map(({ reached_on: reached, changed_on: changed, ...r }) => ({ ...r, on: reached || changed }));
}
/** The payment requests raised for it: the latest, and what they ask for together. One closed short asked for what it paid. */
const ASKED = `LEFT JOIN LATERAL (
   SELECT (ARRAY_AGG(r.cash_request_id ORDER BY r.created_at DESC))[1] AS latest,
          COALESCE(SUM(CASE WHEN r.status = 'CLOSED_SHORT' THEN r.disbursed_amount ELSE r.amount END), 0) AS amount
     FROM cash_request r
    WHERE r.source_kind = 'TAX' AND r.source_id = t.tax_declaration_id AND r.status <> 'REJECTED') asked ON true`;
/** Another return that covers the same tax and period for the same company, the furthest along: made before that was refused. */
const ALSO = `LEFT JOIN LATERAL (
   SELECT json_build_object('tax_declaration_id', o.tax_declaration_id, 'status', o.status, 'entity_id', o.entity_id, 'company_name', COALESCE(oe.trading_name, oe.legal_name)) AS found
     FROM tax_declaration o LEFT JOIN corporate_entity oe ON oe.entity_id = o.entity_id
    WHERE o.kind = t.kind AND o.period_code = t.period_code AND o.tax_declaration_id <> t.tax_declaration_id AND ${sameCompany("o", "t.entity_id")}
    ORDER BY ${FURTHEST("o")} LIMIT 1) also ON true`;
/** What can still be asked for: it is approved, or filed, and not paid. */
const LEFT = "CASE WHEN t.status IN ('APPROVED', 'FILED') THEN GREATEST(t.amount_due - asked.amount, 0) ELSE 0 END";

/**
 * The returns by the period they are for, the latest first. `q` is the tax and the
 * period ("TVA 2026-11"), the reference it was filed under or the company. `figures` counts each
 * status under the same search, whichever one is shown.
 */
async function listDeclarations(client, q = {}) {
  const { limit, offset } = page(q);
  const params = []; const wh = [];
  if (q.entity_id) { params.push(q.entity_id); wh.push("t.entity_id = $" + params.length); }
  if (q.kind) { params.push(q.kind); wh.push("t.kind = $" + params.length); }
  if (q.period_code) { params.push(q.period_code); wh.push("t.period_code = $" + params.length); }
  if (q.q) {
    params.push(`%${String(q.q).trim()}%`);
    wh.push("(" + ["t.kind || ' ' || t.period_code", "t.filed_ref", COMPANY].map((c) => `${c} ILIKE $${params.length}`).join(" OR ") + ")");
  }
  const figures = await countByStatus(client, { column: "t.status", from: FROM, where: [...wh], params: [...params], statuses: STATUSES });
  if (q.status) { params.push(q.status); wh.push("t.status = $" + params.length); }
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT t.*, ${COMPANY} AS company_name, asked.latest AS payment_request_id, ${LEFT} AS left_to_request, also.found AS also_in, ${ORDER.changed}, ${TOTAL_COL} FROM ${FROM} ${ASKED} ${ALSO} ${wh.length ? "WHERE " + wh.join(" AND ") : ""}
      ORDER BY ${ORDER.by(q, "t.period_code DESC, t.created_at DESC")}, t.tax_declaration_id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const found = listed(rows, { limit, offset });
  return sameList(found, found, figures);
}
async function setStatus(client, id, patch) {
  const params = [id, patch.status]; const sets = ["status = $2"];
  if (patch.filed_on !== undefined) { params.push(patch.filed_on); sets.push("filed_on = $" + params.length); }
  if (patch.filed_ref !== undefined) { params.push(patch.filed_ref); sets.push("filed_ref = $" + params.length); }
  const { rows } = await client.query(
    "UPDATE tax_declaration SET " + sets.join(", ") + ", updated_at = now() WHERE tax_declaration_id = $1 RETURNING *", params);
  return rows[0] || null;
}

module.exports = { ...crud, moneyOf, holdPeriod, holdReturn, returnsCovering, saveComputed, getDeclaration, listDeclarations, setStatus };
