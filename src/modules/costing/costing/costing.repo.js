/** Costing repository (MOD-46). costing + costing_line SQL lives here. */
"use strict";
const { standardRateJoin, STANDARD_RATE_COLUMNS } = require("../../master/expense_rate/standard-rate.sql");
const { clientHeadingJoin, CLIENT_HEADING_COLUMNS } = require("../../master/financial_dictionary/client-heading.sql");
const { COSTING_LINE: LINE_AMOUNTS, currencyJoin } = require("../../../shared/finance/line-money.sql");
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal, focusFirst } = require("../../../shared/db/query-helpers");
const { identityPrefix } = require("../../../shared/db/identity-schema");
const { sentBackAtSql, ofRejectedVersionSql } = require("./sent-back.sql");
const { kgPerUnit } = require("../../operations/_shared/standard-fields");
const { sortable } = require("../../../shared/records/changed-at");

const insert = (client, data) => insertOne(client, "costing", data);
const get = (client, id) => getById(client, "costing", "costing_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return get(client, id);
  return updateOne(client, "costing", "costing_id", id, fields, "*", null, { touch: "updated_at" });
}
function insertLine(client, data) { return insertOne(client, "costing_line", data); }

/* ── Line identity, and why it now has to survive an amendment (12771) ────────
 *
 * `replaceLines` used to delete every line and re-insert, so every
 * `costing_line_id` changed on every DRAFT save. Once a cash request claims a
 * budget line by its id, that is a link which breaks at exactly the moment it
 * matters — the amendment. The service therefore upserts in place, and these
 * three are what it needs.
 */

/** One line's columns, by id. Used by the in-place upsert. */
function updateLine(client, lineId, fields) {
  return updateOne(client, "costing_line", "costing_line_id", lineId, fields);
}

/** Drop the lines an amendment did not keep. `keepIds` may be empty (all go). */
async function deleteLinesExcept(client, costingId, keepIds = []) {
  await client.query(
    "DELETE FROM costing_line WHERE costing_id = $1 AND NOT (costing_line_id = ANY($2::uuid[]))",
    [costingId, keepIds],
  );
}

/**
 * Which of these budget lines are already claimed by a cash request, and by
 * which requests.
 *
 * The FK is RESTRICT, so deleting a claimed line raises a raw 23503 from inside
 * a transaction. This turns that into a sentence naming the requests, so the
 * author is told to reduce the line to zero rather than reading a constraint
 * name. Only LIVE claims count — a rejected request holds nothing.
 */
async function claimsOnLines(client, lineIds = []) {
  if (!lineIds.length) return [];
  const { rows } = await client.query(
    `SELECT crl.costing_line_id,
            COUNT(*)::int                                   AS claim_count,
            ARRAY_AGG(DISTINCT COALESCE(cr.doc_number, LEFT(cr.cash_request_id::text, 8))) AS doc_numbers
       FROM cash_request_line crl
       JOIN cash_request cr ON cr.cash_request_id = crl.cash_request_id
      WHERE crl.costing_line_id = ANY($1::uuid[])
        AND cr.status <> 'REJECTED'
      GROUP BY crl.costing_line_id`,
    [lineIds],
  );
  return rows;
}

/* ── The budget ledger (12771) ───────────────────────────────────────────────
 *
 * The four numbers a costing line is worth, in one query, with the claim
 * arithmetic done in SQL so the page does not fetch every cash request to add
 * them up.
 *
 * BUDGET is the line's CASH (`costing.rules.cashBudget`): what it costs us, and
 * the VAT we recover from its supplier, because the supplier must be paid in
 * full. `cost` and `recoverable_vat` are its two parts. `LINE_AMOUNTS`
 * (shared/finance/line-money.sql) is `costing.rules.lineAmounts` transcribed, and
 * the two must not drift.
 *
 * COMMITTED counts a claim from the moment its request is APPROVED, not from
 * the moment cash moves (owner decision Q2). Between approval and payment the
 * budget must NOT read as free, or a second request is approved against
 * headroom the first was already promised. A request settled short
 * (CLOSED_SHORT) commits only `settled_amount`, which CLOSE_BALANCE writes.
 *
 * PENDING is the same sum over requests still awaiting a decision. It consumes
 * nothing — it is there so a validator can see that headroom is spoken for
 * before they add to the queue.
 *
 * DISBURSED is APPORTIONED. Instalments are paid against the request, not
 * against its lines (owner decision Q15), so a line's share is its claim scaled
 * by how much of the request has been paid. It is a display figure and the
 * response names it as such; nothing is gated on it.
 *
 * `excludeCashRequestId` leaves ONE request out of every total — the answer to
 * "what was available to this request", as distinct from "what is left now".
 * Without it a request counts against itself the moment it is approved: its own
 * claim lands in `committed`, `remaining` drops by it, and the same claim then
 * reads as a breach of the budget it was approved against. Every caller that
 * asks on behalf of a particular request passes its id.
 */
/** What a payment request's line (`crl`, of the request `cr`) claims on the
 *  budget, and the share of it that has been paid. `cur` = the currency's decimals. */
const CLAIM_SQL = `COALESCE(crl.settled_amount,
                             ROUND(crl.budget_amount * (1 + COALESCE(crl.vat_percent, 0) / 100), cur.decimals))`;
const PAID_RATIO_SQL = `CASE
                      -- A SETTLED line's claim IS its share of the cash that
                      -- moved (CLOSE_BALANCE wrote it that way), so scaling it
                      -- by the request's paid ratio would discount it twice and
                      -- report less cash than the treasury actually issued.
                      WHEN crl.settled_amount IS NOT NULL THEN 1
                      WHEN cr.amount > 0 THEN cr.disbursed_amount / cr.amount
                      ELSE 0
                    END`;

const COMMITTING_STATUSES = ["APPROVED", "PARTIALLY_DISBURSED", "DISBURSED", "CLOSED_SHORT", "JUSTIFIED"];
const PENDING_STATUSES = ["SUBMITTED", "VALIDATED"];

/**
 * The claim arithmetic against one costing line, as a LATERAL — committed,
 * pending, and disbursed-apportioned.
 *
 * EXPORTED, and parameterised by placeholder number rather than copied, because
 * MOD-76 Budget Reconciliation asks the same question of the same rows: what has
 * been promised against this budget line, and what of it has actually been paid.
 * Two copies of commitment arithmetic disagree within a quarter, and the halves
 * that drift are exactly the ones nobody reconciles by hand.
 *
 * `committing` / `pending` are the `$n` placeholders holding the status arrays.
 * `exclude` is the placeholder holding a cash request id to leave out (the
 * worksheet's "how much was available to me" question), or null for callers that
 * want the whole truth — the reconciliation is one of those, since it reports
 * what happened rather than what a request may still claim.
 *
 * `advanced` is the part of `disbursed` handed to a person as a cash advance,
 * who answers for it; the rest an account paid straight to the supplier.
 *
 * Correlates on `cl.costing_line_id`, so the calling query must expose the
 * costing line as `cl`, and the sheet's currency as `cur` (`currencyJoin`).
 */
function claimsLateral({ committing, pending, exclude = null }) {
  return `LEFT JOIN LATERAL (
         SELECT
           COALESCE(SUM(k.claim) FILTER (WHERE k.status = ANY(${committing}::text[])), 0) AS committed,
           COALESCE(SUM(k.claim) FILTER (WHERE k.status = ANY(${pending}::text[])), 0) AS pending,
           COALESCE(SUM(ROUND(k.claim * k.paid_ratio, cur.decimals))
                    FILTER (WHERE k.status = ANY(${committing}::text[])), 0)             AS disbursed,
           COALESCE(SUM(ROUND(k.claim * k.paid_ratio, cur.decimals))
                    FILTER (WHERE k.status = ANY(${committing}::text[]) AND k.is_cash_advance), 0) AS advanced
           FROM (
             SELECT cr.status, cr.is_cash_advance,
                    ${CLAIM_SQL} AS claim,
                    ${PAID_RATIO_SQL} AS paid_ratio
               FROM cash_request_line crl
               JOIN cash_request cr ON cr.cash_request_id = crl.cash_request_id
              WHERE crl.costing_line_id = cl.costing_line_id
                ${exclude ? `AND (${exclude}::uuid IS NULL OR crl.cash_request_id <> ${exclude}::uuid)` : ""}
           ) k
       ) claims ON TRUE`;
}

async function budgetForCosting(client, costingId, { excludeCashRequestId = null } = {}) {
  const { rows } = await client.query(
    `SELECT cl.costing_line_id, cl.line_no, cl.label, cl.dictionary_item_id,
            cl.is_disbursement, cl.container_type_ref_id, cl.qty, cl.unit_cost,
            di.code  AS item_code,
            dr.code  AS container_type_code,
            dr.name_en AS container_type_en,
            dr.name_fr AS container_type_fr,
            ${LINE_AMOUNTS.net} AS net,
            ${LINE_AMOUNTS.vat} AS vat,
            ${LINE_AMOUNTS.cost} AS cost,
            ${LINE_AMOUNTS.recoverable} AS recoverable_vat,
            ${LINE_AMOUNTS.cash} AS budget,
            claims.committed, claims.pending, claims.disbursed
       FROM costing_line cl
       JOIN costing c ON c.costing_id = cl.costing_id
       ${currencyJoin("c")}
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = cl.dictionary_item_id
       LEFT JOIN dictionary_ref  dr ON dr.ref_id = cl.container_type_ref_id
       ${claimsLateral({ committing: "$2", pending: "$3", exclude: "$4" })}
      WHERE cl.costing_id = $1
      ORDER BY cl.line_no, cl.costing_line_id`,
    [costingId, COMMITTING_STATUSES, PENDING_STATUSES, excludeCashRequestId],
  );
  return rows;
}
// The reader needs the container name to display without a second round-trip,
// and the VAT code the line is sold at, which the quotation reads. It adds nothing
// to a costing. LEFT JOINs because most lines have no equipment dimension;
// a deactivated type must still render its name on a five-year-old sheet.
//
// `di` (12766) rides along so a reader knows whether the line's pass-through
// nature and its VAT were DERIVED from the catalogue or overridden by hand, and
// whether its disbursement should disclose upstream VAT — none of which can be
// re-derived from the line alone once the catalogue moves on.
const LINE_COLUMNS =
  "SELECT cl.*, dr.code AS container_type_code, dr.name_en AS container_type_en, " +
  "dr.name_fr AS container_type_fr, dr.extra AS container_type_extra, " +
  "tc.rate_percent AS tax_rate_percent, tc.code AS tax_code, " +
  "di.code AS item_code, di.unit_of_measure, di.subcategory, " +
  // The Financial Dictionary's own names, both languages: the printed sheet
  // uses the one matching its language rather than whichever copy the line
  // was saved with (a French sheet showed English descriptions).
  "di.label_en AS item_label_en, di.label_fr AS item_label_fr, " +
  "di.disbursement_vat_transparent, di.varies_by_equipment, " +
  // 14130: the catalogue's default family, beside the line's own override.
  CLIENT_HEADING_COLUMNS + " ";
const LINE_JOINS =
  " LEFT JOIN dictionary_ref dr ON dr.ref_id = cl.container_type_ref_id " +
  "LEFT JOIN tax_code tc ON tc.tax_code_id = cl.tax_code_id " +
  "LEFT JOIN dictionary_item di ON di.dictionary_item_id = cl.dictionary_item_id " +
  clientHeadingJoin("di") + " ";
/**
 * Just enough of each line to compute its logical identity (`rules.lineKey`)
 * and address it, and the VAT it is sold at, which a save that does not say it
 * keeps: the in-place upsert's read.
 *
 * Not `listLines`: that carries four LEFT JOINs so a reader can render the
 * sheet, and the upsert needs none of them. It runs on every DRAFT save.
 */
async function lineIdentities(client, costingId) {
  const { rows } = await client.query(
    "SELECT costing_line_id, dictionary_item_id, container_type_ref_id, label, line_no, is_disbursement, tax_code_id " +
      "FROM costing_line WHERE costing_id = $1 ORDER BY line_no, costing_line_id",
    [costingId],
  );
  return rows;
}

async function listLines(client, costingId) {
  // 12766: `line_no` is the sheet's order. This used to read by
  // `costing_line_id` — a uuid — so the order was arbitrary AND changed on every
  // save, because replaceLines deletes and re-inserts with fresh uuids.
  const { rows } = await client.query(
    LINE_COLUMNS + "FROM costing_line cl" + LINE_JOINS + "WHERE cl.costing_id = $1 ORDER BY cl.line_no, cl.costing_line_id",
    [costingId],
  );
  return rows;
}

/** Lines that are not on a sheet yet, those of a version (15872), read as `listLines` reads a sheet's. */
async function describeLines(client, lines) {
  const { rows } = await client.query(
    LINE_COLUMNS + "FROM jsonb_populate_recordset(NULL::costing_line, $1::jsonb) WITH ORDINALITY cl" + LINE_JOINS + "ORDER BY cl.ordinality",
    [JSON.stringify(lines)],
  );
  return rows;
}

const ORDER = sortable("costing", "c", { created_at: "c.created_at" });

/**
 * The registry query — search, status, period, dossier, with the true match
 * count alongside the page.
 *
 * Legacy's list.php took a text search across ref/file/client and a period
 * filter and reported a real total (`list.php:20-130`); ours took `dossier_id`
 * and `status` and nothing else, returned `SELECT *`, and had no money on the
 * row to show because the totals did not exist as columns until 12766.
 *
 * `TOTAL_COL` rather than a second COUNT query: one round trip, one WHERE
 * clause, and no chance of the two copies drifting.
 */
async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.dossier_id) { params.push(q.dossier_id); wh.push("c.dossier_id = $" + params.length); }
  if (q.status === "SENT_BACK") wh.push(sentBackAtSql("c") + " IS NOT NULL");
  else if (q.status) { params.push(q.status); wh.push("c.status = $" + params.length); }
  if (q.currency) { params.push(String(q.currency).toUpperCase()); wh.push("c.currency = $" + params.length); }
  if (q.q) {
    params.push("%" + q.q + "%");
    // Doc number, the file's own reference, and the client's name — the three
    // things anyone actually has to hand when looking for a sheet.
    wh.push(
      "(c.doc_number ILIKE $" + params.length +
      " OR d.ref ILIKE $" + params.length +
      " OR rq.public_ref ILIKE $" + params.length +
      " OR COALESCE(cm.name, rl.company_name) ILIKE $" + params.length + ")",
    );
  }
  // Period is bounded on the SHEET's own date, not created_at: a costing drafted
  // in March for a file that ships in June belongs to March's register.
  if (q.from) { params.push(q.from); wh.push("c.created_at >= $" + params.length); }
  if (q.to) { params.push(q.to); wh.push("c.created_at < ($" + params.length + "::date + 1)"); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "c.costing_id");
  const { rows } = await client.query(
    "SELECT c.*, d.ref AS dossier_ref, COALESCE(cm.name, rl.company_name) AS client_name, rq.public_ref AS request_ref, " +
      "st.key AS service_type_key, st.name_en AS service_name_en, st.name_fr AS service_name_fr, " +
      sentBackAtSql("c") + ` AS sent_back_at, ${ORDER.changed}, ` +
      TOTAL_COL + " " +
      "FROM costing c " +
      "LEFT JOIN dossier_visible d ON d.dossier_id = c.dossier_id " +
      "LEFT JOIN client_master cm ON cm.client_id = d.client_id " +
      // ENG-04: a sheet priced for a request before any file names its company.
      "LEFT JOIN quote_request rq ON rq.quote_request_id = c.quote_request_id AND c.dossier_id IS NULL " +
      "LEFT JOIN lead rl ON rl.lead_id = rq.lead_id " +
      "LEFT JOIN service_type st ON st.service_type_id = COALESCE(d.service_type_id, rq.service_type_id) " +
      where + ` ORDER BY ${first}${ORDER.by(q, "c.created_at DESC")}, c.costing_id LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

/**
 * The KPI strip, aggregated over the SAME filter the page used.
 *
 * Legacy called this its "shadow query" and it is the right shape: counts and
 * money computed in SQL over every matching row, not over the 50 the page
 * happens to hold. Ours had no equivalent — the client counted the rows it had
 * been given, so "Approved: 3" meant "3 on this page".
 *
 * Money aggregates on `total_ttc_xaf` only. Summing `total_ttc` would add a USD
 * sheet to an XAF one. `approved_ttc_xaf` is what was approved: an unlock that
 * is only asked for leaves the sheet approved, one that is granted does not.
 */
async function kpis(client, q = {}) {
  const params = [];
  const wh = [];
  if (q.dossier_id) { params.push(q.dossier_id); wh.push("c.dossier_id = $" + params.length); }
  if (q.status === "SENT_BACK") wh.push(sentBackAtSql("c") + " IS NOT NULL");
  else if (q.status) { params.push(q.status); wh.push("c.status = $" + params.length); }
  if (q.currency) { params.push(String(q.currency).toUpperCase()); wh.push("c.currency = $" + params.length); }
  if (q.q) {
    params.push("%" + q.q + "%");
    wh.push(
      "(c.doc_number ILIKE $" + params.length +
      " OR d.ref ILIKE $" + params.length +
      " OR rq.public_ref ILIKE $" + params.length +
      " OR COALESCE(cm.name, rl.company_name) ILIKE $" + params.length + ")",
    );
  }
  if (q.from) { params.push(q.from); wh.push("c.created_at >= $" + params.length); }
  if (q.to) { params.push(q.to); wh.push("c.created_at < ($" + params.length + "::date + 1)"); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS total, " +
      "COUNT(*) FILTER (WHERE c.status = 'DRAFT')::int AS draft, " +
      "COUNT(*) FILTER (WHERE c.status = 'SUBMITTED_FOR_VALIDATION')::int AS to_validate, " +
      "COUNT(*) FILTER (WHERE c.status = 'SUBMITTED_FOR_APPROVAL')::int AS to_approve, " +
      "COUNT(*) FILTER (WHERE c.status = 'APPROVED_LOCKED')::int AS approved, " +
      "COUNT(*) FILTER (WHERE c.status = 'UNLOCK_REQUESTED')::int AS unlock_requested, " +
      "COALESCE(SUM(c.total_ttc_xaf), 0) AS total_ttc_xaf, " +
      "COALESCE(SUM(c.total_ttc_xaf) FILTER (WHERE c.status IN ('APPROVED_LOCKED', 'UNLOCK_REQUESTED')), 0) AS approved_ttc_xaf " +
      "FROM costing c " +
      "LEFT JOIN dossier_visible d ON d.dossier_id = c.dossier_id " +
      "LEFT JOIN client_master cm ON cm.client_id = d.client_id " +
      "LEFT JOIN quote_request rq ON rq.quote_request_id = c.quote_request_id AND c.dossier_id IS NULL " +
      "LEFT JOIN lead rl ON rl.lead_id = rq.lead_id " + where,
    params,
  );
  const r = rows[0] || {};
  return {
    total: Number(r.total || 0),
    draft: Number(r.draft || 0),
    to_validate: Number(r.to_validate || 0),
    to_approve: Number(r.to_approve || 0),
    approved: Number(r.approved || 0),
    unlock_requested: Number(r.unlock_requested || 0),
    total_ttc_xaf: Number(r.total_ttc_xaf || 0),
    approved_ttc_xaf: Number(r.approved_ttc_xaf || 0),
  };
}

/**
 * The one live costing on a file, if there is one.
 *
 * REJECTED is excluded for the same reason `uq_costing_one_live_per_dossier`
 * excludes it: a rejected sheet is dead and must not present itself as the
 * file's costing. Used to turn the unique-index violation into a sentence that
 * names the sheet already there.
 */
async function liveForDossier(client, dossierId) {
  const { rows } = await client.query(
    "SELECT costing_id, doc_number, status FROM costing " +
      // An APPROVED sheet first, then the most recent: `LIMIT 1` with no order
      // was non-deterministic, so a file that had been through an unlock could
      // answer with either version depending on the plan. One costing per file
      // is the intent, but nothing in the schema enforces it (12774 note).
      "WHERE dossier_id = $1 AND status <> 'REJECTED' "
      + "ORDER BY (status = 'APPROVED_LOCKED') DESC, created_at DESC LIMIT 1",
    [dossierId],
  );
  return rows[0] || null;
}

/**
 * Another live costing on the same file, or priced for the same request, if any.
 * A costing refused before a rejection returned it to Draft (status REJECTED)
 * may have been replaced since: then it stays closed.
 */
async function otherLive(client, { costing_id: costingId, dossier_id: dossierId, quote_request_id: quoteRequestId }) {
  const { rows } = await client.query(
    `SELECT costing_id, doc_number, status FROM costing
      WHERE costing_id <> $1 AND status <> 'REJECTED' AND (dossier_id = $2 OR quote_request_id = $3)
      ORDER BY (status = 'APPROVED_LOCKED') DESC, created_at DESC LIMIT 1`,
    [costingId, dossierId || null, quoteRequestId || null],
  );
  return rows[0] || null;
}

/**
 * The costing gate for one operations file (12774) — everything the cash
 * request screen needs to answer "can this file be funded, and if not, who is
 * holding it up?" in one round trip.
 *
 * WHY IT IS ONE QUERY AND NOT THREE. This runs the moment somebody picks a file
 * in a dialog, before they have typed anything. Three sequential round trips to
 * paint a status line is how a dialog comes to feel slow, and the join is
 * cheap: the sheet, the person named to validate it, and the pending approval
 * task that names whoever must approve it.
 *
 * `awaiting_role_id` matters as much as `awaiting_user_id`: a workflow step can
 * be assigned to a ROLE, and then the person to chase is everyone holding it
 * rather than nobody.
 */
async function gateForDossier(client, dossierId) {
  const { rows } = await client.query(
    `SELECT c.costing_id, c.doc_number, c.status, c.total_ttc, c.currency,
            c.validator_id,
            COALESCE(e_v.signatory_name, v.full_name) AS validator_name,
            t.assigned_user_id AS awaiting_user_id,
            t.assigned_role_id AS awaiting_role_id,
            COALESCE(e_a.signatory_name, a.full_name) AS awaiting_user_name,
            r.name AS awaiting_role_name,
            (SELECT count(*) FROM costing_nudge n
              WHERE n.costing_id = c.costing_id AND n.sent_on = current_date) AS nudges_today
       FROM costing c
       LEFT JOIN person_seen v ON v.user_id = c.validator_id
       LEFT JOIN staff_seen e_v ON e_v.employee_id = v.employee_id
       -- The oldest PENDING step is the one actually blocking; a chain with two
       -- open steps is waiting on the first of them.
       LEFT JOIN LATERAL (
         SELECT assigned_user_id, assigned_role_id
           FROM approval_task
          WHERE entity_ref = 'costing:' || c.costing_id AND status = 'PENDING'
          ORDER BY created_at LIMIT 1
       ) t ON true
       LEFT JOIN person_seen a ON a.user_id = t.assigned_user_id
       LEFT JOIN staff_seen e_a ON e_a.employee_id = a.employee_id
       LEFT JOIN role r ON r.role_id = t.assigned_role_id
      WHERE c.dossier_id = $1 AND c.status <> 'REJECTED'
      ORDER BY (c.status = 'APPROVED_LOCKED') DESC, c.created_at DESC
      LIMIT 1`,
    [dossierId],
  );
  return rows[0] || null;
}

/**
 * The oldest open approval task on one costing (E2E-02): the chain step or the
 * sheet's own decision it is waiting on, with the role or person named. The
 * same joins as `gateForDossier`, for one costing rather than one file.
 */
async function pendingApproval(client, costingId) {
  const { rows } = await client.query(
    `SELECT t.approval_task_id, t.workflow_id, t.assigned_user_id, t.assigned_role_id,
            COALESCE(e.signatory_name, u.full_name) AS assigned_user_name,
            r.name AS assigned_role_name
       FROM approval_task t
       LEFT JOIN person_seen u ON u.user_id = t.assigned_user_id
       LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
       LEFT JOIN role r ON r.role_id = t.assigned_role_id
      WHERE t.entity_ref = $1 AND t.status = 'PENDING'
      ORDER BY t.created_at
      LIMIT 1`,
    ["costing:" + costingId],
  );
  return rows[0] || null;
}

/**
 * Every approval task this costing has had, oldest first, with its step and who
 * decided it, as the printed sheet names them (`approvalBoxes`, CST-08).
 *
 * The step is read through the task, so one removed from the chain since still
 * says what it was. People and roles are identity data and live in LIVE
 * whichever schema this is; `signatory_name` and the job title are what a seal
 * prints for the same person (document_signature.signInternal).
 */
async function approvalTrail(client, costingId) {
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT t.workflow_id, t.status, t.created_at, t.acted_at, t.note, t.decision_label,
            ${ofRejectedVersionSql("t", "$2::uuid")} AS of_rejected_version,
            ws.step_seq, ws.step_kind, ws.approver_kind,
            r.name AS role_name,
            COALESCE(NULLIF(btrim(e.signatory_name), ''), u.full_name) AS acted_by_name,
            e.job_title AS acted_by_title
       FROM approval_task t
       LEFT JOIN workflow_step ws ON ws.workflow_step_id = t.workflow_step_id
       LEFT JOIN ${id}role r ON r.role_id = t.assigned_role_id
       LEFT JOIN ${id}person_seen u ON u.user_id = t.acted_by
       LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
      WHERE t.entity_ref = $1
      ORDER BY t.created_at, ws.step_seq`,
    ["costing:" + costingId, costingId],
  );
  return rows;
}

/** The names of these roles, by id (an unsigned box names whose it is). */
async function roleNames(client, roleIds) {
  const ids = [...new Set((roleIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const id = await identityPrefix(client);
  const { rows } = await client.query(`SELECT role_id, name FROM ${id}role WHERE role_id = ANY($1::uuid[])`, [ids]);
  return new Map(rows.map((r) => [String(r.role_id), r.name]));
}

/** The person behind `preparedBy`, as their login. */
const preparerOf = (client, costingId) =>
  require("../../notification/notification.repo").requesterFor(client, "costing:" + costingId);

/**
 * Who prepared a costing nobody has sealed yet: whoever submitted it, else the
 * first person on its record. Once it is submitted its own seal says so, and
 * the sheet reads that first.
 */
async function preparedBy(client, costingId) {
  const userId = await preparerOf(client, costingId);
  if (!userId) return null;
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT COALESCE(NULLIF(btrim(e.signatory_name), ''), u.full_name) AS name
       FROM ${id}app_user u LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
      WHERE u.user_id = $1`,
    [userId],
  );
  return rows[0] ? rows[0].name : null;
}

/**
 * Everyone holding a role — the recipients when a step names a role, not a
 * person. Roles are a JOIN table (`user_role`), not a column on `app_user`, and
 * a suspended or locked account is not somebody to chase.
 */
function usersInRole(client, roleId) {
  return require("../../notification/notification.repo").roleRecipients(client, roleId);
}

/** Active users whose role explicitly grants line-manager authority. */
async function validatorCandidates(client) {
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT DISTINCT u.user_id, u.full_name, u.email
       FROM ${id}app_user u
       JOIN ${id}user_role ur ON ur.user_id = u.user_id
       JOIN ${id}role r ON r.role_id = ur.role_id
      WHERE u.status = 'ACTIVE' AND r.is_line_manager = true
      ORDER BY u.full_name NULLS LAST, u.email`,
  );
  return rows;
}

async function isValidatorCandidate(client, userId) {
  if (!userId) return false;
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT 1 FROM ${id}app_user u
       JOIN ${id}user_role ur ON ur.user_id = u.user_id
       JOIN ${id}role r ON r.role_id = ur.role_id
      WHERE u.user_id = $1 AND u.status = 'ACTIVE' AND r.is_line_manager = true
      LIMIT 1`,
    [userId],
  );
  return rows.length > 0;
}

/**
 * Does this user hold the tenant's SUPER_ADMIN role? The one account allowed to
 * validate AND approve the same sheet — it is the training account, which walks
 * a costing through every step alone to show how it works.
 */
async function isSuperAdmin(client, userId) {
  if (!userId) return false;
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT 1 FROM ${id}user_role ur
       JOIN ${id}role r ON r.role_id = ur.role_id
      WHERE ur.user_id = $1 AND r.code = 'SUPER_ADMIN'
      LIMIT 1`,
    [userId],
  );
  return rows.length > 0;
}

/** Reminders sent about this sheet today. The quota's numerator (12774). */
async function nudgesToday(client, costingId) {
  const { rows } = await client.query(
    "SELECT count(*)::int AS n FROM costing_nudge WHERE costing_id = $1 AND sent_on = current_date",
    [costingId],
  );
  return rows[0] ? rows[0].n : 0;
}

const insertNudge = (client, data) => insertOne(client, "costing_nudge", data);

/* ── the approval snapshot (12766) ─────────────────────────────────────────── */

function insertSnapshot(client, data) {
  return insertOne(client, "costing_approval_snapshot", data);
}

/** The most recent approval, or null for a sheet never approved. */
async function latestSnapshot(client, costingId) {
  const { rows } = await client.query(
    "SELECT * FROM costing_approval_snapshot WHERE costing_id = $1 ORDER BY approved_at DESC LIMIT 1",
    [costingId],
  );
  return rows[0] || null;
}

async function snapshotCount(client, costingId) {
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS n FROM costing_approval_snapshot WHERE costing_id = $1",
    [costingId],
  );
  return Number((rows[0] || {}).n || 0);
}

/* ── reads the suggest builder needs (12766) ───────────────────────────────── */

/**
 * A number typed in a file field that has no column of its own: the file
 * form keeps it in the JSON under the field's key ("chargeable_weight" on the
 * air forms). Anything that is not a plain number reads as NULL, never an
 * error, so one odd value cannot stop a costing from opening. `jsonCol` and
 * `key` are literals from this file, never input.
 */
const detailNumber = (jsonCol, key) =>
  `(CASE WHEN btrim(${jsonCol}->>'${key}') ~ '^[0-9]+(\\.[0-9]+)?$' ` +
  `THEN btrim(${jsonCol}->>'${key}')::numeric END)`;
/** The unit Sales chose beside a request's weight; the request's own is always in kg. */
const REQUEST_UNIT = `CASE WHEN ${detailNumber("q.file_details", "gross_weight")} IS NULL THEN 'KG'
                 ELSE COALESCE(NULLIF(q.file_details->>'weight_unit', ''), 'KG') END`;

/**
 * The file, with everything a costing needs to price itself: which service it
 * is (so the tiers resolve), which carrier is confirmed (so the rate cascade
 * has a scope), and the cargo figures the quantity drivers read.
 */
/**
 * ENG-04: the request a file-less costing prices, in the shape
 * `dossierForCosting` answers, so the suggestion and the sheet read it the same
 * way. `ref` is the request's reference; `client_name` the company's name, a
 * prospect's included. The request has no carrier yet.
 */
async function requestForCosting(client, quoteRequestId) {
  const { rows } = await client.query(
    `SELECT NULL::uuid AS dossier_id, q.quote_request_id, q.public_ref AS ref, q.lead_id,
            COALESCE(q.entity_id, l.entity_id) AS entity_id,
            COALESCE(q.client_id, l.client_id) AS client_id, q.service_type_id,
            NULL::uuid AS rate_provider_id,
            COALESCE(${detailNumber("q.file_details", "gross_weight")}, q.estimated_weight) AS gross_weight,
            ${REQUEST_UNIT} AS weight_unit, ${kgPerUnit(REQUEST_UNIT)} AS weight_unit_kg,
            COALESCE(${detailNumber("q.file_details", "package_count")}::int, q.package_count) AS package_count,
            COALESCE(${detailNumber("q.file_details", "volume_cbm")}, q.volume_cbm) AS volume_cbm,
            ${detailNumber("q.file_details", "chargeable_weight")} AS chargeable_weight,
            COALESCE(cm.name, l.company_name, q.requester_company) AS client_name,
            q.origin_location, q.destination_location, q.cargo_description,
            st.key AS service_type_key, st.name_en AS service_name_en, st.name_fr AS service_name_fr,
            NULL::text AS rate_provider_name,
            -- E2E-20: the scope the request carries, so Suggest Charges ticks
            -- only the work the request asks for (quote_request.scope.js).
            q.incoterm, q.trade_direction, q.service_scope, q.collection_location, q.delivery_location,
            -- COST-7: is the delivery outside the port's country?
            COALESCE(NULLIF(q.file_details->>'pod', ''), q.destination_location) AS port_name,
            COALESCE(NULLIF(q.file_details->>'place_delivery', ''), q.delivery_location) AS delivery_name,
            st.territory AS service_territory
       FROM quote_request q
       LEFT JOIN lead l ON l.lead_id = q.lead_id
       LEFT JOIN client_master cm ON cm.client_id = COALESCE(q.client_id, l.client_id)
       LEFT JOIN service_type st ON st.service_type_id = q.service_type_id
      WHERE q.quote_request_id = $1`,
    [quoteRequestId],
  );
  return rows[0] || null;
}

/** The costing request a sheet answers (ENG-04), newest first, or null. */
async function costingRequestFor(client, costingId) {
  const { rows } = await client.query(
    `SELECT cr.costing_request_id, cr.status, cr.due_at, cr.requested_by, cr.assigned_to, cr.priced_at, cr.cancelled_at,
            q.stage AS request_stage
       FROM costing_request cr
       JOIN quote_request q ON q.quote_request_id = cr.quote_request_id
      WHERE cr.costing_id = $1 ORDER BY cr.created_at DESC LIMIT 1`,
    [costingId],
  );
  return rows[0] || null;
}

/** The one live costing priced for a request that has no file yet (ENG-04). */
async function liveForRequest(client, quoteRequestId) {
  const { rows } = await client.query(
    `SELECT * FROM costing
      WHERE quote_request_id = $1 AND dossier_id IS NULL AND status <> 'REJECTED'
      ORDER BY created_at DESC LIMIT 1`,
    [quoteRequestId],
  );
  return rows[0] || null;
}

async function dossierForCosting(client, dossierId) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.entity_id, d.client_id, d.service_type_id,
            d.rate_provider_id, d.gross_weight, d.weight_unit, ${kgPerUnit("d.weight_unit")} AS weight_unit_kg, d.package_count,
            d.volume_cbm, ${detailNumber("d.details_json", "chargeable_weight")} AS chargeable_weight,
            cm.name AS client_name,
            st.key AS service_type_key, st.name_en AS service_name_en, st.name_fr AS service_name_fr,
            rp.name AS rate_provider_name,
            -- E2E-20: the scope the file's request carried, when a won request
            -- opened it; the file's own Incoterm otherwise.
            COALESCE(d.incoterm, q.incoterm) AS incoterm, q.trade_direction, q.service_scope,
            q.collection_location, q.delivery_location, st.territory AS service_territory,
            NULLIF(d.pod, '') AS port_name, COALESCE(NULLIF(d.place_delivery, ''), q.delivery_location) AS delivery_name
       FROM dossier_visible d
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
       LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
       LEFT JOIN rate_provider rp ON rp.rate_provider_id = d.rate_provider_id
       LEFT JOIN LATERAL (
         SELECT qr.incoterm, qr.trade_direction, qr.service_scope, qr.collection_location, qr.delivery_location
           FROM quote_request qr WHERE qr.dossier_id = d.dossier_id
          ORDER BY qr.settled_at DESC NULLS LAST LIMIT 1
       ) q ON true
      WHERE d.dossier_id = $1`,
    [dossierId],
  );
  return rows[0] || null;
}

/**
 * The tiered charge set for a service type — the query that has existed in
 * `financial_dictionary.repo.listItems` since 0630 and has never been reachable
 * from any route.
 *
 * Tiers NEST: asking for ADVANCED yields BASIC + ADVANCED. `tier` rides along
 * on every row so the picker can band them, which is why this is not simply
 * `listItems({ service_type_id, tier })` — that one returns the items and drops
 * which band each came from.
 */
async function tieredItems(client, { serviceTypeId, tier = "FULL" }) {
  const rank = { BASIC: 1, ADVANCED: 2, FULL: 3 }[String(tier).toUpperCase()] || 3;
  const { rows } = await client.query(
    `SELECT di.dictionary_item_id, di.code, di.label_en, di.label_fr, di.description,
            di.direction, di.category, di.subcategory, di.unit_of_measure,
            di.is_disbursement, di.is_billable, di.varies_by_equipment,
            di.disbursement_vat_transparent, di.currency, di.sibling_group,
            ${STANDARD_RATE_COLUMNS}, ${CLIENT_HEADING_COLUMNS},
            sti.tier, sti.sort_order
       FROM service_type_dictionary_item sti
       JOIN dictionary_item di ON di.dictionary_item_id = sti.dictionary_item_id
       ${standardRateJoin("di")} ${clientHeadingJoin("di")}
      WHERE sti.service_type_id = $1
        AND di.is_active = true
        AND (CASE sti.tier WHEN 'BASIC' THEN 1 WHEN 'ADVANCED' THEN 2 ELSE 3 END) <= $2
      ORDER BY sti.sort_order, di.code`,
    [serviceTypeId, rank],
  );
  return rows;
}

/**
 * The file's equipment, one row per container TYPE with its count.
 *
 * This is what drives quantity on an equipment-varying charge, and it is the
 * same table `marksFromContainers` renders `01*45'HC, 01*40'HC` from — so the
 * costing and the file's marks line can never disagree about what is shipping.
 * A file may hold one type on two lines (different load modes); a charge cares
 * only about the type, so the counts add.
 */
async function containerTypesOnFile(client, dossierId) {
  const { rows } = await client.query(
    `SELECT l.container_type_ref_id,
            SUM(l.qty)::int AS qty,
            MIN(l.seq) AS seq,
            dr.code AS container_type_code,
            dr.name_en AS container_type_en,
            dr.name_fr AS container_type_fr,
            dr.extra AS container_type_extra
       FROM dossier_container_line l
       JOIN dictionary_ref dr ON dr.ref_id = l.container_type_ref_id
      WHERE l.dossier_id = $1
      GROUP BY l.container_type_ref_id, dr.code, dr.name_en, dr.name_fr, dr.extra
      ORDER BY MIN(l.seq)`,
    [dossierId],
  );
  return rows;
}

/**
 * E2E-18: the equipment a REQUEST asks for (quote_request.containers, 15610),
 * in the shape `containerTypesOnFile` answers, so a request's costing fills
 * per-container quantities the way a file's does. An entry whose type is no
 * longer in the registry is skipped rather than failing the suggestion.
 */
async function containerTypesOnRequest(client, quoteRequestId) {
  const { rows } = await client.query(
    `SELECT dr.ref_id AS container_type_ref_id,
            SUM(CASE WHEN x.item->>'qty' ~ '^[0-9]+$' THEN (x.item->>'qty')::int ELSE 0 END)::int AS qty,
            MIN(x.n) AS seq,
            dr.code AS container_type_code,
            dr.name_en AS container_type_en,
            dr.name_fr AS container_type_fr,
            dr.extra AS container_type_extra
       FROM quote_request q
       CROSS JOIN LATERAL jsonb_array_elements(
         CASE WHEN jsonb_typeof(q.containers) = 'array' THEN q.containers ELSE '[]'::jsonb END
       ) WITH ORDINALITY AS x(item, n)
       JOIN dictionary_ref dr
         ON dr.kind = 'CONTAINER_TYPE' AND dr.ref_id::text = x.item->>'container_type_ref_id'
      WHERE q.quote_request_id = $1
      GROUP BY dr.ref_id, dr.code, dr.name_en, dr.name_fr, dr.extra
     HAVING SUM(CASE WHEN x.item->>'qty' ~ '^[0-9]+$' THEN (x.item->>'qty')::int ELSE 0 END) > 0
      ORDER BY MIN(x.n)`,
    [quoteRequestId],
  );
  return rows;
}

/**
 * Every expense rate for a set of dictionary items, in one round trip.
 *
 * The suggest builder prices up to ~30 lines. Calling `expense_rate.resolve`
 * per line is 30 queries against the same small table; the cascade itself is
 * pure (`expense_rate.rules.pickRate`), so the rows are fetched once and the
 * cascade applied in memory.
 *
 * A service we resell with no price of its own answers with its own-cost
 * line's (15815): what the carrier charges is one price, and both lines carry
 * the name of the service, so it can be entered on either.
 */
async function ratesForItems(client, itemIds) {
  if (!itemIds || !itemIds.length) return new Map();
  // A deactivated carrier's rates price no new costing (services audit D2):
  // left out here, so the cascade falls through to the carrier-free rate. A
  // costing already made stored its own unit_cost and is not re-read.
  const { rows } = await client.query(
    `SELECT er.expense_rate_id, asked.dictionary_item_id, er.rate_provider_id, er.container_type_ref_id,
            er.rate, er.currency, er.effective_from, er.effective_to, er.note
       FROM dictionary_item asked
       JOIN expense_rate er
         ON er.dictionary_item_id = asked.dictionary_item_id
         OR (asked.direction = 'REVENUE'
             AND er.dictionary_item_id IN (SELECT own.dictionary_item_id FROM dictionary_item own
                                            WHERE own.sibling_group = asked.sibling_group AND own.direction = 'EXPENSE')
             AND NOT EXISTS (SELECT 1 FROM expense_rate mine WHERE mine.dictionary_item_id = asked.dictionary_item_id))
       LEFT JOIN rate_provider rp ON rp.rate_provider_id = er.rate_provider_id
      WHERE asked.dictionary_item_id = ANY($1::uuid[])
        AND (er.rate_provider_id IS NULL OR rp.is_active IS NOT FALSE)`,
    [itemIds],
  );
  const byItem = new Map();
  for (const r of rows) {
    if (!byItem.has(r.dictionary_item_id)) byItem.set(r.dictionary_item_id, []);
    byItem.get(r.dictionary_item_id).push(r);
  }
  return byItem;
}

module.exports = {
  insert, get, update, deleteLinesExcept, insertLine, updateLine, listLines, describeLines, list, kpis,
  claimsOnLines, budgetForCosting, lineIdentities, COMMITTING_STATUSES, PENDING_STATUSES,
  // Shared with MOD-76 Budget Reconciliation so the budget and the actual are
  // computed off one definition each (see claimsLateral's header).
  LINE_AMOUNTS, currencyJoin, claimsLateral, CLAIM_SQL, PAID_RATIO_SQL,
  liveForDossier, otherLive, gateForDossier, pendingApproval, approvalTrail, roleNames, preparedBy, preparerOf, requestForCosting, liveForRequest, costingRequestFor, usersInRole, validatorCandidates, isValidatorCandidate, isSuperAdmin,
  nudgesToday, insertNudge,
  insertSnapshot, latestSnapshot, snapshotCount,
  dossierForCosting, tieredItems, containerTypesOnFile, containerTypesOnRequest, ratesForItems,
};
