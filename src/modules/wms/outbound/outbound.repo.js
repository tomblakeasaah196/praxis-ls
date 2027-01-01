"use strict";
const { makeRepo, assertKnownFilters } = require("../../../shared/crud/resource");
const { appendLine, updateOne, getById, listComplete, page, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

// outbound_order head + outbound_line children. All SQL lives here.
const base = makeRepo({
  table: "outbound_order",
  pk: "outbound_order_id",
  kind: "outbound",
  activeColumn: null,
  searchColumn: null,
  orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at", "dispatched_at"],
  // API F-28: any other key is refused, not silently ignored.
  filterable: ["status"],
});

const ORDER = sortable("outbound", "o", { created_at: "o.created_at", dispatched_at: "o.dispatched_at" });

/** The states of an order, in order: what the totals above the list count. */
const STATUSES = ["CREATED", "PICKING", "PACKED", "DISPATCHED", "CANCELLED"];
/** An order names its client itself, or through its file. */
const FROM = `outbound_order o
         LEFT JOIN dossier_visible d ON d.dossier_id = o.dossier_id
         LEFT JOIN client_master c ON c.client_id = COALESCE(o.client_id, d.client_id)`;
const NAMES = "d.ref AS dossier_ref, c.name AS client_name";
/** What `?q=` reads: its number, whose order it is, its file, and the stock it takes. */
const SEARCHED = (at) => `(concat_ws(' ', o.doc_number, c.name, d.ref) ILIKE ${at} OR EXISTS (
      SELECT 1 FROM outbound_line ol JOIN inventory_item oi ON oi.inventory_item_id = ol.inventory_item_id
       WHERE ol.outbound_order_id = o.outbound_order_id AND concat_ws(' ', oi.sku, oi.description) ILIKE ${at}))`;

module.exports = {
  ...base,

  async list(client, q = {}) {
    assertKnownFilters(base.cfg, q);
    const { limit, offset } = page(q);
    const order = ORDER.by(q, "o.created_at DESC");
    const params = [];
    const wh = [];
    if (q.q) { params.push(`%${q.q}%`); wh.push(SEARCHED(`$${params.length}`)); }
    // Counted before the status narrows it: each total stays true while another one is pressed.
    const figures = await countByStatus(client, { column: "o.status", from: FROM, where: [...wh], params: [...params], statuses: STATUSES });
    if (q.status) { params.push(q.status); wh.push(`o.status = $${params.length}`); }
    const first = focusFirst(q, params, "o.outbound_order_id");
    params.push(limit, offset);
    const { rows } = await client.query(
      `SELECT o.*, ${NAMES}, (SELECT COUNT(*)::int FROM outbound_line n WHERE n.outbound_order_id = o.outbound_order_id) AS line_count,
              ${ORDER.changed}, ${TOTAL_COL}
         FROM ${FROM}
         ${wh.length ? `WHERE ${wh.join(" AND ")}` : ""}
        ORDER BY ${first}${order}, o.outbound_order_id
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const orders = listed(rows, { limit, offset });
    return sameList(orders, orders, figures);
  },

  /** One order as its page shows it: its client and its file by name. */
  async read(client, id) {
    const { rows } = await client.query(`SELECT o.*, ${NAMES} FROM ${FROM} WHERE o.outbound_order_id = $1`, [id]);
    return rows[0] || null;
  },

  /** Held until the transaction ends, so two people releasing it cannot take two numbers. */
  async lock(client, id) {
    const { rows } = await client.query("SELECT * FROM outbound_order WHERE outbound_order_id = $1 FOR UPDATE", [id]);
    return rows[0] || null;
  },

  insertLine: (client, data) => appendLine(client, "outbound_line", "outbound_order_id", data),
  hasLines: async (client, id) => (await client.query("SELECT 1 FROM outbound_line WHERE outbound_order_id = $1 LIMIT 1", [id])).rowCount > 0,
  getLine: (client, lineId) => getById(client, "outbound_line", "outbound_line_id", lineId),
  updateLine: (client, lineId, patch) => updateOne(client, "outbound_line", "outbound_line_id", lineId, patch),
  /** Each with the stock it takes: the screen named it from its own list, which holds the first 50. */
  async listLines(client, orderId) {
    const { rows } = await listComplete(client,
      `SELECT l.*, i.description AS item_name, i.sku AS item_sku
         FROM outbound_line l
         LEFT JOIN inventory_item i ON i.inventory_item_id = l.inventory_item_id
        WHERE l.outbound_order_id = $1
        ORDER BY l.line_no NULLS FIRST, l.outbound_line_id`,
      [orderId], { label: "Outbound lines", ceiling: 5000 });
    return rows;
  },
};
