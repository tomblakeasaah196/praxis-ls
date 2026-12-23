/**
 * Nobody decides about themselves (PAY-23, 22/12/2026).
 *
 * A manager could rate and submit their own review, and whoever may approve
 * could give themselves a reward. Each such decision now asks this first.
 *
 * The one exception is a company where NOBODY else holds the right: refusing
 * would leave the work undoable, so it goes through, and the caller writes
 * `own_record: true` in the audit line for a reader to find.
 */
"use strict";

const { AppError } = require("../../utils/errors");

/**
 * @param {object} o
 * @param {object} o.actor        the request's user (`user_id`, `employee_id`)
 * @param {string} o.employeeId   whose record it is
 * @param {string} o.moduleKey    the right the decision needs, e.g. "MOD-13"
 * @param {string} o.action       "edit" or "approve"
 * @param {string} o.message      what the person reads when refused
 * @returns {Promise<boolean>} true when it is their own record and allowed
 */
async function assertNotOwn(client, { actor = {}, employeeId, moduleKey, action, message }) {
  if (!actor || !actor.employee_id || !employeeId || String(actor.employee_id) !== String(employeeId)) return false;
  const notifRepo = require("../../modules/notification/notification.repo");
  const holders = await notifRepo.recipientsWithPermission(client, moduleKey, action);
  if (holders.some((u) => String(u) !== String(actor.user_id))) {
    throw new AppError("OWN_RECORD", message, 403);
  }
  return true;
}

module.exports = { assertNotOwn };
