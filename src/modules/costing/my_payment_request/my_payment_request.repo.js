/**
 * My payment requests: the SQL the self-service side needs that the payment
 * request repo does not already have. Requests themselves are read and written
 * through `cash_request.repo`; this file answers one question, which files the
 * person signed in works on.
 */
"use strict";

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

/** The files the person works on, newest first: what the request form offers. */
async function filesFor(client, userId, { limit = 200 } = {}) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.status, cm.name AS client_name
       FROM dossier_visible d
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
      WHERE ${WORKS_ON}
      ORDER BY d.created_at DESC
      LIMIT $2`,
    [userId, Math.min(Math.max(Number(limit) || 200, 1), 500)],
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
