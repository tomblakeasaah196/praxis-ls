/**
 * Fleet-incident repository (MOD-45). Factory base + a bespoke joined/filtered
 * list (vehicle + driver, filter by status/severity/vehicle/driver).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, listed, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const base = makeRepo({ table: "fleet_incident", pk: "fleet_incident_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

const ORDER = sortable("incident", "fi", { occurred_at: "fi.occurred_at" });

module.exports = {
  ...base,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const wh = [];
    if (q.vehicle_id) { params.push(q.vehicle_id); wh.push("fi.vehicle_id = $" + params.length); }
    if (q.driver_employee_id) { params.push(q.driver_employee_id); wh.push("fi.driver_employee_id = $" + params.length); }
    if (q.status) { params.push(q.status); wh.push("fi.status = $" + params.length); }
    if (q.severity) { params.push(q.severity); wh.push("fi.severity = $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const first = focusFirst(q, params, "fi.fleet_incident_id");
    // One reported without the time it happened stands at the time it was reported.
    const { rows } = await client.query(
      `SELECT fi.*, v.registration, e.full_name AS driver_name, ${ORDER.changed}, ${TOTAL_COL}
         FROM fleet_incident fi
         LEFT JOIN vehicle v ON v.vehicle_id = fi.vehicle_id
         LEFT JOIN staff_seen e ON e.employee_id = fi.driver_employee_id
         ${where}
        ORDER BY ${first}${ORDER.by(q, "COALESCE(fi.occurred_at, fi.created_at) DESC")}, fi.fleet_incident_id
        LIMIT $1 OFFSET $2`,
      params,
    );
    return listed(rows, { limit, offset });
  },
};
