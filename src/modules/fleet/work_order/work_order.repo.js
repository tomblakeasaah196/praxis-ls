/**
 * Work-order repository (MOD-41). Factory base (findById/create/update for the
 * lifecycle service) + a bespoke filtered/joined list and a parts sub-resource.
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { appendLine, page, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const base = makeRepo({ table: "work_order", pk: "work_order_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

const ORDER = sortable("work_order", "wo", { opened_on: "wo.opened_on" });

/** The states of a job, in order: what the totals above the list count. */
const STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"];
const FROM = "work_order wo LEFT JOIN vehicle v ON v.vehicle_id = wo.vehicle_id";
/** What `?q=` reads: its number, its vehicle and the work to be done. */
const SEARCHED = "concat_ws(' ', wo.doc_number, v.registration, wo.description)";

module.exports = {
  ...base,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [];
    const wh = [];
    if (q.vehicle_id) { params.push(q.vehicle_id); wh.push("wo.vehicle_id = $" + params.length); }
    if (q.kind) { params.push(q.kind); wh.push("wo.kind = $" + params.length); }
    if (q.q) { params.push(`%${q.q}%`); wh.push(`${SEARCHED} ILIKE $${params.length}`); }
    // Counted before the status narrows it: each total stays true while another one is pressed.
    const figures = await countByStatus(client, { column: "wo.status", from: FROM, where: [...wh], params: [...params], statuses: STATUSES });
    if (q.status) { params.push(q.status); wh.push("wo.status = $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const first = focusFirst(q, params, "wo.work_order_id");
    params.push(limit, offset);
    const { rows } = await client.query(
      `SELECT wo.*, v.registration, ${ORDER.changed}, ${TOTAL_COL}
         FROM ${FROM}
         ${where}
        ORDER BY ${first}${ORDER.by(q, "wo.opened_on DESC, wo.created_at DESC")}, wo.work_order_id
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const orders = listed(rows, { limit, offset });
    return sameList(orders, orders, figures);
  },
  /** One job as its page shows it: its vehicle and its file by name. */
  async read(client, id) {
    const { rows } = await client.query(
      `SELECT wo.*, v.registration, d.ref AS dossier_ref
         FROM ${FROM}
         LEFT JOIN dossier_visible d ON d.dossier_id = wo.dossier_id
        WHERE wo.work_order_id = $1`,
      [id],
    );
    return rows[0] || null;
  },
  addPart: (client, part) => appendLine(client, "work_order_part", "work_order_id", part),
  async listParts(client, workOrderId) {
    const { rows } = await client.query("SELECT * FROM work_order_part WHERE work_order_id = $1 ORDER BY line_no NULLS FIRST, work_order_part_id", [workOrderId]);
    return rows;
  },
};
