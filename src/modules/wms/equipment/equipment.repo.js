/**
 * WMS-equipment repository (MOD-37). Factory base + a bespoke joined/filtered
 * list (location slot, who has it, filter by status/location).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const base = makeRepo({ table: "wms_equipment", pk: "wms_equipment_id", activeColumn: null, searchColumn: "label", orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at", "label"],
});

/** The rows, carrying the match count the shared controller sends as
 *  `meta.total` — without it a client paging this list sees no total. */
function withTotal({ rows, total }, pg) {
  Object.defineProperty(rows, "_total", { value: total, enumerable: false });
  Object.defineProperty(rows, "_page", { value: pg, enumerable: false });
  return rows;
}

const ORDER = sortable("equipment", "we", { name: "we.label" });

module.exports = {
  ...base,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const wh = [];
    if (q.status) { params.push(q.status); wh.push("we.status = $" + params.length); }
    if (q.location_id) { params.push(q.location_id); wh.push("we.location_id = $" + params.length); }
    if (q.q) { params.push("%" + q.q + "%"); wh.push("we.label ILIKE $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const { rows } = await client.query(
      `SELECT we.*, wl.zone, wl.aisle, wl.rack, wl.bin, p.full_name AS assigned_to_name, ${ORDER.changed}, ${TOTAL_COL}
         FROM wms_equipment we
         LEFT JOIN warehouse_location wl ON wl.location_id = we.location_id
         LEFT JOIN person_seen p ON p.user_id = we.assigned_to
         ${where}
        ORDER BY ${ORDER.by(q, "we.label")}, we.wms_equipment_id
        LIMIT $1 OFFSET $2`,
      params,
    );
    return withTotal(splitTotal(rows), { limit, offset });
  },
};
