"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { appendLine, updateOne, getById, listComplete } = require("../../../shared/db/query-helpers");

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
  // API F-28: this repo uses makeRepo's list unchanged, which honours only
  // limit/offset/q — any other key was silently ignored. Now it is named.
  filterable: [],
});

module.exports = {
  ...base,
  insertLine: (client, data) => appendLine(client, "outbound_line", "outbound_order_id", data),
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
