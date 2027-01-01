/**
 * A paper for its own page, saying whether it is the reader's turn to sign it
 * (SIG-10). The page asked only whether anybody of ours had signed, so a second
 * colleague named in a signing request opened the paper and found no Sign.
 *
 * One line in the controller, after `withApproval`.
 */
"use strict";

const service = require("./signature_request.service");

async function withTurnToSign(req, row, entityRef) {
  const userId = (req.user && req.user.user_id) || null;
  const mine = userId ? await req.tenantDb((c) => service.isTurnOf(c, { entityRef, userId })) : false;
  return { ...row, your_turn_to_sign: mine };
}

module.exports = { withTurnToSign };
