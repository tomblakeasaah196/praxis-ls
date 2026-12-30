/**
 * Work-order repository (MOD-41). Factory base (findById/create/update for the
 * lifecycle service) + a bespoke filtered/joined list and a parts sub-resource.
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { appendLine, page, TOTAL_COL, listed, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const base = makeRepo({ table: "work_order", pk: "work_order_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

const ORDER = sortable("work_order", "wo", { opened_on: "wo.opened_on" });

module.exports = {
  ...base,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const wh = [];
    if (q.vehicle_id) { params.push(q.vehicle_id); wh.push("wo.vehicle_id = $" + params.length); }
    if (q.status) { params.push(q.status); wh.push("wo.status = $" + params.length); }
    if (q.kind) { params.push(q.kind); wh.push("wo.kind = $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const first = focusFirst(q, params, "wo.work_order_id");
    const { rows } = await client.query(
      `SELECT wo.*, v.registration, ${ORDER.changed}, ${TOTAL_COL}
         FROM work_order wo
         LEFT JOIN vehicle v ON v.vehicle_id = wo.vehicle_id
         ${where}
        ORDER BY ${first}${ORDER.by(q, "wo.opened_on DESC, wo.created_at DESC")}, wo.work_order_id
        LIMIT $1 OFFSET $2`,
      params,
    );
    return listed(rows, { limit, offset });
  },
  addPart: (client, part) => appendLine(client, "work_order_part", "work_order_id", part),
  async listParts(client, workOrderId) {
    const { rows } = await client.query("SELECT * FROM work_order_part WHERE work_order_id = $1 ORDER BY line_no NULLS FIRST, work_order_part_id", [workOrderId]);
    return rows;
  },
};
