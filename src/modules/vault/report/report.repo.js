/**
 * Reporting repository (MOD-63). Read-only rollups that aren't already owned by a
 * finance/costing module, plus saved-report and dashboard-tile persistence. All
 * SQL for this module lives here.
 */
"use strict";
const { insertOne, getById, page } = require("../../../shared/db/query-helpers");
// Actual cost is NET of what was taken back: see shared/finance/cost-entry-sql.
const { netAmountSql } = require("../../../shared/finance/cost-entry-sql");
const { netBilledSql, netBilledBeforeVatSql, billFrancsSql } = require("../../../shared/finance/invoice-owed.sql");
const fx = require("../../../shared/finance/foreign-currency");

// ── Cross-module read rollups ──
/** Cash position: balance per class-5 treasury account (debit-positive), in francs: a euro account's too. */
async function cashPosition(client, { entityId = null } = {}) {
  const params = [];
  const wh = ["je.status = 'validated'", "jl.account_code LIKE '5%'"];
  if (entityId) { params.push(entityId); wh.push("je.entity_id = $" + params.length); }
  const { rows } = await client.query(
    "SELECT jl.account_code, SUM(jl.debit_base - jl.credit_base) AS balance " +
      "FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id " +
      "WHERE " + wh.join(" AND ") + " GROUP BY jl.account_code ORDER BY jl.account_code",
    params,
  );
  const total = rows.reduce((s, r) => s + Number(r.balance), 0);
  return { accounts: rows.map((r) => ({ account_code: r.account_code, balance: Number(r.balance) })), total_cash: Math.round(total * 100) / 100 };
}

/**
 * Procurement spend: PO + posted supplier-invoice totals, optionally by period,
 * in francs. A bill has the rate it was booked at. An order has none, so the rate
 * of its day says; one whose currency has no rate is counted apart (`no_rate`).
 */
async function procurementSpend(client, { from = null, to = null } = {}) {
  const p1 = []; const w1 = ["status NOT IN ('DRAFT','CANCELLED')"];
  if (from) { p1.push(from); w1.push("created_at >= $" + p1.length); }
  if (to) { p1.push(to); w1.push("created_at <= $" + p1.length); }
  const orders = (await client.query(
    "SELECT currency, CASE WHEN currency = 'XAF' THEN NULL ELSE created_at::date::text END AS day, COUNT(*)::int AS n, COALESCE(SUM(total_ttc),0) AS total " +
      "FROM purchase_order WHERE " + w1.join(" AND ") + " GROUP BY 1, 2", p1)).rows;
  const po = { n: 0, total: 0, noRate: 0 };
  for (const o of orders) {
    const worth = await fx.francsOrNull(client, Number(o.total), o.currency, o.day || undefined);
    po.n += o.n;
    if (worth === null) po.noRate += o.n;
    else po.total += worth;
  }
  const p2 = []; const w2 = ["status = 'POSTED_LOCKED'"];
  if (from) { p2.push(from); w2.push("created_at >= $" + p2.length); }
  if (to) { p2.push(to); w2.push("created_at <= $" + p2.length); }
  const si = (await client.query("SELECT COUNT(*)::int AS n, " +
    `COALESCE(SUM(${billFrancsSql("si.amount_ttc")}),0) AS total, COALESCE(SUM(${billFrancsSql("si.wht_total")}),0) AS wht FROM supplier_invoice si WHERE ` + w2.join(" AND "), p2)).rows[0];
  return {
    purchase_orders: { count: po.n, total_ttc: Math.round(po.total * 100) / 100, ...(po.noRate ? { no_rate: po.noRate } : {}) },
    supplier_invoices: { count: si.n, total_ttc: Number(si.total), wht_withheld: Number(si.wht) },
  };
}

/**
 * Portfolio margin: billed vs actual cost per dossier (open + recent), by the
 * rule of the file's own page (KB §6.7): billed before our VAT and net of credit
 * notes, less what the file cost. `billed_ttc` is what the clients owe for it.
 */
async function dossierMarginPortfolio(client, { limit = 50 } = {}) {
  const { rows } = await client.query(
    "SELECT d.dossier_id, d.ref, d.status, " +
      "  COALESCE(inv.billed_ttc, 0) AS billed_ttc, COALESCE(inv.billed_ht, 0) AS billed_ht, " +
      "  COALESCE(ce.actual, 0) AS actual_cost, " +
      "  (COALESCE(inv.billed_ht, 0) - COALESCE(ce.actual, 0)) AS gross_margin " +
      "FROM dossier_visible d " +
      `LEFT JOIN (SELECT i.dossier_id, ${netBilledSql("i", "total_ttc")} AS billed_ttc, ${netBilledBeforeVatSql("i")} AS billed_ht ` +
      "FROM invoice i WHERE i.type IN ('FINAL','CREDIT_NOTE') GROUP BY i.dossier_id) inv ON inv.dossier_id = d.dossier_id " +
      `LEFT JOIN (SELECT dossier_id, ${netAmountSql()} AS actual FROM cost_entry GROUP BY dossier_id) ce ON ce.dossier_id = d.dossier_id ` +
      "ORDER BY d.created_at DESC LIMIT $1",
    [Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200)],
  );
  return rows.map((r) => {
    const billed = Number(r.billed_ht);
    const margin = Number(r.gross_margin);
    return {
      dossier_id: r.dossier_id, ref: r.ref, status: r.status,
      billed_ttc: Number(r.billed_ttc), billed_ht: billed, actual_cost: Number(r.actual_cost), gross_margin: margin,
      // Null, not 0: a file nobody has billed yet has no margin rate.
      margin_percent: billed > 0 ? Math.round((margin / billed) * 10000) / 100 : null,
    };
  });
}

// ── Saved reports ──
const insertSaved = (client, data) => insertOne(client, "saved_report", data);
const getSaved = (client, id) => getById(client, "saved_report", "saved_report_id", id);
async function deleteSaved(client, id, userId) {
  const { rowCount } = await client.query("DELETE FROM saved_report WHERE saved_report_id = $1 AND owner_user_id = $2", [id, userId]);
  return rowCount > 0;
}
async function listSaved(client, { userId, limit, offset }) {
  const { limit: l, offset: o } = page({ limit, offset });
  const { rows } = await client.query(
    "SELECT * FROM saved_report WHERE is_shared = true OR owner_user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3",
    [userId, l, o],
  );
  return rows;
}

// ── Dashboard tiles (per user) ──
async function listTiles(client, userId) {
  const { rows } = await client.query("SELECT * FROM dashboard_tile WHERE user_id = $1 ORDER BY position", [userId]);
  return rows;
}
async function upsertTile(client, { userId, tileKey, position = 0, isVisible = true, config = {} }) {
  const { rows } = await client.query(
    "INSERT INTO dashboard_tile (user_id, tile_key, position, is_visible, config) VALUES ($1,$2,$3,$4,$5::jsonb) " +
      "ON CONFLICT (user_id, tile_key) DO UPDATE SET position = EXCLUDED.position, is_visible = EXCLUDED.is_visible, config = EXCLUDED.config RETURNING *",
    [userId, tileKey, position, isVisible, JSON.stringify(config || {})],
  );
  return rows[0];
}

/**
 * G9 — the consolidation group for an entity: the entity itself plus every
 * descendant connected through `parent_entity_id` where the child's
 * `consolidates` flag is true (migration 0515: "consolidates is what later
 * lets group reporting roll France into the parent"). Recursive, so a
 * three-level group is found in one query; a leaf with no children returns
 * just itself, which is the honest single-entity report.
 */
async function entityGroup(client, entityId) {
  if (!entityId) return [];
  const { rows } = await client.query(
    // legal_name, not full_name: 0100 gives corporate_entity `code` and
    // `legal_name`; full_name is the EMPLOYEE column (0300) and does not exist
    // here. The anchor arm would have failed first at runtime, before the
    // recursive arm the checker could see.
    `WITH RECURSIVE grp AS (
       SELECT entity_id, legal_name, 0 AS depth
         FROM corporate_entity WHERE entity_id = $1
       UNION ALL
       SELECT ce.entity_id, ce.legal_name, grp.depth + 1
         FROM corporate_entity ce
         JOIN grp ON ce.parent_entity_id = grp.entity_id
        WHERE ce.consolidates = true
     )
     SELECT entity_id, legal_name, depth FROM grp ORDER BY depth`,
    [entityId],
  );
  return rows;
}

module.exports = {
  cashPosition, procurementSpend, dossierMarginPortfolio, entityGroup,
  insertSaved, getSaved, deleteSaved, listSaved, listTiles, upsertTile,
};
