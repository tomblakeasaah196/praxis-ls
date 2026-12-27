/**
 * What refuses a purge because of what a paper has already done (part A of the
 * brief of 26/12/2026). Each rule names the paper and what to do, in the words
 * the preview shows. They apply wherever the paper is in the tree: asked for by
 * itself, or gone with its operation file, its supplier or its client.
 *
 * Money RECEIVED is refused by the walk (plan.js, PAYMENT_TABLES) and anything
 * posted in a closed period by accounts.js. This is the rest: money that LEFT,
 * a declaration lodged with customs, goods that moved in the warehouse, and a
 * paper another one still rests on.
 */
"use strict";

/** Rows that are money paid out. The paper they were paid on is refused. */
const MONEY_OUT = {
  cash_request_payment: "cash_request_id",
  supplier_invoice_payment: "supplier_invoice_id",
  purchase_order_payment: "po_id",
};

/** Statuses a paper only reaches once money left on it, for rows older than the payment tables. */
const PAID = {
  cash_request: ["PARTIALLY_DISBURSED", "DISBURSED", "CLOSED_SHORT", "JUSTIFIED"],
  supplier_invoice: ["PAID"],
  purchase_order: ["PARTIAL", "PAID"],
};

const MONEY_COLUMNS = ["amount_paid", "disbursed_amount"];

const { UNISSUED } = require("./signals");

/** @param h  the plan being built (plan.js) */
async function refuse(c, h) {
  for (const n of [...h.nodes.values()]) {
    if (MONEY_OUT[n.table]) paid(h, h.nodes.has(n.parent) ? n.parent : n.key);
    else if (PAID[n.table] && (PAID[n.table].includes(n.row.status) || MONEY_COLUMNS.some((col) => Number(n.row[col]) > 0))) paid(h, n.key);
    if (n.table === "transit_order" && (n.row.status === "LODGED" || n.row.lodged_at)) {
      h.block("lodged", `${h.nameOf(n.key)} was lodged with customs, so it cannot be removed. ${h.keep(n.key)}`, { node: n.key });
    }
    if (n.table === "delivery_note") await invoiced(c, h, n);
    if (n.table === "purchase_order") await received(c, h, n);
    if (n.table === "goods_received_note") await stocked(c, h, n);
  }
}

function paid(h, key) {
  h.block("paid", `Money already left on ${h.nameOf(key)}. ${h.undo(key)}`, { node: key });
}

/** A delivery note is the proof behind the invoice of its file: it stays while that invoice does. */
async function invoiced(c, h, n) {
  if (!n.row.dossier_id) return;
  const { rows } = await c.query("SELECT invoice_id, doc_number, status FROM invoice WHERE dossier_id = $1 AND type = 'FINAL' ORDER BY created_at", [n.row.dossier_id]);
  const stays = rows.find((r) => !UNISSUED.includes(r.status) && r.status !== "CANCELLED" && !h.taken(h.key("invoice", r.invoice_id)));
  if (!stays) return;
  const invoice = stays.doc_number ? `invoice ${stays.doc_number}` : "an invoice";
  h.block("relied_on", `${h.nameOf(n.key)} backs ${invoice}, which was issued on the same operation file and stays. Remove that invoice too, or keep the delivery note.`, { node: n.key });
}

/** An order whose goods were received or billed stays while those papers do. */
async function received(c, h, n) {
  const on = [["goods_received_note", "grn_id", "goods were received"], ["supplier_invoice", "supplier_invoice_id", "a supplier invoice was entered"]];
  for (const [table, pk, words] of on) {
    if (!h.cat.pkOf(table)) continue;
    const { rows } = await c.query(`SELECT ${pk} AS id, doc_number FROM ${table} WHERE po_id = $1`, [n.id]);
    const stays = rows.find((r) => !h.taken(h.key(table, r.id)));
    if (stays) h.block("relied_on", `On ${h.nameOf(n.key)}, ${words}${stays.doc_number ? ` (${stays.doc_number})` : ""} and that paper stays. Remove both, or keep both.`, { node: n.key });
  }
}

/** Goods that moved in the warehouse: the movement is kept for good, and so is the paper that brought them in. */
async function stocked(c, h, n) {
  if (!h.cat.pkOf("stock_movement")) return;
  const { rowCount } = await c.query(
    `SELECT 1 FROM grn_inbound i
       JOIN grn_line l ON l.grn_inbound_id = i.grn_inbound_id
       JOIN stock_movement m ON m.inventory_item_id = l.inventory_item_id AND m.moved_at >= i.created_at
      WHERE i.source_grn_id = $1 OR i.grn_inbound_id = $2 LIMIT 1`,
    [n.id, n.row.wms_inbound_id],
  );
  if (rowCount) h.block("stock", `Goods of ${h.nameOf(n.key)} already moved in the warehouse, and stock movements are kept for good. ${h.keep(n.key)}`, { node: n.key });
}

module.exports = { refuse, MONEY_OUT, PAID };
