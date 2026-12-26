/**
 * What a request to send a paper brings with it (paper-send.js): who sends it,
 * the host the client reaches this company on, whether this is TEST, whether the
 * sender may ask somebody outside the company for a signature, and the way to
 * their mailbox when they may write from one.
 */
"use strict";

const { readPermissions } = require("../../../middleware/rbac");
const { originForSlug } = require("../../../services/signatures/verify-link");

/** The switches of Mail itself, both of which its own Send asks for. */
const MAIL_ON = "SELECT count(*)::int AS n FROM feature_state WHERE feature_key IN ('mail.core', 'mail.composer') AND state = 'on'";

/**
 * Asking for a signature is its own right (MOD-64, create), and so is writing
 * from a mailbox (MOD-72, create): a sender with neither still sends.
 */
async function sendContext(req) {
  const [may, mayWrite] = await readPermissions(req, [["MOD-64", "create"], ["MOD-72", "create"]]);
  const mailOn = mayWrite && (await req.tenantDb((c) => c.query(MAIL_ON))).rows[0].n === 2;
  return {
    actor: req.user || { user_id: null },
    may,
    // Mail lives in LIVE whichever environment is on screen (DATA 2.4).
    mail: mailOn ? (fn) => req.identityDb(fn) : null,
    slug: (req.tenant && req.tenant.slug) || null,
    env: req.env || "live",
    origin: req.tenant && req.tenant.slug ? originForSlug(req.tenant.slug) : `${req.protocol}://${req.get("host")}`,
  };
}

module.exports = { sendContext };
