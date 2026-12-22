/**
 * Nobody decides their own case (TIM-15).
 *
 * Attendance and leave already hold this rule; discipline did not, so a person
 * with the right permission could close the query addressed to them or lift
 * their own suspension. The CEO passes, and it is written to the audit log
 * (services/workflow/maker-checker).
 */
"use strict";

const { makerCheck } = require("../../../services/workflow/maker-checker");
const { identityPrefix } = require("../../../shared/db/identity-schema");

const MODULE = "MOD-71";

async function employeeOf(client, userId) {
  const id = await identityPrefix(client);
  const { rows } = await client.query(`SELECT employee_id FROM ${id}app_user WHERE user_id = $1`, [userId]);
  return rows[0] ? rows[0].employee_id : null;
}

async function assertNotOwnCase(client, { employeeId, actor, entityRef, what = "discipline case", message = "This is your own case, so someone else must decide it." }) {
  if (!actor || !actor.user_id || !employeeId) return;
  const mine = actor.employee_id || await employeeOf(client, actor.user_id);
  if (!mine || String(mine) !== String(employeeId)) return;
  await makerCheck(client, { actor, makerId: actor.user_id, entityRef, moduleKey: MODULE, message, what });
}

module.exports = { assertNotOwnCase, MODULE };
