/**
 * Budget Reconciliation repository (MOD-76).
 *
 * ── THE ONE IDEA ────────────────────────────────────────────────────────────
 *
 * `gridFor` reads from `costing_line`, not from `dossier_reconciliation_line`.
 *
 * That is the whole module. The legacy copied the costing's lines into
 * `ocr_line` at draft time and so did this module's previous `buildLines`; a
 * copy is a decision to go stale, and rebuilding it destroys whatever a human
 * typed (which is why the old `deleteLines` could only be called on a DRAFT).
 * Projecting instead means an amended costing IS an amended reconciliation:
 * a new budget line appears here on the next read, on a sheet settled last
 * month, with every other line's typed values untouched. Owner decision Q6.
 *
 * So this table is SPARSE. A costing line nobody has touched has no row and
 * still renders. A row appears the moment someone types into it, and holds only
 * what they typed: the actual, the date it was spent, the reason for an
 * overrun, the cash returned.
 */
"use strict";

const costingRepo = require("../costing/costing.repo");
const {
  signedAmountSql, netAmountSql, SETTLED_CATEGORY, REVERSAL_CATEGORY, BILL_REVERSAL_CATEGORY,
  COST_ORIGIN_COLUMNS, COST_ORIGIN_JOIN,
} = require("../../../shared/finance/cost-entry-sql");
const { lineAmountSql } = require("../../../shared/finance/line-money.sql");
const { PAID_STATUSES } = require("../cash_request/cash_request.rules");

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
/** Paid out, and not accounted for yet. */
const AWAITING_ACCOUNT = ["PARTIALLY_DISBURSED", "DISBURSED", "CLOSED_SHORT"];

/**
 * What the file already carries for a budget line, SIGNED by category.
 *
 * settle() records a downward correction as a `cost_entry` row that still holds
 * a POSITIVE `amount`: chk_cost_entry_amount_nonneg (0497) forbids a negative.
 * An unsigned `SUM(ce.amount)` would read a correction DOWN as spend UP, and not
 * only on screen: settle() computes each line's delta as `target − carried`, so
 * a total inflated by a reversal feeds straight back into the next delta and the
 * mistake COMPOUNDS on every re-settle.
 *
 * The signed sum is `netAmountSql` from `shared/finance/cost-entry-sql`, the ONE
 * definition every "net actual" read of `cost_entry` shares (the file 360, the
 * margin report, the master-ledger matrix, …), so the read and the writer
 * (`dossier_reconciliation.service.settle()`) cannot drift apart.
 */
const CARRIED_SQL = netAmountSql("ce");

/** A cost that has a paper of its own, not one a settlement of the sheet wrote. */
const RECORDED = `ce.category IS DISTINCT FROM '${SETTLED_CATEGORY}' AND ce.category IS DISTINCT FROM '${REVERSAL_CATEGORY}'`;

/**
 * From what the file carries to the TTC a person types beside it, the way back
 * from `rules.carriedFor`: a charge paid for the client is carried with its
 * supplier's VAT (KB §6.7), so it is its TTC already; a service of ours is
 * carried before VAT, and takes back the VAT of its own line. A line of 0
 * implies no rate. Reads `cl`, `tc` and `cur`, as `COSTING_LINE` does.
 *
 * The books, and so the costs, are in francs, and the grid is in its costing's
 * currency: whoever compares the two divides by that costing's rate (E2E-95).
 */
const CARRIED_TO_TTC = (({ net, ttc }) =>
  `CASE WHEN cl.is_disbursement THEN 1 ELSE COALESCE(${ttc} / NULLIF(${net}, 0), 1) END`)(costingRepo.LINE_AMOUNTS);

/* ═══════════════ Unaccounted spend (guide §8.1, owner decision B) ═════════ */

/**
 * The tray: every cost posted to this file that the approved costing does not
 * carry — `costing_line_id` still NULL.
 *
 * One indexed read, anchored on `dossier_id` with the partial index
 * `ix_cost_entry_unaccounted` (13830): the common "nothing unaccounted" case
 * is an empty index range, not a scan. The only other index the read could
 * reach is the wrong way around — `ix_cost_entry_costing_line` (13801) is
 * PARTIAL on `costing_line_id IS NOT NULL`, the opposite of this filter.
 *
 * `cost_entry` has NO currency column — the amount is booked in the ledger's
 * currency, and the sheet's single currency lives on the reconciliation header
 * (`dossier_reconciliation.currency`, 13801). So nothing per-row here: the
 * header surfaces the currency once.
 *
 * The amount comes back SIGNED, with the discipline of every other net-actual
 * read (shared/finance/cost-entry-sql): a `reconciliation_reversal` row is a
 * positive amount the ledger treats as a credit, so it must read negative or
 * the tray would show a correction DOWN as spend UP.
 *
 * A bill reversed before anybody mapped it is not here: the cost and its credit
 * come to nothing, and there is nothing left to put on a budget line.
 */
const ON_NO_LINE = `ce.costing_line_id IS NULL
        AND ce.category IS DISTINCT FROM '${BILL_REVERSAL_CATEGORY}'
        AND NOT EXISTS (SELECT 1 FROM cost_entry back WHERE back.source_ref = 'cost_entry:' || ce.cost_entry_id || ':reversal')`;
const UNACCOUNTED = `ce.dossier_id = $1 AND ${ON_NO_LINE}`;

async function unaccountedFor(client, { dossierId }) {
  const { rows } = await client.query(
    `SELECT ce.cost_entry_id, ce.dictionary_item_id, ${signedAmountSql("ce")} AS amount,
            ce.category, ce.spent_on, ce.created_at, ce.document_ref,
            ${COST_ORIGIN_COLUMNS}
       FROM cost_entry ce ${COST_ORIGIN_JOIN}
      WHERE ${UNACCOUNTED}
      ORDER BY ce.created_at, ce.cost_entry_id`,
    [dossierId],
  );
  return rows;
}

/**
 * One tray row with its journal link, fetched LAZILY (the tray's own detail
 * endpoint).
 *
 * The sheet GET says what each cost is and where it comes from, because the tray
 * rides on EVERY read of the sheet. The journal entry itself (when it posted,
 * what it says, its status) is a detail a person asks for by expanding one row,
 * so it is its own query and costs nothing until it is asked.
 *
 * Returns null for an entry that is not this dossier's, or that has since
 * been mapped: the caller 404s those honestly rather than showing a row that
 * is no longer unaccounted.
 */
async function unaccountedEntry(client, { dossierId, costEntryId }) {
  const { rows } = await client.query(
    `SELECT ce.cost_entry_id, ce.dictionary_item_id, ${signedAmountSql("ce")} AS amount,
            ce.category, ce.spent_on, ce.created_at, ce.document_ref, ce.entry_id,
            origin.entry_date, origin.description, origin.status,
            ${COST_ORIGIN_COLUMNS}
       FROM cost_entry ce ${COST_ORIGIN_JOIN}
      WHERE ce.cost_entry_id = $2 AND ${UNACCOUNTED}`,
    [dossierId, costEntryId],
  );
  return rows[0] || null;
}

/**
 * Map one unaccounted entry to a budget line — the fix that clears the tray
 * (owner decision B).
 *
 * `costing_line_id` has existed since 13801 for exactly this: settlement
 * writes it, and this is the second, human, writer. Updating the ledger row
 * in place (never inserting a twin) is what keeps settle()'s delta arithmetic
 * honest — the line's posted total moves, and the next settlement sees the
 * spend where it belongs.
 *
 * `AND costing_line_id IS NULL` makes a double-map a no-op rather than an
 * overwrite: an entry mapped between the read and the write cannot be
 * re-homed by a stale click.
 */
async function mapUnaccountedEntry(client, { costEntryId, costingLineId, dossierId }) {
  const { rows } = await client.query(
    `UPDATE cost_entry
        SET costing_line_id = $1
      WHERE cost_entry_id = $2
        AND dossier_id = $3
        AND costing_line_id IS NULL
      RETURNING cost_entry_id, costing_line_id, dossier_id`,
    [costingLineId, costEntryId, dossierId],
  );
  return rows[0] || null;
}

/**
 * The payment requests whose cash was handed to a person for this file, oldest
 * first, for the settlement to account for (guide §4.4 step 3, §7.2): the
 * advances of each, and what each paid for, line by line. Overhead advances
 * (dossier_id NULL) are not a file's: a holder's own float is never retired
 * against an operations file.
 *
 * `justified` and `returned` are what the books already hold, so settlement can
 * post the DELTA only (owner safeguard 1): cash a holder already handed back at
 * the window is not taken back a second time. An amount written off closed part
 * of the advance and is neither of the two.
 *
 * The advances are read from the payments: each instalment is an advance of its
 * own, and the request itself only keeps the first (10719). Read from the
 * request, a second instalment stayed open for ever.
 */
async function cashRequestsForDossier(client, { dossierId }) {
  const params = [dossierId, costingRepo.COMMITTING_STATUSES];
  const [{ rows: advances }, { rows: paid }] = [
    await client.query(
      `SELECT ra.regie_advance_id, ra.entity_id, ra.amount, ra.justified_amount, ra.returned_amount,
              ra.state, ra.holder_user_id, ra.issued_on,
              COALESCE((SELECT SUM(rr.amount) FROM regie_retirement rr
                         WHERE rr.regie_advance_id = ra.regie_advance_id AND rr.kind = 'WRITE_OFF'), 0) AS written_off,
              cr.cash_request_id, cr.doc_number AS cash_request_ref
         FROM regie_advance ra
         JOIN cash_request_payment p ON p.regie_advance_id = ra.regie_advance_id
         JOIN cash_request cr ON cr.cash_request_id = p.cash_request_id
        WHERE cr.dossier_id = $1 AND cr.status = ANY($2::text[])
        ORDER BY ra.issued_on, cr.created_at, ra.created_at, ra.regie_advance_id`,
      params,
    ),
    await client.query(
      `SELECT cr.cash_request_id, crl.costing_line_id, SUM(ROUND(${costingRepo.CLAIM_SQL} * ${costingRepo.PAID_RATIO_SQL}, cur.decimals)) AS paid
         FROM cash_request cr
         JOIN cash_request_line crl ON crl.cash_request_id = cr.cash_request_id
         ${costingRepo.currencyJoin("cr")}
        WHERE cr.dossier_id = $1 AND cr.status = ANY($2::text[]) AND cr.is_cash_advance AND crl.costing_line_id IS NOT NULL
        GROUP BY cr.cash_request_id, crl.costing_line_id`,
      params,
    ),
  ];
  const requests = new Map();
  for (const a of advances) {
    if (!requests.has(a.cash_request_id)) {
      requests.set(a.cash_request_id, {
        cash_request_id: a.cash_request_id, ref: a.cash_request_ref, advances: [], justified: 0, returned: 0, open: 0,
        paid: paid.filter((p) => p.cash_request_id === a.cash_request_id),
      });
    }
    const [amount, justified, closed, writtenOff] = [a.amount, a.justified_amount, a.returned_amount, a.written_off].map((n) => Number(n) || 0);
    const left = round2(amount - justified - closed);
    const r = requests.get(a.cash_request_id);
    r.advances.push({ ...a, open: left });
    r.justified = round2(r.justified + justified);
    r.returned = round2(r.returned + closed - writtenOff);
    r.open = round2(r.open + left);
  }
  return [...requests.values()];
}

/**
 * The file's payment requests that still wait to be accounted for. After the
 * régie retirements in settle(), any whose open balance is now zero (all lines
 * accounted for) flip to JUSTIFIED (guide §4.4 step 5): `advance_open` says one
 * of its instalments is not accounted for yet. A request paid straight from an
 * account has none. One closed short waits like the others: what was paid of it
 * still has to be accounted for.
 */
async function disbursedCashRequests(client, { dossierId }) {
  const { rows } = await client.query(
    `SELECT cr.cash_request_id, cr.regie_advance_id, cr.doc_number, cr.status,
            EXISTS (SELECT 1 FROM cash_request_payment p
                      JOIN regie_advance ra ON ra.regie_advance_id = p.regie_advance_id
                     WHERE p.cash_request_id = cr.cash_request_id
                       AND ra.amount - ra.justified_amount - ra.returned_amount > 0.005) AS advance_open
       FROM cash_request cr
      WHERE cr.dossier_id = $1
        AND cr.status = ANY($2::text[])`,
    [dossierId, AWAITING_ACCOUNT],
  );
  return rows;
}

const closeCashRequest = (client, cashRequestId) =>
  client.query("UPDATE cash_request SET status = 'JUSTIFIED' WHERE cash_request_id = $1 AND status = ANY($2::text[])", [cashRequestId, AWAITING_ACCOUNT]);

/** Dossier's entity_id, required for journal entry posting (analytic). */
async function dossierEntityId(client, { dossierId }) {
  const { rows } = await client.query(
    "SELECT entity_id FROM dossier WHERE dossier_id = $1",
    [dossierId],
  );
  return rows[0] ? rows[0].entity_id : null;
}

/* ═══════════════════════════ The header ══════════════════════════════════ */

async function get(client, id) {
  const { rows } = await client.query(
    "SELECT * FROM dossier_reconciliation WHERE reconciliation_id = $1",
    [id],
  );
  return rows[0] || null;
}

async function forDossier(client, dossierId) {
  const { rows } = await client.query(
    "SELECT * FROM dossier_reconciliation WHERE dossier_id = $1",
    [dossierId],
  );
  return rows[0] || null;
}

/**
 * Open the file's reconciliation, or return the one that is already there.
 *
 * ON CONFLICT DO NOTHING against `uq_reconciliation_one_per_dossier` (13801),
 * so two people opening the same file at the same moment get the same row
 * rather than one of them getting a 23505. One per file, for ever (Q6) — this
 * is the only place a reconciliation is ever created.
 */
async function open(client, { dossierId, actorUserId, currency, rate }) {
  const { rows } = await client.query(
    `INSERT INTO dossier_reconciliation (dossier_id, created_by, currency, exchange_rate_to_xaf, status)
     VALUES ($1, $2, COALESCE($3, 'XAF'), COALESCE($4::numeric, 1), 'OPEN')
     ON CONFLICT (dossier_id) DO NOTHING
     RETURNING *`,
    [dossierId, actorUserId, currency, rate],
  );
  // DO NOTHING returns no row when somebody else won the race, so the SELECT is
  // the answer in exactly that case — and is never skipped on the strength of
  // an INSERT that may legitimately have written nothing.
  return rows[0] || forDossier(client, dossierId);
}

/**
 * Is there anything to reconcile yet: cash given on a payment request of the
 * file, or a cost recorded on it (a supplier's invoice, or any other)?
 */
async function moneyMoved(client, dossierId) {
  const { rows } = await client.query(
    `SELECT EXISTS (SELECT 1 FROM cash_request WHERE dossier_id = $1 AND (status = ANY($2::text[]) OR disbursed_amount > 0))
         OR EXISTS (SELECT 1 FROM cost_entry WHERE dossier_id = $1) AS moved`,
    [dossierId, PAID_STATUSES],
  );
  return rows[0].moved === true;
}

async function setStatus(client, id, { sql, params = [] }) {
  const { rows } = await client.query(
    `UPDATE dossier_reconciliation SET ${sql} WHERE reconciliation_id = $1 RETURNING *`,
    [id, ...params],
  );
  return rows[0] || null;
}

/* ═══════════════════════════ The grid ════════════════════════════════════ */

/**
 * Every budget line on the file's approved costing, with what has been claimed
 * against it, what has been paid, whatever a human has entered, and what the
 * ledger already knows.
 *
 * `LINE_AMOUNTS` and `claimsLateral` come from `costing.repo` rather than being
 * written again here: the budget bar the cash request draws against and the
 * budget column on this sheet have to be the same number, and the only way to
 * guarantee that is one definition. See `claimsLateral`'s header.
 *
 * `justification_required` is its own small LATERAL because the CASH REQUEST is
 * SSOT for the tick (Q9): the dictionary seeds it, a person may turn it on or
 * off, and re-deriving it from `dictionary_item` here would silently throw that
 * decision away. `bool_or` because if ANY claim that was paid against this
 * budget line was ticked, the line owes a receipt; one not paid yet owes none.
 *
 * `posted` / `posted_ttc` (13802, PR 2). Now that settlement writes
 * `cost_entry.costing_line_id`, a join is meaningful. `posted` is what the file
 * carries for the line, in francs (`cost_entry.amount`); `posted_ttc` is the same
 * money in the basis and the currency of the grid (`CARRIED_TO_TTC`), so the pre-fill rule (Q2 = C) can put
 * the TTC number in front of a person without mixing the two in one column. The
 * pre-fill is what the file knows, else what was paid out. The SUM is SIGNED
 * (`CARRIED_SQL`), or a downward correction would read as extra spend and the
 * pre-fill would show it.
 *
 * `recorded_ttc` is the part of it that came from a paper of its own (a
 * supplier's bill, a cost somebody recorded) and not from settling this sheet:
 * the file's cash did not pay for that. `paid_on` is the last day cash left for
 * the line, the day offered until somebody gives another.
 */
const gridFor = (client, { dossierId }) => gridOf(client, { dossierIds: [dossierId] });

/** The same for several files at once, or for all of them: what Cost Tracking adds up. A file has one reconciliation. */
async function gridOf(client, { dossierIds = null } = {}) {
  const claims = costingRepo.claimsLateral({ committing: "$2", pending: "$3" });
  const line = costingRepo.LINE_AMOUNTS;
  const { rows } = await client.query(
    `SELECT c.dossier_id, c.currency, c.exchange_rate_to_xaf,
            cl.costing_line_id, cl.line_no, cl.label, cl.dictionary_item_id,
            cl.is_disbursement, cl.qty, cl.unit_cost,
            di.code                              AS item_code,
            di.label_en                          AS item_label_en,
            di.label_fr                          AS item_label_fr,
            dr.code                              AS container_type_code,
            dr.name_en                           AS container_type_en,
            dr.name_fr                           AS container_type_fr,
            ${line.net}                                   AS net,
            ${line.vat}                                   AS vat,
            ${line.ttc}                                   AS budget_ttc,
            claims.committed, claims.pending, claims.disbursed, claims.advanced,
            COALESCE(post.posted, 0)                      AS posted,
            COALESCE(post.posted_ttc, 0)                  AS posted_ttc,
            COALESCE(post.recorded_ttc, 0)                AS recorded_ttc,
            COALESCE(post.settled_net, 0)                 AS settled_net,
            paid.paid_on,
            COALESCE(just.justification_required, false)  AS justification_required,
            rl.line_id, rl.actual_ttc, rl.actual_source, rl.spent_on,
            rl.variance_reason, rl.reason_group_id, rl.returned_amount,
            rl.updated_at, rl.updated_by, rl.vat_recovered, rl.vat_booked,
            COALESCE(docs.document_count, 0)              AS document_count, docs.invoice_vat,
            COALESCE(docs.proved, 0)                      AS proved,
            COALESCE(bills.paid, 0)                       AS bills_paid
       FROM costing_line cl
       JOIN costing c            ON c.costing_id = cl.costing_id
       ${costingRepo.currencyJoin("c")}
       LEFT JOIN tax_code tc     ON tc.tax_code_id = cl.tax_code_id
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = cl.dictionary_item_id
       LEFT JOIN dictionary_ref dr  ON dr.ref_id = cl.container_type_ref_id
       ${claims}
       LEFT JOIN LATERAL (
         SELECT bool_or(crl.justification_required) AS justification_required
           FROM cash_request_line crl
           JOIN cash_request cr ON cr.cash_request_id = crl.cash_request_id
          WHERE crl.costing_line_id = cl.costing_line_id
            AND cr.status = ANY($4::text[])
       ) just ON TRUE
       LEFT JOIN LATERAL (
         SELECT COALESCE(${CARRIED_SQL}, 0) AS posted,
                ROUND(COALESCE(${CARRIED_SQL}, 0) * ${CARRIED_TO_TTC} / NULLIF(c.exchange_rate_to_xaf, 0), cur.decimals) AS posted_ttc,
                ROUND(COALESCE(SUM(${signedAmountSql("ce")}) FILTER (WHERE ${RECORDED}), 0) * ${CARRIED_TO_TTC} / NULLIF(c.exchange_rate_to_xaf, 0), cur.decimals) AS recorded_ttc,
                ROUND(COALESCE(SUM(${signedAmountSql("ce")}) FILTER (WHERE NOT (${RECORDED})), 0) / NULLIF(c.exchange_rate_to_xaf, 0), cur.decimals) AS settled_net
           FROM cost_entry ce
          WHERE ce.costing_line_id = cl.costing_line_id
            AND ce.dossier_id = c.dossier_id
       ) post ON TRUE
       LEFT JOIN LATERAL (
         SELECT MAX(p.paid_on) AS paid_on
           FROM cash_request_line crl
           JOIN cash_request_payment p ON p.cash_request_id = crl.cash_request_id
          WHERE crl.costing_line_id = cl.costing_line_id
       ) paid ON TRUE
       LEFT JOIN dossier_reconciliation r ON r.dossier_id = c.dossier_id
       LEFT JOIN dossier_reconciliation_line rl
              ON rl.reconciliation_id = r.reconciliation_id AND rl.costing_line_id = cl.costing_line_id
       LEFT JOIN LATERAL (
         -- What was paid of the supplier's invoices entered for this line (16651).
         SELECT ROUND(SUM((l.qty * l.unit_price + COALESCE(l.vat_amount, 0)) * COALESCE(si.fx_rate, 1) * si.amount_paid / NULLIF(si.amount_ttc, 0))
                      / NULLIF(c.exchange_rate_to_xaf, 0), cur.decimals) AS paid
           FROM supplier_invoice_line l JOIN supplier_invoice si ON si.supplier_invoice_id = l.supplier_invoice_id
          WHERE l.costing_line_id = cl.costing_line_id AND si.amount_paid > 0 AND si.status <> 'REVERSED'
       ) bills ON TRUE
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS document_count, SUM(d.amount) AS proved, SUM(COALESCE(di.vat_amount, 0)) FILTER (WHERE di.recon_document_id IS NOT NULL) AS invoice_vat
           FROM dossier_reconciliation_document d
           LEFT JOIN dossier_reconciliation_document_invoice di ON di.recon_document_id = d.recon_document_id
          WHERE d.line_id = rl.line_id
       ) docs ON TRUE
      WHERE ($1::uuid[] IS NULL OR c.dossier_id = ANY($1)) AND c.status = 'APPROVED_LOCKED'
      ORDER BY c.dossier_id, cl.line_no, cl.costing_line_id`,
    [dossierIds, costingRepo.COMMITTING_STATUSES, costingRepo.PENDING_STATUSES, PAID_STATUSES],
  );
  return rows;
}

/**
 * What left our accounts for these files, in francs: every payment request of the
 * file. One that pays a supplier's invoice or a purchase order does not name the
 * file itself, its paper does. Not what went back to a client.
 */
async function paidOnFiles(client, { dossierIds = null } = {}) {
  const { rows } = await client.query(
    `SELECT f.dossier_id, SUM(cr.disbursed_amount * cr.exchange_rate_to_xaf) AS francs
       FROM cash_request cr
       LEFT JOIN supplier_invoice si ON cr.source_kind = 'SUPPLIER_INVOICE' AND si.supplier_invoice_id = cr.source_id
       LEFT JOIN purchase_order po ON cr.source_kind = 'PURCHASE_ORDER' AND po.po_id = cr.source_id
       CROSS JOIN LATERAL (SELECT COALESCE(cr.dossier_id, si.dossier_id, po.dossier_id) AS dossier_id) f
      WHERE f.dossier_id IS NOT NULL AND ($1::uuid[] IS NULL OR f.dossier_id = ANY($1))
        AND cr.disbursed_amount > 0 AND COALESCE(cr.source_kind, '') NOT IN ('CLIENT_REFUND', 'DEPOSIT_REFUND')
      GROUP BY f.dossier_id`,
    [dossierIds],
  );
  return new Map(rows.map((r) => [r.dossier_id, Number(r.francs) || 0]));
}

/** The costs of these files that are on no budget line, in francs: the tray, added up. */
async function unaccountedOnFiles(client, { dossierIds = null } = {}) {
  const { rows } = await client.query(
    `SELECT ce.dossier_id, SUM(${signedAmountSql("ce")}) AS francs
       FROM cost_entry ce
      WHERE ($1::uuid[] IS NULL OR ce.dossier_id = ANY($1)) AND ${ON_NO_LINE}
      GROUP BY ce.dossier_id`,
    [dossierIds],
  );
  return new Map(rows.map((r) => [r.dossier_id, Number(r.francs) || 0]));
}

/** The file's approved costing, for the header and for the "no costing yet"
 *  empty state. One live costing per dossier (uq_costing_one_live_per_dossier). */
async function approvedCosting(client, dossierId) {
  const { rows } = await client.query(
    `SELECT costing_id, doc_number, status, currency, exchange_rate_to_xaf
       FROM costing
      WHERE dossier_id = $1
      ORDER BY CASE WHEN status = 'APPROVED_LOCKED' THEN 0 ELSE 1 END, created_at DESC
      LIMIT 1`,
    [dossierId],
  );
  return rows[0] || null;
}

/* ═══════════════════════ The sparse line ═════════════════════════════════ */

/**
 * Write what a person entered against one budget line.
 *
 * UPSERT on `uq_recon_line_costing_line`, which is what makes the sparse model
 * work: the first edit creates the row, every later edit updates it, and the
 * caller never has to know which it was.
 *
 * `COALESCE(EXCLUDED.x, rl.x)` on every field so a PATCH carrying one key does
 * not blank the others — a payload that omits a field is not a payload that
 * clears it. Passing an explicit null is how you clear one (see the service,
 * which distinguishes "absent" from "null" before it gets here).
 */
async function upsertLine(client, { reconciliationId, costingLineId, fields, actorUserId }) {
  const { rows } = await client.query(
    `INSERT INTO dossier_reconciliation_line
       (reconciliation_id, costing_line_id, actual_ttc, actual_source, spent_on,
        variance_reason, reason_group_id, returned_amount, updated_by, updated_at)
     VALUES ($1, $2, COALESCE($3::numeric, 0), COALESCE($4, 'DERIVED'), $5, $6, $7, COALESCE($8::numeric, 0), $9, now())
     ON CONFLICT (reconciliation_id, costing_line_id) WHERE costing_line_id IS NOT NULL DO UPDATE SET
       actual_ttc      = COALESCE($3, dossier_reconciliation_line.actual_ttc),
       actual_source   = COALESCE($4, dossier_reconciliation_line.actual_source),
       spent_on        = COALESCE($5, dossier_reconciliation_line.spent_on),
       variance_reason = COALESCE($6, dossier_reconciliation_line.variance_reason),
       reason_group_id = COALESCE($7, dossier_reconciliation_line.reason_group_id),
       returned_amount = COALESCE($8, dossier_reconciliation_line.returned_amount),
       updated_by      = $9,
       updated_at      = now()
     RETURNING *`,
    [
      reconciliationId, costingLineId,
      fields.actual_ttc, fields.actual_source, fields.spent_on,
      fields.variance_reason, fields.reason_group_id, fields.returned_amount,
      actorUserId,
    ],
  );
  return rows[0];
}

/** Clear a field the caller explicitly nulled. Separate from `upsertLine`
 *  because COALESCE cannot express "set this to null" — the two operations look
 *  the same to SQL and mean opposite things to a user. */
async function clearLineFields(client, { reconciliationId, costingLineId, fields = [] }) {
  if (!fields.length) return null;
  const sets = fields.map((f) => `${f} = NULL`).join(", ");
  const { rows } = await client.query(
    `UPDATE dossier_reconciliation_line SET ${sets}, updated_at = now()
      WHERE reconciliation_id = $1 AND costing_line_id = $2 RETURNING *`,
    [reconciliationId, costingLineId],
  );
  return rows[0] || null;
}

async function lineFor(client, { reconciliationId, costingLineId }) {
  const { rows } = await client.query(
    `SELECT * FROM dossier_reconciliation_line
      WHERE reconciliation_id = $1 AND costing_line_id = $2`,
    [reconciliationId, costingLineId],
  );
  return rows[0] || null;
}

/** Does this budget line belong to this file's approved costing? The API takes
 *  a `costing_line_id` from the caller, so this is the authorisation check that
 *  stops one file's sheet writing onto another file's budget line. */
async function costingLineOnDossier(client, { dossierId, costingLineId }) {
  const { rows } = await client.query(
    `SELECT cl.costing_line_id
       FROM costing_line cl
       JOIN costing c ON c.costing_id = cl.costing_id
      WHERE cl.costing_line_id = $2 AND c.dossier_id = $1 AND c.status = 'APPROVED_LOCKED'`,
    [dossierId, costingLineId],
  );
  return !!rows[0];
}

/** Apply one reason to several budget lines at once (Q12). Upserts each, so a
 *  line with no row yet gets one. */
async function applyReasonToLines(client, { reconciliationId, costingLineIds, reason, groupId, actorUserId }) {
  const { rows } = await client.query(
    `INSERT INTO dossier_reconciliation_line
       (reconciliation_id, costing_line_id, variance_reason, reason_group_id, updated_by, updated_at)
     SELECT $1, id, $3, $4, $5, now() FROM unnest($2::uuid[]) AS id
     ON CONFLICT (reconciliation_id, costing_line_id) WHERE costing_line_id IS NOT NULL DO UPDATE SET
       variance_reason = $3, reason_group_id = $4, updated_by = $5, updated_at = now()
     RETURNING *`,
    [reconciliationId, costingLineIds, reason, groupId, actorUserId],
  );
  return rows;
}

/** What a settlement took off a line's cost as VAT, and what is now on the VAT account for it (16651). */
async function keepVat(client, { reconciliationId, costingLineId, recovered, booked }) {
  await client.query(
    `INSERT INTO dossier_reconciliation_line (reconciliation_id, costing_line_id, vat_recovered, vat_booked)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (reconciliation_id, costing_line_id) WHERE costing_line_id IS NOT NULL DO UPDATE SET vat_recovered = $3, vat_booked = $4`,
    [reconciliationId, costingLineId, recovered, booked],
  );
}

/**
 * The VAT already put on the VAT account when a request paid these lines straight
 * from an account, in francs: only a line that carried its own VAT did. `lines`:
 * budget line → francs.
 */
async function vatPaidOn(client, costingLineIds) {
  const { rows } = await client.query(
    `SELECT crl.costing_line_id,
            SUM(ROUND(${costingRepo.CLAIM_SQL} * ${costingRepo.PAID_RATIO_SQL} * crl.vat_percent / (100 + crl.vat_percent) * COALESCE(c.exchange_rate_to_xaf, 1))) AS francs
       FROM cash_request_line crl
       JOIN cash_request cr ON cr.cash_request_id = crl.cash_request_id
       JOIN costing_line cl ON cl.costing_line_id = crl.costing_line_id
       JOIN costing c ON c.costing_id = cl.costing_id
       ${costingRepo.currencyJoin("c")}
      WHERE crl.costing_line_id = ANY($1::uuid[]) AND crl.vat_percent > 0 AND NOT cr.is_cash_advance AND NOT crl.is_disbursement
        AND cr.status = ANY($2::text[])
      GROUP BY crl.costing_line_id`,
    [costingLineIds, costingRepo.COMMITTING_STATUSES],
  );
  return new Map(rows.map((r) => [r.costing_line_id, Number(r.francs) || 0]));
}

/** The account a payment made straight from an account debited for this charge of the file: the one its VAT is taken from. */
async function paidAccount(client, { dossierId, dictionaryItemId }) {
  const { rows } = await client.query(
    `SELECT jl.account_code FROM cash_request cr
       JOIN cash_request_payment p ON p.cash_request_id = cr.cash_request_id
       JOIN journal_line jl ON jl.entry_id = p.entry_id
      WHERE cr.dossier_id = $1 AND NOT cr.is_cash_advance AND jl.dossier_id = $1 AND jl.dictionary_item_id = $2 AND jl.debit > 0
      ORDER BY p.paid_on DESC LIMIT 1`,
    [dossierId, dictionaryItemId],
  );
  return rows[0] ? rows[0].account_code : null;
}

/** One day for several lines: what each was paid and why stays as it is. */
async function setDayOnLines(client, { reconciliationId, costingLineIds, spentOn, actorUserId }) {
  await client.query(
    `INSERT INTO dossier_reconciliation_line
       (reconciliation_id, costing_line_id, spent_on, updated_by, updated_at)
     SELECT $1, id, $3::date, $4, now() FROM unnest($2::uuid[]) AS id
     ON CONFLICT (reconciliation_id, costing_line_id) WHERE costing_line_id IS NOT NULL DO UPDATE SET
       spent_on = $3::date, updated_by = $4, updated_at = now()`,
    [reconciliationId, costingLineIds, spentOn, actorUserId],
  );
}

/* ═════════════════════════ Documents ═════════════════════════════════════ */

/**
 * Many per line, deliberately (Q8) — the first Maersk demurrage invoice covers
 * one day, the second covers two, and both belong. ON CONFLICT DO NOTHING so
 * attaching the same document twice is a no-op rather than a 23505.
 */
async function attachDocument(client, { lineId, docId, note, amount = null, invoice = null, actorUserId }) {
  const { supplier_id: supplierId = null, supplier_ref: supplierRef = null, invoice_date: date = null, vat_amount: vat = null } = invoice || {};
  const { rows } = await client.query(
    `WITH paper AS (
       INSERT INTO dossier_reconciliation_document (line_id, doc_id, note, amount, uploaded_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (line_id, doc_id) DO NOTHING
       RETURNING *
     ), bill AS (
       INSERT INTO dossier_reconciliation_document_invoice (recon_document_id, supplier_id, supplier_ref, invoice_date, vat_amount)
       SELECT recon_document_id, $6::uuid, $7::text, $8::date, $9::numeric FROM paper WHERE $6::uuid IS NOT NULL
     )
     SELECT * FROM paper`,
    [lineId, docId, note || null, amount, actorUserId, supplierId, supplierRef, date, vat],
  );
  return rows[0] || null;
}

/** Detach only. The vault row is left alone: a document is evidence, and
 *  removing it from one line is not a decision to destroy it. */
async function detachDocument(client, { lineId, docId }) {
  const { rowCount } = await client.query(
    "DELETE FROM dossier_reconciliation_document WHERE line_id = $1 AND doc_id = $2",
    [lineId, docId],
  );
  return rowCount > 0;
}

async function documentsFor(client, reconciliationId) {
  const { rows } = await client.query(
    `SELECT d.recon_document_id, d.line_id, d.doc_id, d.note, d.amount, d.uploaded_by, d.uploaded_at,
            di.supplier_id, s.name AS supplier_name, di.supplier_ref, di.invoice_date::text AS invoice_date, di.vat_amount,
            rl.costing_line_id,
            v.doc_type, v.title, v.original_name, v.storage_path, v.status AS doc_status, v.content_hash,
            kind.name_en AS doc_type_name_en, kind.name_fr AS doc_type_name_fr,
            COALESCE(NULLIF(bill.supplier_ref, ''), bill.doc_number) AS bill_number, biller.name AS bill_supplier,
            u.full_name AS uploaded_by_name
       FROM dossier_reconciliation_document d
       JOIN dossier_reconciliation_line rl ON rl.line_id = d.line_id
       JOIN document_vault v ON v.doc_id = d.doc_id
       LEFT JOIN dossier_reconciliation_document_invoice di ON di.recon_document_id = d.recon_document_id
       LEFT JOIN supplier_master s ON s.supplier_id = di.supplier_id
       LEFT JOIN dictionary_ref kind ON kind.ref_id = v.doc_type_ref_id
       -- Our own copy of a supplier's invoice is filed under the record, and has no name of its own.
       LEFT JOIN supplier_invoice bill ON bill.supplier_invoice_id =
         substring(v.entity_ref FROM '^supplier_invoice:([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})')::uuid
       LEFT JOIN supplier_master biller ON biller.supplier_id = bill.supplier_id
       LEFT JOIN person_seen u ON u.user_id = d.uploaded_by
      WHERE rl.reconciliation_id = $1
      ORDER BY d.uploaded_at`,
    [reconciliationId],
  );
  return rows;
}

/* ═════════════════════ Settlement history ════════════════════════════════ */

async function insertSettlement(client, s) {
  const { rows } = await client.query(
    `INSERT INTO dossier_reconciliation_settlement
       (reconciliation_id, revision, budget_ttc, disbursed_ttc, actual_ttc, returned_ttc, settled_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (reconciliation_id, revision) DO NOTHING
     RETURNING *`,
    [s.reconciliation_id, s.revision, s.budget_ttc, s.disbursed_ttc, s.actual_ttc, s.returned_ttc, s.settled_by],
  );
  return rows[0] || null;
}

async function settlements(client, reconciliationId) {
  const { rows } = await client.query(
    `SELECT * FROM dossier_reconciliation_settlement
      WHERE reconciliation_id = $1 ORDER BY revision DESC`,
    [reconciliationId],
  );
  return rows;
}

/** Write the agreed actual back onto the ops file — the stamp that says this
 *  file has been accounted for. Same columns the legacy's `ocr_*` write-back
 *  used and the previous implementation wrote. */
async function stampDossier(client, { dossierId, reconciliationId, amount, status }) {
  await client.query(
    `UPDATE dossier
        SET ocr_reconciliation_id = $2, ocr_amount = $3, ocr_status = $4
      WHERE dossier_id = $1`,
    [dossierId, reconciliationId, amount, status],
  );
}

/* ═══════════════════ What a person still owes (Q10) ══════════════════════ */

/**
 * Receipts owed, by the person who took the cash.
 *
 * The receiver is `cash_request_payment.received_by` — the régie holder who
 * physically took the tranche (12771 §3), which is who the obligation belongs
 * to. A line owes a receipt when a live claim against it was ticked
 * `justification_required`, cash actually moved, and no document has been
 * attached to its reconciliation line yet.
 *
 * `userId` null means everyone, for Finance's view.
 */
async function receiptsOwed(client, { userId = null } = {}) {
  const { rows } = await client.query(
    `SELECT DISTINCT
            d.dossier_id, d.ref AS dossier_ref,
            cl.costing_line_id, cl.label AS line_label,
            p.received_by AS owed_by,
            u.full_name    AS owed_by_name,
            r.reconciliation_id,
            crl.budget_amount + ROUND(crl.budget_amount * COALESCE(crl.vat_percent, 0) / 100, cur.decimals) AS claimed_ttc,
            cr.exchange_rate_to_xaf
       FROM cash_request_line crl
       JOIN cash_request cr        ON cr.cash_request_id = crl.cash_request_id
       ${costingRepo.currencyJoin("cr")}
       JOIN cash_request_payment p ON p.cash_request_id = cr.cash_request_id
       JOIN costing_line cl        ON cl.costing_line_id = crl.costing_line_id
       JOIN costing c              ON c.costing_id = cl.costing_id
       -- dossier_visible, not dossier: this ENUMERATES across files, and a DRAFT
       -- is half-finished wizard state rather than a file somebody owes a
       -- receipt on (0671). Backtick-free on purpose: this is inside a JS
       -- template literal.
       JOIN dossier_visible d      ON d.dossier_id = c.dossier_id
       LEFT JOIN person_seen u        ON u.user_id = p.received_by
       LEFT JOIN dossier_reconciliation r ON r.dossier_id = c.dossier_id
       LEFT JOIN dossier_reconciliation_line rl
              ON rl.reconciliation_id = r.reconciliation_id
             AND rl.costing_line_id = cl.costing_line_id
      WHERE crl.justification_required = true
        AND cr.status <> 'REJECTED'
        AND p.received_by IS NOT NULL
        AND ($1::uuid IS NULL OR p.received_by = $1::uuid)
        AND NOT EXISTS (
          SELECT 1 FROM dossier_reconciliation_document dd WHERE dd.line_id = rl.line_id
        )
      ORDER BY d.ref, cl.label`,
    [userId],
  );
  return rows;
}

/* ═════════════════════ Statement & timeline reads (PR 3) ══════════════════ */

/**
 * The header of the STATEMENT: which file this was, for which client, under
 * which entity's letterhead. The reconciliation sheet itself never joins the
 * dossier its header belongs to — it renders lines off the costing — so this
 * is the one place the paper gets a dossier ref, a client name and a service
 * label to print under the title.
 */
async function dossierHeader(client, dossierId) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.title, d.entity_id, d.client_id,
            cm.name AS client_name, cm.niu AS client_niu, cm.rccm AS client_rccm,
            st.name_en AS service_en, st.name_fr AS service_fr
       FROM dossier d
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
       LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
      WHERE d.dossier_id = $1`,
    [dossierId],
  );
  return rows[0] || null;
}

/** Map of user_id → full_name for the people the statement names. */
async function userNames(client, ids = []) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const { rows } = await client.query(
    `SELECT user_id, full_name FROM person_seen WHERE user_id = ANY($1::uuid[])`,
    [wanted],
  );
  return new Map(rows.map((r) => [r.user_id, r.full_name]));
}

/**
 * Point the settlement row at its statement PDF — write-once, and narrow on
 * purpose. The render happens AFTER the settle commit (posting money is the
 * transaction; making paper out of it is a consequence), so this is a plain
 * UPDATE outside the transaction, and it refuses to replace a recorded
 * statement: the settled render is the history, a later re-download is a
 * view of it, and blurring the two would blur what was sent.
 */
async function bindSettlementStatement(client, { reconciliationId, revision, docId }) {
  const { rows } = await client.query(
    `UPDATE dossier_reconciliation_settlement
        SET statement_doc_id = $3
      WHERE reconciliation_id = $1 AND revision = $2 AND statement_doc_id IS NULL
      RETURNING settlement_id`,
    [reconciliationId, revision, docId],
  );
  return rows[0] || null;
}

/**
 * Spend over the life of the file — the third chart of the Full view.
 *
 * Bucketed by the day the money was SPENT FOR (`cost_entry.spent_on`, PR 2),
 * falling back to the entry day for rows that predate the column, in the TTC of
 * the grid (`CARRIED_TO_TTC`) so the benchmark, the budget, compares like with
 * like. Each cost is signed (what was taken back subtracts) before the days are
 * added up.
 */
async function spendTimeline(client, { dossierId }) {
  const { rows } = await client.query(
    `SELECT day, SUM(ttc) AS actual_ttc FROM (
        SELECT COALESCE(ce.spent_on, ce.created_at::date) AS day,
               ROUND(${signedAmountSql("ce")} * ${CARRIED_TO_TTC} / NULLIF(ct.exchange_rate_to_xaf, 0), cur.decimals) AS ttc
          FROM cost_entry ce
          JOIN costing_line cl ON cl.costing_line_id = ce.costing_line_id
          LEFT JOIN tax_code tc ON tc.tax_code_id = cl.tax_code_id
          JOIN costing ct ON ct.costing_id = cl.costing_id
          ${costingRepo.currencyJoin("ct")}
         WHERE ct.dossier_id = $1 AND ct.status = 'APPROVED_LOCKED'
     ) s
     GROUP BY day ORDER BY day`,
    [dossierId],
  );
  return rows;
}

/* ═══════════════════════ Variance over time ═════════════════════════════ */

/**
 * The accepted quotations of these files, one row each, with their HT price.
 *
 * CONVERTED is an accepted quotation that has since become an invoice. A
 * superseded version was replaced before anyone agreed to it. Débours stay out:
 * money advanced for the client and billed back 1:1 is not part of the price.
 */
async function acceptedQuotations(client, dossierIds) {
  const { rows } = await client.query(
    `SELECT q.dossier_id, q.quotation_id, q.doc_number, q.currency, q.fx_rate,
            COALESCE(q.answered_at, q.created_at) AS agreed_on,
            COALESCE(SUM(${lineAmountSql("ql")}) FILTER (WHERE NOT ql.is_disbursement), 0) AS quoted_ht
       FROM quotation q
       LEFT JOIN quotation_line ql ON ql.quotation_id = q.quotation_id
      WHERE q.dossier_id = ANY($1::uuid[])
        AND q.status IN ('ACCEPTED', 'CONVERTED')
        AND q.superseded_at IS NULL
      GROUP BY q.quotation_id
      ORDER BY q.created_at, q.quotation_id`,
    [dossierIds],
  );
  return rows;
}

/**
 * Every file whose reconciliation is SETTLED since `since`, with its budget and
 * its actual in HT, service lines only, in the costing's currency.
 *
 * The budget is read from `costing_line` and the actual follows `lineView`, so
 * this and the file's own sheet cannot disagree: what a person recorded (TTC,
 * with that line's VAT taken back off), else what the ledger holds for the line.
 * `budget_ht` is NULL, not 0, when the file has no approved costing any more.
 */
async function settledFiles(client, { since, timeZone }) {
  const line = costingRepo.LINE_AMOUNTS;
  const { rows } = await client.query(
    `SELECT r.dossier_id, r.settled_at,
            to_char(r.settled_at AT TIME ZONE $2, 'YYYY-MM') AS month,
            d.ref, d.title, d.client_id, cm.name AS client_name,
            d.service_type_id, st.name_en AS service_en, st.name_fr AS service_fr,
            ct.exchange_rate_to_xaf,
            CASE WHEN ct.costing_id IS NOT NULL THEN COALESCE(agg.budget_ht, 0) END AS budget_ht,
            CASE WHEN ct.costing_id IS NOT NULL THEN COALESCE(agg.actual_ht, 0) END AS actual_ht
       FROM dossier_reconciliation r
       JOIN dossier_visible d ON d.dossier_id = r.dossier_id
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
       LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
       LEFT JOIN costing ct ON ct.dossier_id = r.dossier_id AND ct.status = 'APPROVED_LOCKED'
       LEFT ${costingRepo.currencyJoin("ct")}
       LEFT JOIN LATERAL (
         SELECT SUM(${line.net}) AS budget_ht,
                SUM(CASE
                      WHEN rl.line_id IS NOT NULL THEN
                        ROUND(rl.actual_ttc * CASE WHEN ${line.net} > 0 THEN ${line.net} / ${line.ttc} ELSE 1 END, cur.decimals)
                      ELSE GREATEST(COALESCE(post.posted / NULLIF(ct.exchange_rate_to_xaf, 0), 0), 0)
                    END) AS actual_ht
           FROM costing_line cl
           LEFT JOIN tax_code tc ON tc.tax_code_id = cl.tax_code_id
           LEFT JOIN dossier_reconciliation_line rl
                  ON rl.reconciliation_id = r.reconciliation_id AND rl.costing_line_id = cl.costing_line_id
           LEFT JOIN LATERAL (
             SELECT ${CARRIED_SQL} AS posted
               FROM cost_entry ce
              WHERE ce.costing_line_id = cl.costing_line_id AND ce.dossier_id = r.dossier_id
           ) post ON TRUE
          WHERE cl.costing_id = ct.costing_id
            AND NOT COALESCE(cl.is_disbursement, false)
       ) agg ON TRUE
      WHERE r.status = 'SETTLED'
        AND r.settled_at >= ($1::date)::timestamp AT TIME ZONE $2
      ORDER BY r.settled_at DESC, r.dossier_id`,
    [since, timeZone],
  );
  return rows;
}

module.exports = {
  acceptedQuotations, settledFiles,
  get, forDossier, open, setStatus,
  gridFor, gridOf, paidOnFiles, unaccountedOnFiles, approvedCosting,
  upsertLine, clearLineFields, lineFor, costingLineOnDossier, applyReasonToLines, setDayOnLines, keepVat, vatPaidOn, paidAccount, moneyMoved,
  attachDocument, detachDocument, documentsFor,
  insertSettlement, settlements, stampDossier, bindSettlementStatement,
  receiptsOwed,
  dossierHeader, userNames, spendTimeline,
  cashRequestsForDossier, disbursedCashRequests, closeCashRequest,
  dossierEntityId,
  unaccountedFor, unaccountedEntry, mapUnaccountedEntry,
};
