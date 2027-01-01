/**
 * Fleet-dispatch repository (MOD-42). Factory base + a bespoke joined/filtered
 * list (vehicle registration + driver name, filter by status/vehicle/driver).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const base = makeRepo({ table: "fleet_dispatch", pk: "fleet_dispatch_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

const ORDER = sortable("fleet_dispatch", "fd", { check_out_at: "fd.check_out_at", check_in_at: "fd.check_in_at" });

/** The states of a trip, in order: what the totals above the list count. */
const STATUSES = ["ASSIGNED", "OUT", "RETURNED", "CANCELLED"];
const FROM = `fleet_dispatch fd
         LEFT JOIN vehicle v ON v.vehicle_id = fd.vehicle_id
         LEFT JOIN staff_seen e ON e.employee_id = fd.driver_employee_id
         LEFT JOIN dossier_visible d ON d.dossier_id = fd.dossier_id`;
/** What `?q=` reads: its number, its vehicle, its driver and its file. */
const SEARCHED = "concat_ws(' ', fd.doc_number, v.registration, e.full_name, d.ref)";

module.exports = {
  ...base,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [];
    const wh = [];
    if (q.vehicle_id) { params.push(q.vehicle_id); wh.push("fd.vehicle_id = $" + params.length); }
    if (q.driver_employee_id) { params.push(q.driver_employee_id); wh.push("fd.driver_employee_id = $" + params.length); }
    if (q.q) { params.push(`%${q.q}%`); wh.push(`${SEARCHED} ILIKE $${params.length}`); }
    // Counted before the status narrows it: each total stays true while another one is pressed.
    const figures = await countByStatus(client, { column: "fd.status", from: FROM, where: [...wh], params: [...params], statuses: STATUSES });
    if (q.status) { params.push(q.status); wh.push("fd.status = $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const first = focusFirst(q, params, "fd.fleet_dispatch_id");
    params.push(limit, offset);
    // By the day the vehicle went out; one still to go stands at the day it was assigned.
    const { rows } = await client.query(
      `SELECT fd.*, v.registration, e.full_name AS driver_name, d.ref AS dossier_ref, ${ORDER.changed}, ${TOTAL_COL}
         FROM ${FROM}
         ${where}
        ORDER BY ${first}${ORDER.by(q, "COALESCE(fd.check_out_at, fd.created_at) DESC")}, fd.fleet_dispatch_id
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const trips = listed(rows, { limit, offset });
    return sameList(trips, trips, figures);
  },
  /** One trip as its page shows it: its vehicle, its driver and its file by name. */
  async read(client, id) {
    const { rows } = await client.query(
      `SELECT fd.*, v.registration, e.full_name AS driver_name, d.ref AS dossier_ref
         FROM ${FROM}
        WHERE fd.fleet_dispatch_id = $1`,
      [id],
    );
    return rows[0] || null;
  },
};
