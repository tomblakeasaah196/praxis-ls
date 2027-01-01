/**
 * The 360° command-centre aggregation (spec §7, §8.2). One call returns a party's
 * master record, GL-derived KPIs, aging, its child collections (contacts,
 * addresses, banks, documents, registrations, beneficial owners), live compliance
 * and the GL-integrity parity. Built to render for a BRAND-NEW party with zero
 * data — every figure defaults to 0 and every collection to [] (acceptance gate 4).
 *
 * Compliance and GL parity are recomputed here, which is the spec's "on-demand,
 * called from 360" model (§4.2). GL is the source of truth for the money figures
 * (Hard Rule 4). Bank numbers are masked unless the caller has finance visibility
 * (gate 14).
 */
"use strict";
const clientRepo = require("./client_master/client_master.repo");
const compliance = require("./compliance/compliance.service");
const dedup = require("./_shared/dedup.service");
const changeRequest = require("./_shared/change-request.service");
const supplierScorecard = require("./supplier_scorecard.service");
const { maskBank } = require("./_shared/confidential");
const { keptSql } = require("../../shared/finance/deposits.sql");
const { AppError } = require("../../utils/errors");
const { owedSql, netBilledSql, invoiceDateSql, supplierOwedSql, billFrancsSql } = require("../../shared/finance/invoice-owed.sql");
const { receiptStatusSql } = require("../../shared/finance/receipts.sql");
const { companyToday } = require("../../services/documents/numbering.service");

const INVOICE_LOCKED = ["ISSUED_LOCKED", "APPROVED_LOCKED", "POSTED_LOCKED"];
const SUPPLIER_POSTED = ["POSTED_LOCKED", "PAID"];
const MS_DAY = 24 * 60 * 60 * 1000;
const AGING_BUCKET_KEYS = ["current", "d1_30", "d31_60", "d61_90", "d90_plus"];

async function one(c, sql, params) {
  const { rows } = await c.query(sql, params);
  return rows[0] || {};
}

/** Whole days from `dueOn` to `asOf` — positive once a due date is in the past,
 *  null with no due date. A small local copy of smart_receivables' daysOverdue;
 *  duplicated rather than imported so master does not reach across into finance. */
function daysPastDue(dueOn, asOf) {
  if (!dueOn) return null;
  const a = new Date(dueOn).getTime();
  const b = new Date(asOf).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.floor((b - a) / MS_DAY);
}

/** Same bucket edges as the client aging SQL below, expressed on a day-count so
 *  the invoice-level drill-down (`agingDetail`) and the supplier bucket sums
 *  classify identically to it. */
function bucketOf(daysOver) {
  if (daysOver === null || daysOver <= 0) return "current";
  if (daysOver <= 30) return "d1_30";
  if (daysOver <= 60) return "d31_60";
  if (daysOver <= 90) return "d61_90";
  return "d90_plus";
}

/** Open (outstanding > 0) FINAL invoices for a client — the same population the
 *  aging SQL in `clientKpis` sums, but row-level for the drill-down modal. */
async function clientOpenInvoices(c, partyId) {
  const { rows } = await c.query(
    `SELECT f.invoice_id AS id, f.doc_number, f.payment_due_on AS due_on, ${owedSql("f")} AS amount
       FROM invoice f
      WHERE f.client_id = $1 AND f.type = 'FINAL' AND f.status = ANY($2) AND ${owedSql("f")} > 0`,
    [partyId, INVOICE_LOCKED],
  );
  return rows;
}

/** Open (POSTED_LOCKED, not yet PAID) bills for a supplier, each for what it
 *  still owes them: less the tax withheld and what was already paid. */
async function supplierOpenInvoices(c, partyId) {
  const { rows } = await c.query(
    // P-03: a bill is summed in the base currency (amount × its own posted
    // fx_rate, 1 for a base-currency bill) and shown in its own.
    `SELECT si.supplier_invoice_id AS id, si.doc_number, si.due_on, ${billFrancsSql(supplierOwedSql("si"))} AS amount,
            si.currency, ${supplierOwedSql("si")} AS amount_doc
       FROM supplier_invoice si WHERE si.supplier_id = $1 AND si.status = 'POSTED_LOCKED'`,
    [partyId],
  );
  return rows;
}

/** Bucket + day-count every open row as of one date. */
function annotateAging(rows, asOf) {
  return rows.map((r) => {
    const daysOver = daysPastDue(r.due_on, asOf);
    return {
      id: r.id,
      doc_number: r.doc_number || null,
      due_on: r.due_on || null,
      amount: Number(r.amount) || 0,
      ...(r.currency ? { currency: String(r.currency).trim(), amount_doc: Number(r.amount_doc) || 0 } : {}),
      bucket: bucketOf(daysOver),
      days_overdue: daysOver !== null && daysOver > 0 ? daysOver : 0,
      days_until_due: daysOver !== null && daysOver < 0 ? -daysOver : null,
    };
  });
}

/** Aging bucket sums for the party 360 Aging card — client receivables or
 *  supplier payables, same shape either side. */
async function agingSums(c, kind, partyId, asOf) {
  const rows = kind === "client" ? await clientOpenInvoices(c, partyId) : await supplierOpenInvoices(c, partyId);
  const items = annotateAging(rows, asOf);
  const sums = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };
  for (const i of items) sums[i.bucket] = Math.round((sums[i.bucket] + i.amount) * 100) / 100;
  return sums;
}

/**
 * Invoice-level aging drill-down (party 360 Aging cards, both masters) —
 * GET /clients/:id/aging and /suppliers/:id/aging, `bucket` required. Reads the
 * SAME open-invoice population `agingSums` totals, so a card's figure and its
 * modal's line items always foot to the same number.
 */
async function agingDetail(c, { kind, partyId, bucket, asOf }) {
  if (!AGING_BUCKET_KEYS.includes(bucket)) {
    throw new AppError("VALIDATION_ERROR", `bucket must be one of ${AGING_BUCKET_KEYS.join(", ")}`, 422, { bucket: ["invalid"] });
  }
  const at = asOf || (await companyToday(c));
  const rows = kind === "client" ? await clientOpenInvoices(c, partyId) : await supplierOpenInvoices(c, partyId);
  const invoices = annotateAging(rows, at)
    .filter((i) => i.bucket === bucket)
    .sort((a, b) => b.days_overdue - a.days_overdue || String(a.due_on || "").localeCompare(String(b.due_on || "")));
  const totalMinor = invoices.reduce((s, i) => s + Math.round(i.amount * 100), 0);
  return { as_of: at, bucket, count: invoices.length, total: Math.round(totalMinor) / 100, invoices };
}

/** Load the six child collections shared by both masters. */
async function collections(c, kind, partyId, canSeeFinancials) {
  const pk = `${kind}_id`;
  const [contacts, addresses, banks, documents, registrations, owners] = [
    await c.query(`SELECT * FROM ${kind}_contact WHERE ${pk} = $1 ORDER BY is_primary DESC, created_at`, [partyId]),
    await c.query(`SELECT * FROM ${kind}_address WHERE ${pk} = $1 ORDER BY is_primary DESC, created_at`, [partyId]),
    await c.query(`SELECT * FROM ${kind}_bank_account WHERE ${pk} = $1 ORDER BY is_primary DESC, created_at`, [partyId]),
    await c.query(
      `SELECT d.*, t.name AS document_type_name, t.default_severity
         FROM ${kind}_document d LEFT JOIN party_document_type t ON t.document_type_id = d.document_type_id
        WHERE d.${pk} = $1 ORDER BY d.expires_on NULLS LAST`,
      [partyId],
    ),
    await c.query(`SELECT * FROM party_registration WHERE ${pk} = $1 ORDER BY created_at`, [partyId]),
    await c.query(`SELECT * FROM ${kind}_beneficial_owner WHERE ${pk} = $1 ORDER BY ownership_percent DESC NULLS LAST`, [partyId]),
  ];
  return {
    contacts: contacts.rows,
    addresses: addresses.rows,
    banks: banks.rows.map((b) => maskBank(b, canSeeFinancials)),
    documents: documents.rows,
    registrations: registrations.rows,
    beneficial_owners: owners.rows,
  };
}

/** Likely duplicates of THIS party (score ≥ 80) for the 360's amber banner. The
 *  record itself is excluded so it never flags as its own duplicate. */
async function duplicatesFor(c, kind, party, registrations) {
  const input = {
    name: party.name, legal_name: party.legal_name, email: party.email,
    registrations: (registrations || []).map((r) => ({ kind: r.kind, number: r.number })),
  };
  const { candidates } = await dedup.findDuplicates(c, { kind, input, excludeId: party[`${kind}_id`], min: 80 });
  return candidates;
}

/** The trading names this party was known by (from merges / former names). */
async function aliasesFor(c, kind, partyId) {
  const { rows } = await c.query(
    "SELECT alias, kind, created_at FROM party_alias WHERE party_kind = $1 AND party_id = $2 ORDER BY created_at DESC",
    [kind, partyId],
  );
  return rows;
}

async function clientKpis(c, partyId, party) {
  const { outstanding, overdue } = await clientRepo.outstandingFor(c, partyId);
  const aging = await one(
    c,
    `WITH rem AS (
       SELECT f.payment_due_on, ${owedSql("f")} AS due
         FROM invoice f WHERE f.client_id = $1 AND f.type = 'FINAL' AND f.status = ANY($2)
     )
     SELECT
       COALESCE(SUM(due) FILTER (WHERE payment_due_on IS NULL OR payment_due_on >= (SELECT company_today())), 0) AS current,
       COALESCE(SUM(due) FILTER (WHERE payment_due_on <  (SELECT company_today()) AND payment_due_on >= (SELECT company_today()) - 30), 0) AS d1_30,
       COALESCE(SUM(due) FILTER (WHERE payment_due_on <  (SELECT company_today()) - 30 AND payment_due_on >= (SELECT company_today()) - 60), 0) AS d31_60,
       COALESCE(SUM(due) FILTER (WHERE payment_due_on <  (SELECT company_today()) - 60 AND payment_due_on >= (SELECT company_today()) - 90), 0) AS d61_90,
       COALESCE(SUM(due) FILTER (WHERE payment_due_on <  (SELECT company_today()) - 90), 0) AS d90_plus,
       MIN(payment_due_on) FILTER (WHERE due > 0 AND payment_due_on < (SELECT company_today())) AS oldest_due
     FROM rem`,
    [partyId, INVOICE_LOCKED],
  );
  // What was billed this year less what was credited this year, each paper in the
  // year of its own date: a credit note never lowered it (30/12/2026).
  const ytd = await one(
    c,
    `SELECT ${netBilledSql("i", "total_ttc")} AS v FROM invoice i
      WHERE i.client_id = $1 AND date_part('year', ${invoiceDateSql("i")}) = date_part('year', (SELECT company_today()))`,
    [partyId],
  );
  const wip = await one(c, "SELECT COUNT(*) AS n FROM dossier_visible WHERE client_id = $1 AND status NOT IN ('COMPLETED', 'CANCELLED')", [partyId]);
  const limit = party.credit_limit === null || party.credit_limit === undefined ? null : Number(party.credit_limit);
  return {
    outstanding, overdue,
    oldest_due_date: aging.oldest_due || null,
    credit_limit: limit,
    credit_available: limit === null ? null : Math.round((limit - outstanding) * 100) / 100,
    ytd_revenue: Number(ytd.v) || 0,
    dossiers_in_progress: Number(wip.n) || 0,
    aging: {
      current: Number(aging.current) || 0, d1_30: Number(aging.d1_30) || 0, d31_60: Number(aging.d31_60) || 0,
      d61_90: Number(aging.d61_90) || 0, d90_plus: Number(aging.d90_plus) || 0,
    },
  };
}

async function supplierKpis(c, partyId) {
  const payable = await one(
    c,
    `SELECT
       COALESCE(SUM(${billFrancsSql(supplierOwedSql("si"))}) FILTER (WHERE status = 'POSTED_LOCKED'), 0) AS payables,
       COALESCE(SUM(${billFrancsSql(supplierOwedSql("si"))}) FILTER (WHERE status = 'POSTED_LOCKED' AND due_on < (SELECT company_today())), 0) AS overdue,
       MIN(due_on) FILTER (WHERE status = 'POSTED_LOCKED' AND due_on < (SELECT company_today())) AS oldest_due
     FROM supplier_invoice si WHERE supplier_id = $1`,
    [partyId],
  );
  const ytd = await one(
    c,
    `SELECT COALESCE(SUM(${billFrancsSql("si.amount_ttc")}), 0) AS v FROM supplier_invoice si
      WHERE supplier_id = $1 AND status = ANY($2)
        AND date_part('year', company_today(created_at)) = date_part('year', (SELECT company_today()))`,
    [partyId, SUPPLIER_POSTED],
  );
  const pos = await one(c, "SELECT COUNT(*) AS n FROM purchase_order WHERE supplier_id = $1 AND status NOT IN ('CLOSED', 'CANCELLED')", [partyId]);
  const aging = await agingSums(c, "supplier", partyId, await companyToday(c));
  return {
    payables: Number(payable.payables) || 0,
    overdue_payables: Number(payable.overdue) || 0,
    oldest_due_date: payable.oldest_due || null,
    ytd_spend: Number(ytd.v) || 0,
    open_purchase_orders: Number(pos.n) || 0,
    aging,
  };
}

/** GET /clients/:id/360 */
async function clientDossier(c, { partyId, canSeeFinancials = false, viewer = null }) {
  const party = await one(
    c,
    `SELECT cm.*, ct.name AS category_name,
            -- P-10: the converted copy is the newer of a linked pair; only it
            -- copies sections from its origin.
            (s.supplier_id IS NOT NULL AND s.created_at <= cm.created_at) AS is_converted_copy
       FROM client_master cm
       LEFT JOIN client_type ct ON ct.client_type_id = cm.client_type_id
       LEFT JOIN supplier_master s ON s.supplier_id = cm.linked_supplier_id
      WHERE cm.client_id = $1`,
    [partyId],
  );
  if (!party.client_id) throw new AppError("NOT_FOUND", "Client not found", 404);

  const [kpis, coll, comp, parity] = [
    await clientKpis(c, partyId, party),
    await collections(c, "client", partyId, canSeeFinancials),
    await compliance.sync(c, { kind: "client", partyId }),
    await compliance.glParity(c, { kind: "client", partyId }),
  ];
  // Operations files for the dossier's Operations tab: each dossier with its
  // status, billed value and milestone progress. The value is what the file's own
  // page says it billed, credit notes taken off; the milestone sub-queries are the
  // operations list's, so both screens agree on a dossier's current stage.
  const dossiers = (await c.query(
    "SELECT d.dossier_id, d.ref, d.title, d.status, d.created_at, " +
      "st.name_en AS service_name, st.name_fr AS service_name_fr, " +
      `(SELECT ${netBilledSql("i", "total_ttc")} FROM invoice i WHERE i.dossier_id = d.dossier_id) AS value, ` +
      "(SELECT COUNT(*)::int FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id) AS milestone_total, " +
      "(SELECT COUNT(*)::int FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id AND mi.status = 'DONE') AS milestone_done, " +
      "(SELECT mi.label FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id AND mi.status IN ('IN_PROGRESS','PENDING') ORDER BY (mi.status = 'IN_PROGRESS') DESC, mi.stage_seq ASC LIMIT 1) AS current_milestone, " +
      // English name beside the French one (OUT-3): the screen picks the reader's language.
      "(SELECT mi.label_en FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id AND mi.status IN ('IN_PROGRESS','PENDING') ORDER BY (mi.status = 'IN_PROGRESS') DESC, mi.stage_seq ASC LIMIT 1) AS current_milestone_en " +
      "FROM dossier_visible d LEFT JOIN service_type st ON st.service_type_id = d.service_type_id " +
      "WHERE d.client_id = $1 ORDER BY d.created_at DESC LIMIT 25",
    [partyId],
  )).rows;
  const invoices = (await c.query(
    `SELECT i.invoice_id, i.doc_number, i.type, i.total_ttc, i.status, i.payment_due_on, i.created_at, ${invoiceDateSql("i")} AS invoice_date
       FROM invoice i WHERE i.client_id = $1 ORDER BY i.created_at DESC LIMIT 25`,
    [partyId],
  )).rows;
  const receipts = (await c.query(`SELECT r.receipt_id, r.amount, r.method, r.received_on, ${receiptStatusSql("r")} AS status FROM payment_receipt r WHERE r.client_id = $1 ORDER BY r.received_on DESC LIMIT 25`, [partyId])).rows;
  const advances = (await c.query(`SELECT a.advance_id, ${keptSql("a")} AS amount, a.applied_amount, a.received_on FROM advance a WHERE a.client_id = $1 AND ${keptSql("a")} > 0 ORDER BY a.received_on DESC LIMIT 25`, [partyId])).rows;

  // 360 richness (§3): the record's aliases, its likely duplicates, and any
  // pending sensitive-field / merge change requests awaiting a second approver.
  const [aliases, duplicate_candidates, pending_changes] = [
    await aliasesFor(c, "client", partyId),
    await duplicatesFor(c, "client", party, coll.registrations),
    await changeRequest.pendingFor(c, { kind: "client", partyId, viewer }),
  ];

  return { party, kpis, compliance: comp, gl_parity: parity, ...coll, dossiers, invoices, receipts, advances, aliases, duplicate_candidates, pending_changes };
}

/** GET /suppliers/:id/360 */
async function supplierDossier(c, { partyId, canSeeFinancials = false, viewer = null }) {
  const party = await one(
    c,
    `SELECT sm.*, st.name AS category_name,
            (cm.client_id IS NOT NULL AND cm.created_at <= sm.created_at) AS is_converted_copy
       FROM supplier_master sm
       LEFT JOIN supplier_type st ON st.supplier_type_id = sm.supplier_type_id
       LEFT JOIN client_master cm ON cm.client_id = sm.linked_client_id
      WHERE sm.supplier_id = $1`,
    [partyId],
  );
  if (!party.supplier_id) throw new AppError("NOT_FOUND", "Supplier not found", 404);

  const [kpis, coll, comp, parity] = [
    await supplierKpis(c, partyId),
    await collections(c, "supplier", partyId, canSeeFinancials),
    await compliance.sync(c, { kind: "supplier", partyId }),
    await compliance.glParity(c, { kind: "supplier", partyId }),
  ];
  const purchase_orders = (await c.query("SELECT po_id, doc_number, total_ttc, currency, status, created_at FROM purchase_order WHERE supplier_id = $1 ORDER BY created_at DESC LIMIT 25", [partyId])).rows;
  const supplier_invoices = (await c.query("SELECT supplier_invoice_id, doc_number, amount_ttc, wht_total, currency, fx_rate, status, due_on, created_at FROM supplier_invoice WHERE supplier_id = $1 ORDER BY created_at DESC LIMIT 25", [partyId])).rows;

  // 360 richness (§3): AVL scorecard (computed on load), aliases, likely
  // duplicates, and any pending change requests.
  const [scorecard, aliases, duplicate_candidates, pending_changes] = [
    await supplierScorecard.evaluate(c, { supplierId: partyId }),
    await aliasesFor(c, "supplier", partyId),
    await duplicatesFor(c, "supplier", party, coll.registrations),
    await changeRequest.pendingFor(c, { kind: "supplier", partyId, viewer }),
  ];

  return { party, kpis, compliance: comp, gl_parity: parity, ...coll, purchase_orders, supplier_invoices, scorecard, aliases, duplicate_candidates, pending_changes };
}

module.exports = { clientDossier, supplierDossier, agingDetail };
