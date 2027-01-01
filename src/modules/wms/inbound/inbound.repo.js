/**
 * Inbound/GRN repository (MOD-33). Factory base + a bespoke joined/filtered list
 * (putaway location slot + dossier, filter by qa_status/dossier).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, appendLine, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const base = makeRepo({ table: "grn_inbound", pk: "grn_inbound_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

const ORDER = sortable("inbound", "gi", { created_at: "gi.created_at" });

/** What the check can say, in order: what the totals above the list count. */
const STATUSES = ["HOLD", "PASSED", "REJECTED"];
const FROM = `grn_inbound gi
         LEFT JOIN warehouse_location wl ON wl.location_id = gi.putaway_location
         LEFT JOIN dossier_visible d ON d.dossier_id = gi.dossier_id
         LEFT JOIN client_master c ON c.client_id = d.client_id`;
/** What `?q=` reads: its number, its file, whose goods they are, and what came in. */
const SEARCHED = `(concat_ws(' ', gi.doc_number, d.ref, c.name) ILIKE $? OR EXISTS (
      SELECT 1 FROM grn_line gl WHERE gl.grn_inbound_id = gi.grn_inbound_id AND gl.item ILIKE $?))`;

module.exports = {
  ...base,
  insertLine: (client, data) => appendLine(client, "grn_line", "grn_inbound_id", data),
  listLines: async (client, id) =>
    (await client.query("SELECT * FROM grn_line WHERE grn_inbound_id = $1 ORDER BY line_no NULLS FIRST, grn_line_id", [id])).rows,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [];
    const wh = [];
    if (q.dossier_id) { params.push(q.dossier_id); wh.push("gi.dossier_id = $" + params.length); }
    if (q.q) { params.push(`%${q.q}%`); wh.push(SEARCHED.replaceAll("$?", `$${params.length}`)); }
    // Counted before the check narrows it: each total stays true while another one is pressed.
    const figures = await countByStatus(client, { column: "gi.qa_status", from: FROM, where: [...wh], params: [...params], statuses: STATUSES });
    if (q.qa_status) { params.push(q.qa_status); wh.push("gi.qa_status = $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const first = focusFirst(q, params, "gi.grn_inbound_id");
    params.push(limit, offset);
    const { rows } = await client.query(
      `SELECT gi.*, wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard, d.ref AS dossier_ref, c.name AS client_name, ${ORDER.changed}, ${TOTAL_COL}
         FROM ${FROM}
         ${where}
        ORDER BY ${first}${ORDER.by(q, "gi.created_at DESC")}, gi.grn_inbound_id
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const receipts = listed(rows, { limit, offset });
    return sameList(receipts, receipts, figures);
  },
  /** One receipt as its page shows it: its file, its client and its slot by name, and what came in. */
  async read(client, id) {
    const { rows } = await client.query(
      `SELECT gi.*, wl.zone, wl.aisle, wl.rack, wl.bin, wl.yard, d.ref AS dossier_ref, c.name AS client_name
         FROM ${FROM}
        WHERE gi.grn_inbound_id = $1`,
      [id],
    );
    if (!rows[0]) return null;
    const { rows: lines } = await client.query(
      `SELECT l.*, COALESCE(NULLIF(btrim(l.item), ''), i.description, i.sku) AS item
         FROM grn_line l
         LEFT JOIN inventory_item i ON i.inventory_item_id = l.inventory_item_id
        WHERE l.grn_inbound_id = $1
        ORDER BY l.line_no NULLS FIRST, l.grn_line_id`,
      [id],
    );
    return { ...rows[0], lines };
  },
};
