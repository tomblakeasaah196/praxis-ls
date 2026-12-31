/** Goods-received-note repository (MOD-61). All GRN SQL lives here. */
"use strict";
const { insertOne, appendLine, getById, page, updateOne, TOTAL_COL, listed, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const insertGRN = (client, data) => insertOne(client, "goods_received_note", data);
const lockGRN = async (client, id) => (await client.query("SELECT * FROM goods_received_note WHERE grn_id = $1 FOR UPDATE", [id])).rows[0] || null;
const getGRN = (client, id) => getById(client, "goods_received_note", "grn_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return getGRN(client, id);
  return updateOne(client, "goods_received_note", "grn_id", id, fields, "*", null);
}
async function getForPO(client, poId) {
  const { rows } = await client.query("SELECT * FROM goods_received_note WHERE po_id = $1 ORDER BY created_at DESC", [poId]);
  return rows;
}
/** The delivery note of goods delivered straight to a client (BIL-10), with what stands behind it. */
const NOTE_FACTS = ["delivery_note_id", "doc_number", "status", "received_at", "signature_vault_id", "signature_request_id", "proof_kind", "proof_vault_id"];
const DELIVERY_NOTE = `CASE WHEN dn.delivery_note_id IS NULL THEN NULL
              ELSE jsonb_build_object(${NOTE_FACTS.map((f) => `'${f}', dn.${f}`).join(", ")}) END AS delivery_note`;
async function deliveryNote(client, id) {
  const { rows } = await client.query(`SELECT dossier_id, ${NOTE_FACTS.join(", ")} FROM delivery_note WHERE delivery_note_id = $1`, [id]);
  return rows[0] || null;
}
/** The numbered notes of an order's file, the latest delivery first. */
async function deliveryNotesOf(client, dossierId) {
  const { rows } = await client.query(
    `SELECT ${NOTE_FACTS.join(", ")} FROM delivery_note
      WHERE dossier_id = $1 AND doc_number IS NOT NULL AND status <> 'CANCELLED'
      ORDER BY received_at DESC NULLS LAST, doc_number DESC`,
    [dossierId],
  );
  return rows;
}

/** The day the register shows: when the goods came, or when the note was entered. */
const DAY = "COALESCE(grn.received_on, grn.created_at::date)";
const ORDER = sortable("goods_received_note", "grn", { received_on: DAY });

/** The receipts by the day the goods came, the newest first. */
async function listGRN(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = ["1=1"];
  if (q.po_id) { params.push(q.po_id); wh.push("grn.po_id = $" + params.length); }
  const first = focusFirst(q, params, "grn.grn_id");
  // The line count and the order's number ride along, so the list screen can
  // show both without a query per row (same shape as the cash-request list's
  // total_budget).
  const { rows } = await client.query(
    `SELECT grn.*, grn.doc_number AS ref, ${DELIVERY_NOTE},
            (SELECT po.doc_number FROM purchase_order po WHERE po.po_id = grn.po_id) AS order_ref,
            COALESCE((SELECT COUNT(*) FROM goods_received_line grl WHERE grl.grn_id = grn.grn_id), 0)::int AS line_count, ${ORDER.changed}, ${TOTAL_COL}
       FROM goods_received_note grn
       LEFT JOIN delivery_note dn ON dn.delivery_note_id = grn.delivery_note_id
      WHERE ${wh.join(" AND ")}
      ORDER BY ${first}${ORDER.by(q, `${DAY} DESC, grn.created_at DESC`)}, grn.grn_id LIMIT $1 OFFSET $2`,
    params,
  );
  return listed(rows, { limit, offset });
}
// PO status peek (read-only; PO writes belong to the PO repo/service).
async function poStatus(client, poId) {
  const { rows } = await client.query("SELECT po_id, status, total_ttc, supplier_id, currency, entity_id, dossier_id FROM purchase_order WHERE po_id = $1", [poId]);
  return rows[0] || null;
}

/* ── received lines (10720) ─────────────────────────────────────────────── */
const insertLine = (client, data) => appendLine(client, "goods_received_line", "grn_id", data);
async function deleteLines(client, grnId) { await client.query("DELETE FROM goods_received_line WHERE grn_id = $1", [grnId]); }
async function listLines(client, grnId) {
  const { rows } = await client.query("SELECT * FROM goods_received_line WHERE grn_id = $1 ORDER BY line_no NULLS FIRST, grn_line_id", [grnId]);
  return rows;
}
/** Σ received per dictionary item across a PO's GRNs — the quantity the
 *  three-way match compares against ordered and invoiced. */
async function receivedQtyForPO(client, poId) {
  const { rows } = await client.query(
    `SELECT grl.dictionary_item_id, SUM(grl.received) AS received
       FROM goods_received_line grl
       JOIN goods_received_note grn ON grn.grn_id = grl.grn_id
      WHERE grn.po_id = $1
      GROUP BY grl.dictionary_item_id`,
    [poId],
  );
  const map = {};
  rows.forEach((r) => { map[r.dictionary_item_id] = Number(r.received) || 0; });
  return map;
}

/** The WMS inbound a procurement GRN was handed to, if any (10721). */
async function wmsInboundForGRN(client, grnId) {
  const { rows } = await client.query(
    "SELECT grn_inbound_id, qa_status, putaway_location FROM grn_inbound WHERE source_grn_id = $1 LIMIT 1",
    [grnId],
  );
  return rows[0] || null;
}

module.exports = { insertGRN, getGRN, lockGRN, update, getForPO, listGRN, deliveryNote, deliveryNotesOf, poStatus, insertLine, deleteLines, listLines, receivedQtyForPO, wmsInboundForGRN };
