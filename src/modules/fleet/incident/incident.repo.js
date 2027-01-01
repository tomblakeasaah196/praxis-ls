/**
 * Fleet-incident repository (MOD-45). Factory base + a bespoke joined/filtered
 * list (vehicle + driver, filter by status/severity/vehicle/driver, searched).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const base = makeRepo({ table: "fleet_incident", pk: "fleet_incident_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

const ORDER = sortable("incident", "fi", { occurred_at: "fi.occurred_at" });

/** The states of an incident, in order: what the totals above the list count. */
const STATUSES = ["OPEN", "UNDER_REVIEW", "CLOSED"];
const FROM = `fleet_incident fi
         LEFT JOIN vehicle v ON v.vehicle_id = fi.vehicle_id
         LEFT JOIN staff_seen e ON e.employee_id = fi.driver_employee_id`;
/** What `?q=` reads: the vehicle, the driver and what happened. */
const SEARCHED = "concat_ws(' ', v.registration, e.full_name, fi.description)";

module.exports = {
  ...base,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [];
    const wh = [];
    if (q.vehicle_id) { params.push(q.vehicle_id); wh.push("fi.vehicle_id = $" + params.length); }
    if (q.driver_employee_id) { params.push(q.driver_employee_id); wh.push("fi.driver_employee_id = $" + params.length); }
    if (q.severity) { params.push(q.severity); wh.push("fi.severity = $" + params.length); }
    if (q.q) { params.push(`%${q.q}%`); wh.push(`${SEARCHED} ILIKE $${params.length}`); }
    // Counted before the status narrows it: each total stays true while another one is pressed.
    const figures = await countByStatus(client, { column: "fi.status", from: FROM, where: [...wh], params: [...params], statuses: STATUSES });
    if (q.status) { params.push(q.status); wh.push("fi.status = $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const first = focusFirst(q, params, "fi.fleet_incident_id");
    params.push(limit, offset);
    // One reported without the time it happened stands at the time it was reported.
    const { rows } = await client.query(
      `SELECT fi.*, v.registration, e.full_name AS driver_name, ${ORDER.changed}, ${TOTAL_COL}
         FROM ${FROM}
         ${where}
        ORDER BY ${first}${ORDER.by(q, "COALESCE(fi.occurred_at, fi.created_at) DESC")}, fi.fleet_incident_id
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const incidents = listed(rows, { limit, offset });
    return sameList(incidents, incidents, figures);
  },
};
