/**
 * Fleet-dispatch repository (MOD-42). Factory base + a bespoke joined/filtered
 * list (vehicle registration + driver name, filter by status/vehicle/driver).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, listed, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const base = makeRepo({ table: "fleet_dispatch", pk: "fleet_dispatch_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

const ORDER = sortable("fleet_dispatch", "fd", { check_out_at: "fd.check_out_at", check_in_at: "fd.check_in_at" });

module.exports = {
  ...base,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const wh = [];
    if (q.vehicle_id) { params.push(q.vehicle_id); wh.push("fd.vehicle_id = $" + params.length); }
    if (q.driver_employee_id) { params.push(q.driver_employee_id); wh.push("fd.driver_employee_id = $" + params.length); }
    if (q.status) { params.push(q.status); wh.push("fd.status = $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const first = focusFirst(q, params, "fd.fleet_dispatch_id");
    // By the day the vehicle went out; one still to go stands at the day it was assigned.
    const { rows } = await client.query(
      `SELECT fd.*, v.registration, e.full_name AS driver_name, ${ORDER.changed}, ${TOTAL_COL}
         FROM fleet_dispatch fd
         LEFT JOIN vehicle v ON v.vehicle_id = fd.vehicle_id
         LEFT JOIN staff_seen e ON e.employee_id = fd.driver_employee_id
         ${where}
        ORDER BY ${first}${ORDER.by(q, "COALESCE(fd.check_out_at, fd.created_at) DESC")}, fd.fleet_dispatch_id
        LIMIT $1 OFFSET $2`,
      params,
    );
    return listed(rows, { limit, offset });
  },
};
