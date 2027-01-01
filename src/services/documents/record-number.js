"use strict";

/**
 * The number of a paper whose record is not a company's own: a work order, a
 * trip, a stock count, a warehouse receipt, a procedure (SIG-08: "bring all
 * documents to have a numbering", owner, 29/12/2026), an outbound order. Until
 * then they went by the first letters of the record's id.
 *
 * It is numbered for the company whose letterhead it prints on, found the way
 * template.service finds it: the file's, the vehicle's, the person's, else the
 * first company. An order for a client without a file is its client's company's.
 * Taken inside the transaction that creates the record, or releases it, so the
 * number and the record are kept or lost together. The papers from before this
 * keep the reference they have always printed.
 */

const numbering = require("./numbering.service");

const COMPANY = `SELECT COALESCE(
    (SELECT entity_id FROM dossier_visible WHERE dossier_id = $1),
    (SELECT entity_id FROM client_master WHERE client_id = $5),
    (SELECT entity_id FROM vehicle WHERE vehicle_id = $2),
    (SELECT entity_id FROM employee WHERE employee_id = $3),
    (SELECT e.entity_id FROM app_user u JOIN employee e ON e.employee_id = u.employee_id WHERE u.user_id = $4),
    (SELECT entity_id FROM corporate_entity ORDER BY created_at LIMIT 1)
  ) AS entity_id`;

/** The next number of the series, or null for a workspace that has no company yet. */
async function take(client, { moduleKey, dossierId = null, vehicleId = null, employeeId = null, userId = null, clientId = null }) {
  const { rows } = await client.query(COMPANY, [dossierId, vehicleId, employeeId, userId, clientId]);
  const entityId = rows[0] && rows[0].entity_id;
  if (!entityId) return null;
  return (await numbering.allocate(client, { moduleKey, entityId })).number;
}

module.exports = { take };
