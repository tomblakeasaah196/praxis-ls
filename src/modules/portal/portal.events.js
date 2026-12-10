"use strict";
// Portals (Client and Auditor). Access grants are IAM-sensitive (MOD-67); the
// client portal's data view is additionally feature-gated (portal.client).
module.exports = { MODULE: "MOD-67", ACCESS_GRANTED: "portal.access_granted", ACCESS_REVOKED: "portal.access_revoked" };
