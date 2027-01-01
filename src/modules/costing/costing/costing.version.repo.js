/** SQL of the next version of an approved costing (15872), and of a costing as it was refused (16643). */
"use strict";
const { insertOne } = require("../../../shared/db/query-helpers");

/** The costing, held until the transaction ends: two people never decide or propose at once. */
async function lock(client, costingId) {
  const { rows } = await client.query("SELECT * FROM costing WHERE costing_id = $1 FOR UPDATE", [costingId]);
  return rows[0] || null;
}

const insert = (client, data) => insertOne(client, "costing_version", data);

/** The version waiting for its approval, or null. */
async function waiting(client, costingId) {
  const { rows } = await client.query(
    `SELECT v.*, COALESCE(NULLIF(btrim(e.signatory_name), ''), u.full_name) AS requested_by_name
       FROM costing_version v
       LEFT JOIN person_seen u ON u.user_id = v.requested_by
       LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
      WHERE v.costing_id = $1 AND v.status = 'PENDING'`,
    [costingId],
  );
  return rows[0] || null;
}

/** Close the version that waits. Null when none does. */
async function settle(client, costingId, { status, decidedBy = null }) {
  const { rows } = await client.query(
    "UPDATE costing_version SET status = $2, decided_by = $3, decided_at = now() WHERE costing_id = $1 AND status = 'PENDING' RETURNING *",
    [costingId, status, decidedBy],
  );
  return rows[0] || null;
}

/** When the version now in force was proposed, or null when the sheet was approved whole. */
async function lastApproved(client, costingId) {
  const { rows } = await client.query(
    "SELECT requested_at FROM costing_version WHERE costing_id = $1 AND status = 'APPROVED' ORDER BY decided_at DESC LIMIT 1",
    [costingId],
  );
  return rows[0] ? rows[0].requested_at : null;
}

/**
 * The costing as its approver last refused it, or null: never refused, approved
 * since, or refused before it was kept (16643).
 */
async function lastRefused(client, costingId) {
  const { rows } = await client.query(
    `SELECT v.*, COALESCE(NULLIF(btrim(e.signatory_name), ''), u.full_name) AS decided_by_name
       FROM costing_version v
       JOIN costing c ON c.costing_id = v.costing_id
       LEFT JOIN person_seen u ON u.user_id = v.decided_by
       LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
      WHERE v.costing_id = $1 AND v.sent_back AND (c.approved_at IS NULL OR v.decided_at > c.approved_at)
      ORDER BY v.decided_at DESC LIMIT 1`,
    [costingId],
  );
  return rows[0] || null;
}

/** The person this approval was asked by, on the task that waits. */
const askedBy = (client, entityRef, userId) =>
  client.query("UPDATE approval_task SET requested_by = $2 WHERE entity_ref = $1 AND status = 'PENDING'", [entityRef, userId]);

/**
 * What a list of approvals (`approval_task at`) calls a version that waits: the
 * costing itself was approved already, and its number alone would not say so.
 */
const IN_APPROVALS = {
  join: `LEFT JOIN (SELECT v.costing_id, c.doc_number FROM costing_version v JOIN costing c ON c.costing_id = v.costing_id
                WHERE v.status = 'PENDING') nv ON at.status = 'PENDING' AND at.entity_ref = 'costing:' || nv.costing_id::text`,
  subject: "nv.doc_number || ' · New version'",
  subject_fr: "nv.doc_number || ' · Nouvelle version'",
};

module.exports = { lock, insert, waiting, settle, lastApproved, lastRefused, askedBy, IN_APPROVALS };
