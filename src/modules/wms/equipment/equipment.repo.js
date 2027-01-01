/**
 * WMS-equipment repository (MOD-37). Factory base + a bespoke joined/filtered
 * list (location slot, who has it, filter by status/location, searched).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const base = makeRepo({ table: "wms_equipment", pk: "wms_equipment_id", activeColumn: null, searchColumn: "label", orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at", "label"],
});

const ORDER = sortable("equipment", "we", { name: "we.label" });

/** Where a piece of equipment can stand: what the totals above the list count. */
const STATUSES = ["AVAILABLE", "IN_USE", "MAINTENANCE", "OUT_OF_SERVICE"];
const FROM = `wms_equipment we
         LEFT JOIN warehouse_location wl ON wl.location_id = we.location_id
         LEFT JOIN person_seen p ON p.user_id = we.assigned_to`;
/** What `?q=` reads: its name, its place as the list writes it, and who has it. */
const SEARCHED = "concat_ws(' ', we.label, wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard, p.full_name)";

module.exports = {
  ...base,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [];
    const wh = [];
    if (q.location_id) { params.push(q.location_id); wh.push("we.location_id = $" + params.length); }
    if (q.q) { params.push("%" + q.q + "%"); wh.push(`${SEARCHED} ILIKE $${params.length}`); }
    // Counted before the status narrows it: each total stays true while another one is pressed.
    const figures = await countByStatus(client, { column: "we.status", from: FROM, where: [...wh], params: [...params], statuses: STATUSES });
    if (q.status) { params.push(q.status); wh.push("we.status = $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const first = focusFirst(q, params, "we.wms_equipment_id");
    params.push(limit, offset);
    const { rows } = await client.query(
      `SELECT we.*, wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard, p.full_name AS assigned_to_name, ${ORDER.changed}, ${TOTAL_COL}
         FROM ${FROM}
         ${where}
        ORDER BY ${first}${ORDER.by(q, "we.label")}, we.wms_equipment_id
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const equipment = listed(rows, { limit, offset });
    return sameList(equipment, equipment, figures);
  },
};
