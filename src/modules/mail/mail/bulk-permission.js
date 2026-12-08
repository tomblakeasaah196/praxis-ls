/**
 * Which grant each bulk conversation operation asks for.
 *
 * `POST /mail/threads/bulk` is ONE route over eight verbs, and the verbs are not
 * the same act. Reading, starring, moving and labelling change how mail is
 * ORGANISED. `delete` removes the correspondence for good. The route was mounted
 * on `edit` alone, so any role that could star a conversation could also delete
 * five hundred of them in one request, without holding the `delete` grant that
 * `DELETE /mail/threads/:id` and `POST /mail/folders/empty` both ask for. The
 * client had been hiding the bulk button from such a role since 08/12/2026, which
 * is not a control: a caller who skips the screen got the deletion anyway.
 *
 * `requireTransitionPermission` (shared/http/transition-permission.js) is the
 * same idea, a grant chosen per request from a field of the body. It is not
 * reused here because it REPLACES the route's gate, where this ADDS to it: the
 * route keeps `requirePermission(M, "edit")` as its floor and this raises the bar
 * for the one verb that needs more. A role holding `delete` but not `edit` is
 * refused exactly as it was before, so no role gains access to anything.
 *
 * ── THE FALLBACK IS THE STRICT END ──────────────────────────────────────────
 *
 * An op that is not in the map asks for `delete`. `mail.validator.threadBulk`
 * enumerates the verbs, so a verb added there without a line here fails closed
 * rather than inheriting `edit`, the same rule `transitionActions` follows.
 *
 * Mount it AFTER the validator so `req.body.op` has been checked against that
 * enum before it is allowed to choose its own gate.
 */
"use strict";

const { requirePermission } = require("../../../middleware/rbac");

/** Every verb the validator accepts, and the grant it asks for. */
const BULK_OP_ACTION = Object.freeze({
  read: "edit",
  unread: "edit",
  star: "edit",
  unstar: "edit",
  move: "edit",
  label: "edit",
  unlabel: "edit",
  delete: "delete",
});

/** What an op nobody classified asks for. */
const FALLBACK = "delete";

/** The grant a bulk op asks for. Unlisted is `delete`. */
function bulkOpAction(op) {
  return (Object.prototype.hasOwnProperty.call(BULK_OP_ACTION, op) && BULK_OP_ACTION[op]) || FALLBACK;
}

/**
 * Route middleware. `floor` is the grant the route already asked for before the
 * validator ran; an op that needs no more than that passes without a second
 * lookup, so a bulk star costs what it always did.
 */
function requireBulkOpPermission(moduleKey, { floor = "edit" } = {}) {
  return function bulkOpRbac(req, res, next) {
    const action = bulkOpAction(req.body ? req.body.op : undefined);
    if (action === floor) return next();
    return requirePermission(moduleKey, action)(req, res, next);
  };
}

module.exports = { BULK_OP_ACTION, FALLBACK, bulkOpAction, requireBulkOpPermission };
