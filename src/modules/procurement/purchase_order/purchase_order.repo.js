/** Purchase-order repository (MOD-60). All PO / PO-item SQL lives here. */
"use strict";
const {
  insertOne, appendLine, getById, page, updateOne, TOTAL_COL, listed, sameList, focusFirst,
} = require("../../../shared/db/query-helpers");
const { purchaseRuleJoin } = require("../../../shared/finance/purchase-rule.sql");
const { eachInFrancs, ordersInFrancs } = require("../../../shared/finance/orders-in-francs");
const { OPEN } = require("./purchase_order.rules");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");
const { acrossTheWall } = require("../../../shared/db/viewer");

const requestRepo = () => require("../purchase_request/purchase_request.repo");
const companies = () => require("../../master/corporate_entity/corporate_entity.repo");

const insertPO = (client, data) => insertOne(client, "purchase_order", data);
/** With the number of the purchase request it comes from. */
async function getPO(client, id) {
  const po = await getById(client, "purchase_order", "po_id", id);
  if (!po || !po.pr_id) return po;
  const { rows } = await client.query("SELECT doc_number FROM purchase_request WHERE pr_id = $1", [po.pr_id]);
  return { ...po, request_ref: rows[0] ? rows[0].doc_number : null };
}
/**
 * What its page says beside it: its supplier as they are called now, the file it
 * is for, and the company it is issued for. That one is fixed when it is issued.
 * Before, it is the company of its file, or the one that asked for the purchase,
 * or the group's main one.
 */
const aroundPO = acrossTheWall(async (client, po) => {
  const { rows } = await client.query(
    `SELECT s.supplier_id, s.name AS supplier_name, d.ref AS dossier_ref, d.entity_id AS file_entity
       FROM purchase_order po
       LEFT JOIN supplier_master s ON s.supplier_id = po.supplier_id
       LEFT JOIN dossier_visible d ON d.dossier_id = po.dossier_id
      WHERE po.po_id = $1`,
    [po.po_id],
  );
  const r = rows[0] || {};
  const companyId = po.entity_id || r.file_entity
    || (po.pr_id ? await requestRepo().companyOf(client, po.pr_id) : await companies().mainEntityId(client));
  const { rows: named } = companyId
    ? await client.query("SELECT entity_id, legal_name AS name FROM corporate_entity WHERE entity_id = $1", [companyId]) : { rows: [] };
  return {
    supplier: r.supplier_id ? { supplier_id: r.supplier_id, name: r.supplier_name } : null,
    dossier_ref: r.dossier_ref || null,
    issues_for: named[0] || null,
  };
});
/** Held until the caller commits: two payments, or a payment and a bill, never read the same balance. */
async function lockPO(client, id) {
  const { rows } = await client.query("SELECT * FROM purchase_order WHERE po_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}
const insertItem = (client, data) => appendLine(client, "purchase_order_item", "po_id", data);

async function deleteItems(client, poId) { await client.query("DELETE FROM purchase_order_item WHERE po_id = $1", [poId]); }
async function listItems(client, poId) {
  const { rows } = await client.query("SELECT * FROM purchase_order_item WHERE po_id = $1 ORDER BY line_no NULLS FIRST, po_item_id", [poId]);
  return rows;
}
async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return getPO(client, id);
  return updateOne(client, "purchase_order", "po_id", id, fields, "*", null);
}
/** Where an order can stand, as the totals above the list count them. What they come to is added in francs, in listPO. */
const STATUSES = ["DRAFT", "ISSUED_LOCKED", "APPROVED_LOCKED", "UNLOCK_REQUESTED"];

const ORDER = sortable("purchase_order", "purchase_order", { created_at: "created_at", due_on: "due_on" });

/**
 * The orders, the newest first: an order has no date but the day it was raised.
 *
 * The supplier is named as they are called now. The row's own `supplier_name`
 * is what the paper prints, taken when it is issued, so a draft has none yet.
 */
async function listPO(client, q = {}) {
  const { limit, offset } = page(q);
  const filters = [];
  const wh = ["1=1"];
  if (q.supplier_id) { filters.push(q.supplier_id); wh.push("supplier_id = $" + filters.length); }
  // By its number or its supplier, as they are called now or as the paper prints them.
  const words = String(q.q || "").trim();
  if (words) {
    filters.push(words);
    wh.push(`strpos(search_fold(concat_ws(' ', doc_number, supplier_name,
              (SELECT s.name FROM supplier_master s WHERE s.supplier_id = purchase_order.supplier_id))), search_fold($${filters.length})) > 0`);
  }
  // The orders goods may still arrive on (BIL-13).
  if (String(q.to_receive || "") === "1") { filters.push(OPEN); wh.push("status = ANY($" + filters.length + ")"); }
  // Before the status narrows it: each total stays true while another one is pressed.
  const counts = await countByStatus(client, { column: "status", from: "purchase_order", where: [...wh], params: [...filters], statuses: STATUSES });
  if (q.status) { filters.push(q.status); wh.push("status = $" + filters.length); }
  const where = wh.join(" AND ");
  const params = [...filters];
  const first = focusFirst(q, params, "po_id");
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT *, doc_number AS ref, company_today(created_at)::text AS day,
            COALESCE((SELECT s.name FROM supplier_master s WHERE s.supplier_id = purchase_order.supplier_id), supplier_name) AS supplier_name,
            (SELECT pr.doc_number FROM purchase_request pr WHERE pr.pr_id = purchase_order.pr_id) AS request_ref,
            ${ORDER.changed}, ${TOTAL_COL}
       FROM purchase_order WHERE ${where}
      ORDER BY ${first}${ORDER.by(q, "created_at DESC")}, po_id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const orders = listed(rows, { limit, offset });
  const { total, unconverted } = await ordersInFrancs(client, where, filters);
  return sameList(orders, await eachInFrancs(client, orders), {
    ...counts, spend: total, unpriced: unconverted.count, unpriced_in: unconverted.currencies,
  });
}

/**
 * Effective VAT rate per dictionary item, resolved through the item's PURCHASE
 * posting rule (0200/0210): `posting_rule (applies_context='purchase') →
 * tax_code.rate_percent`. `dictionary_item` itself carries no tax code — the
 * rule does, so the lookup follows the same chain the ledger posting uses.
 * Returns a map { [dictionary_item_id]: rate_percent } — absent items are
 * simply not in the map, so the caller's `|| 0` handles them as HT-only.
 */
async function taxRateForItems(client, ids) {
  const uniq = [...new Set((ids || []).filter(Boolean))];
  if (!uniq.length) return {};
  const { rows } = await client.query(
    `SELECT di.dictionary_item_id, tc.rate_percent
       FROM dictionary_item di
       ${purchaseRuleJoin("di.dictionary_item_id")}
       LEFT JOIN tax_code tc ON tc.tax_code_id = bought.tax_code_id
      WHERE di.dictionary_item_id = ANY($1::uuid[])`,
    [uniq],
  );
  const map = {};
  rows.forEach((r) => { map[r.dictionary_item_id] = Number(r.rate_percent) || 0; });
  return map;
}

/** The supplier facts a PO document must print, captured at issue. */
async function supplierSnapshot(client, supplierId) {
  if (!supplierId) return { name: null, niu: null, address: null, city: null };
  const { rows } = await client.query(
    "SELECT name, niu, address, city FROM supplier_master WHERE supplier_id = $1 LIMIT 1",
    [supplierId],
  );
  return rows[0]
    ? { name: rows[0].name, niu: rows[0].niu, address: rows[0].address, city: rows[0].city }
    : { name: null, niu: null, address: null, city: null };
}

/* ── What was paid on it: by its payment requests, or recorded before them (15974) ── */
const insertPayment = (client, data) => insertOne(client, "purchase_order_payment", data);
async function listPayments(client, poId) {
  const { rows } = await client.query(
    "SELECT * FROM purchase_order_payment WHERE po_id = $1 ORDER BY paid_on, created_at",
    [poId],
  );
  return rows;
}
/** Has a supplier invoice against this PO reached the ledger? (unlock guard) */
async function postedInvoiceForPO(client, poId) {
  const { rows } = await client.query(
    "SELECT supplier_invoice_id, doc_number, status FROM supplier_invoice WHERE po_id = $1 AND status IN ('POSTED_LOCKED','PAID') LIMIT 1",
    [poId],
  );
  return rows[0] || null;
}

module.exports = { insertPO, getPO, aroundPO, insertItem, deleteItems, listItems, update, listPO, taxRateForItems, supplierSnapshot, lockPO, insertPayment, listPayments, postedInvoiceForPO };
