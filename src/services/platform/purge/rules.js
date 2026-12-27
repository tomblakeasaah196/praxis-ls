/**
 * What refuses a purge because of what a paper has already done (parts A and B
 * of the brief of 26/12/2026). Each rule names the paper and what to do, in the
 * words the preview shows. They apply wherever the paper is in the tree: asked
 * for by itself, or gone with its operation file, its supplier or its client.
 *
 * Money is in money.js. This is the rest: a declaration lodged with customs,
 * goods that moved in the warehouse, an approved check of the bank or the till,
 * a contract somebody was paid under, and a paper another one still rests on.
 * The records without a number have theirs in everyday-rules.js.
 */
"use strict";

const { UNISSUED } = require("./signals");
const money = require("./money");
const everyday = require("./everyday-rules");

/** Letters about a job, not the contract a salary is paid under. */
const LETTERS = ["OFFER_LETTER", "CONFIRMATION", "TERMINATION"];

/** One rule per table; each is asked about each of its rows that would go. */
const RULES = {
  transit_order: lodged,
  delivery_note: invoiced,
  goods_received_note: stocked,
  reconciliation: approved,
  cash_count: approved,
  hr_contract: payrolled,
  client_application: opened,
  purchase_order: (c, h, n) => reliedOn(c, h, n, [
    ["goods_received_note", "grn_id", "po_id", "goods were received"],
    ["supplier_invoice", "supplier_invoice_id", "po_id", "a supplier invoice was entered"],
  ]),
  purchase_request: (c, h, n) => reliedOn(c, h, n, [["purchase_order", "po_id", "pr_id", "an order was made"]]),
  quote_request: (c, h, n) => reliedOn(c, h, n, [["quotation", "quotation_id", "quote_request_id", "a quotation was made"]]),
  ...everyday.RULES,
};

/** @param h  the plan being built (plan.js), once its tree is whole */
async function refuse(c, h, { party }) {
  // A party's purge refuses anything in the accounts by itself (accounts.js, refusePosted).
  if (!party) everyday.posted(h);
  await money.refuse(c, h, { party });
  for (const n of [...h.nodes.values()]) if (RULES[n.table]) await RULES[n.table](c, h, n);
}

function lodged(_c, h, n) {
  if (n.row.status !== "LODGED" && !n.row.lodged_at) return;
  h.block("lodged", `${h.nameOf(n.key)} was lodged with customs, so it cannot be removed. ${h.keep(n.key)}`, { node: n.key });
}

/** A delivery note is the proof behind the invoice of its file: it stays while that invoice does. */
async function invoiced(c, h, n) {
  if (!n.row.dossier_id) return;
  const { rows } = await c.query("SELECT invoice_id, doc_number, status FROM invoice WHERE dossier_id = $1 AND type = 'FINAL' ORDER BY created_at", [n.row.dossier_id]);
  const stays = rows.find((r) => !UNISSUED.includes(r.status) && r.status !== "CANCELLED" && !h.going(h.key("invoice", r.invoice_id)));
  if (!stays) return;
  const invoice = stays.doc_number ? `invoice ${stays.doc_number}` : "an invoice";
  h.block("relied_on", `${h.nameOf(n.key)} backs ${invoice}, which was issued on the same operation file and stays. Remove that invoice too, or keep the delivery note.`, { node: n.key });
}

/** A paper another one was made from stays while that one does: [table, its key, its link, what happened]. */
async function reliedOn(c, h, n, on) {
  for (const [table, pk, link, words] of on) {
    if (!h.cat.pkOf(table)) continue;
    const { rows } = await c.query(`SELECT ${pk} AS id, doc_number FROM ${table} WHERE ${link} = $1 ORDER BY created_at`, [n.id]);
    const stays = rows.find((r) => !h.going(h.key(table, r.id)));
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

/** An approved bank reconciliation or cash count is the proof of what was in the account that day. */
function approved(_c, h, n) {
  if (n.row.status !== "APPROVED_LOCKED") return;
  h.block("approved", `${h.nameOf(n.key)} was approved, and an approved one is kept for good. ${h.keep(n.key)}`, { node: n.key });
}

/**
 * A contract is kept once its person was on a payroll for a month it covers.
 * The payroll does not record which contract it was run on, so any month
 * between its first and last day counts.
 */
async function payrolled(c, h, n) {
  if (n.row.status === "DRAFT" || !n.row.employee_id || LETTERS.includes(n.row.kind)) return;
  const { rows } = await c.query(
    `SELECT r.period_code FROM payroll_run_item i
       JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id
       JOIN hr_contract k ON k.hr_contract_id = $1
      WHERE i.employee_id = k.employee_id AND r.status <> 'REJECTED' AND r.cancelled_at IS NULL
        AND r.period_code >= to_char(COALESCE(k.effective_on, k.created_at::date), 'YYYY-MM')
        AND r.period_code <= COALESCE(to_char(COALESCE(k.ended_on, k.end_on), 'YYYY-MM'), '9999-12')
      ORDER BY 1 LIMIT 1`,
    [n.id],
  );
  if (!rows[0]) return;
  const [year, month] = rows[0].period_code.split("-");
  h.block("payroll", `The payroll of ${month}/${year} was run while ${h.nameOf(n.key)} was in force, so it cannot be removed. ${h.keep(n.key)}`, { node: n.key });
}

/** The application a client was opened from stays as long as the client does. */
async function opened(c, h, n) {
  if (!n.row.client_id || h.going(h.key("client_master", n.row.client_id))) return;
  const { rows } = await c.query("SELECT COALESCE(NULLIF(legal_name, ''), name) AS name FROM client_master WHERE client_id = $1", [n.row.client_id]);
  if (rows[0]) h.block("relied_on", `${h.nameOf(n.key)} opened the client ${rows[0].name}, who stays. Purge the client instead: this goes with it.`, { node: n.key });
}

module.exports = { refuse };
