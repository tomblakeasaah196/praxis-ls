"use strict";
/**
 * Who else hears of a late milestone, beside the person in charge of its file:
 * the roles a company ticks under "Also Tell" in its Scheduling Policy (owner,
 * 24/12/2026).
 *
 * Companies do not have the same departments, so what is kept is a list of the
 * company's own role codes. Operations and Sales, which every company starts
 * with, are ticked until it says otherwise, and an empty list is an answer too:
 * nobody else. Shared, because the window must show ticked exactly the roles the
 * server will tell.
 */

const ALSO_TELL = Object.freeze(["OPERATIONS", "SALES"]);

/** The role codes a scheduling policy names, or the two above when it names none. */
function alsoTold(policy) {
  const named = policy && policy.alsoTell;
  return Array.isArray(named) ? [...new Set(named.map((c) => String(c).toUpperCase()))] : [...ALSO_TELL];
}

exports.ALSO_TELL = ALSO_TELL;
exports.alsoTold = alsoTold;
