/**
 * A paper for its own page, saying whether it is the reader's turn to sign it
 * (SIG-10). The page asked only whether anybody of ours had signed, so a second
 * colleague named in a signing request opened the paper and found no Sign.
 *
 * Never said to somebody who may not sign: the page told them to, and had no
 * Sign to offer. Whoever asked is told instead (service `tellColleague`).
 *
 * One line in the controller, after `withApproval`.
 */
"use strict";

const service = require("./signature_request.service");
const { readPermissions } = require("../../../middleware/rbac");

async function withTurnToSign(req, row, entityRef) {
  const userId = (req.user && req.user.user_id) || null;
  // A paper that is cancelled is signed by nobody, whatever was asked before.
  const mine = userId && row.status !== "CANCELLED" ? await req.tenantDb((c) => service.isTurnOf(c, { entityRef, userId })) : false;
  const [maySign] = mine ? await readPermissions(req, [["MOD-64", "approve"]]) : [false];
  return { ...row, your_turn_to_sign: mine && maySign };
}

module.exports = { withTurnToSign };
