/**
 * Certified copies of emails (`/mail/threads/:id/certified-copies`).
 *
 * Every route sits UNDER the conversation, so one gate answers for all of them:
 * whoever cannot read the conversation gets the same 404 as for one that does
 * not exist. On top of it, Export on Mail (owner's answer 4): reading an email
 * and taking it out of the company as evidence are two different rights.
 */
"use strict";

const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireFeature } = require("../../../middleware/feature-gate");
const { requireVisibleThread } = require("../mail/visible");
const c = require("./certified_copy.controller");
const v = require("./certified_copy.validator");

const router = express.Router();
// Its own paths only: this file is mounted at /mail before mail/mail.routes.js,
// and a sign-in asked of everything answered Microsoft's and Google's returns
// and notices "sign in first" (25/12 to 30/12/2026).
router.use("/threads", authMiddleware);

const gates = [requireFeature("mail.core"), requirePermission("MOD-72", "export"), requireVisibleThread()];

router.get("/threads/:id/certified-copies", ...gates, c.list);
router.post("/threads/:id/certified-copies", ...gates, v.issue, c.issue);
router.get("/threads/:id/certified-copies/:copyId/download", ...gates, c.download);
router.post("/threads/:id/certified-copies/:copyId/retry", ...gates, c.retry);
router.post("/threads/:id/certified-copies/:copyId/withdraw", ...gates, v.withdraw, c.withdraw);

module.exports = { basePath: "/mail", feature: null, router };
