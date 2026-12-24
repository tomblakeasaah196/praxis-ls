/**
 * What a request to send a paper brings with it (paper-send.js): the host the
 * client reaches this company on, whether this is TEST, and whether the sender
 * may ask somebody outside the company for a signature.
 */
"use strict";

const { readPermissions } = require("../../../middleware/rbac");
const { originForSlug } = require("../../../services/signatures/verify-link");

/** Asking for a signature is its own right (MOD-64, create): a sender without it still sends. */
async function sendContext(req) {
  const [may] = await readPermissions(req, [["MOD-64", "create"]]);
  return {
    may,
    env: req.env || "live",
    origin: req.tenant && req.tenant.slug ? originForSlug(req.tenant.slug) : `${req.protocol}://${req.get("host")}`,
  };
}

module.exports = { sendContext };
