/**
 * My payment requests: the SQL the self-service side needs that the payment
 * request repo does not already have. Requests themselves are read and written
 * through `cash_request.repo`; this file answers one question, which files the
 * person signed in works on.
 */
"use strict";

const { page } = require("../../../shared/db/query-helpers");
const { parseIds } = require("../../operations/operations_file/operations_file.repo");
const { normaliseReference } = require("../../../services/documents/operation-reference");

/*
 * "A file you work on" (Transact restructure §8, TRX-72): you own it for
 * operations or for sales, or a task on it is assigned to you and still open.
 * A file that is finished or cancelled takes no new spending, and a draft file
 * has no costing yet, so only OPEN and IN_PROGRESS files count.
 */
const WORKS_ON = `
  d.status IN ('OPEN', 'IN_PROGRESS')
  AND (
    d.owner_ops_id = $1
    OR d.owner_sales_id = $1
    OR EXISTS (
      SELECT 1 FROM task t
       WHERE t.dossier_id = d.dossier_id
         AND t.assigned_to = $1
         AND t.is_deleted = false
         AND t.status NOT IN ('DONE', 'CANCELLED')
    )
  )`;

/**
 * The files the person works on, newest first: what the request form offers.
 * Searched and paged as `/operations` is, with the same columns, so the one
 * file picker reads both. `ids` names a file already chosen, for somebody who
 * may not open Operations.
 */
async function filesFor(client, userId, q = {}) {
  const ids = parseIds(q.ids);
  if (q.ids && !ids) return [];
  const { limit, offset } = page(ids && !q.limit ? { ...q, limit: ids.length } : q);
  const params = [userId, limit, offset];
  const wh = [WORKS_ON];
  if (ids) {
    params.push(ids);
    wh.push(`d.dossier_id = ANY($${params.length}::uuid[])`);
  }
  const word = String(q.q || "").trim();
  if (word) {
    params.push(`%${word}%`);
    const like = ["d.ref", "d.title", "d.commodity", "d.commodity_desc", "d.bl_mawb", "d.vessel_flight", "cm.name", "st.name_en", "st.name_fr"]
      .map((col) => `${col} ILIKE $${params.length}`);
    // A reference is kept without the dashes it is shown with.
    params.push(normaliseReference(word) || word);
    wh.push(`(${like.join(" OR ")} OR upper(d.ref) = $${params.length})`);
  }
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.title, d.status, d.bl_mawb, d.vessel_flight, d.commodity, d.commodity_desc, d.created_at,
            cm.name AS client_name, st.name_en AS service_name_en, st.name_fr AS service_name_fr
       FROM dossier_visible d
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
       LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
      WHERE ${wh.join(" AND ")}
      ORDER BY d.created_at DESC, d.dossier_id
      LIMIT $2 OFFSET $3`,
    params,
  );
  return rows;
}

/** Whether one file is one the person works on. */
async function worksOn(client, userId, dossierId) {
  const { rows } = await client.query(
    `SELECT 1 FROM dossier_visible d WHERE d.dossier_id = $2 AND ${WORKS_ON}`,
    [userId, dossierId],
  );
  return rows.length > 0;
}

module.exports = { filesFor, worksOn };
