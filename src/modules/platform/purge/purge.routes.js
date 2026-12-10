/**
 * Purge console routes (PRG-01 to PRG-04), mounted under /api/platform.
 *
 *   purge.read   the requests, the permanent log, a removed snapshot, and a
 *                quarantined file while it is kept (30 days)
 *   purge.run    find, preview, ask the CEO, attach their signed request,
 *                cancel, ask for a code, run
 *
 * Root Admin only by default (migration 0142). The CEO's approval routes are
 * in `publicRouter`: no sign-in, the 72-hour single-use token is the
 * credential, behind the login limiter so a token cannot be guessed at speed.
 */
"use strict";

const express = require("express");
const c = require("./purge.controller");
const { validateQuery, validateBody, validateParams } = require("./purge.validator");
const { requireCap } = require("../../../middleware/platform-auth");
const { singleFile } = require("../../../shared/http/upload.middleware");
const { loginLimiter, changePasswordLimiter } = require("../../../shared/http/rate-limit");

const router = express.Router();
const READ = requireCap("purge.read");
const RUN = requireCap("purge.run");

router.get("/purge/types", RUN, c.types);
router.get("/purge/tenants/:slug/search", RUN, validateParams("slug"), validateQuery("search"), c.search);
router.post("/purge/tenants/:slug/preview", RUN, validateParams("slug"), validateBody("preview"), c.preview);

router.get("/purge/requests", READ, validateQuery("list"), c.listRequests);
router.post("/purge/requests", RUN, validateBody("request"), c.createRequest);
router.get("/purge/requests/:id", READ, validateParams("id"), c.getRequest);
router.post("/purge/requests/:id/resend", RUN, validateParams("id"), validateBody("empty"), c.resend);
router.post("/purge/requests/:id/cancel", RUN, validateParams("id"), validateBody("empty"), c.cancel);
router.post("/purge/requests/:id/approval-document", RUN, validateParams("id"), singleFile("file"), validateBody("attach"), c.attach);
router.post("/purge/requests/:id/code", RUN, changePasswordLimiter, validateParams("id"), validateBody("empty"), c.sendCode);
router.post("/purge/requests/:id/run", RUN, changePasswordLimiter, validateParams("id"), validateBody("run"), c.run);
router.get("/purge/requests/:id/files/:docId", READ, validateParams("file"), c.file);

router.get("/purge/log", READ, validateQuery("log"), c.listLog);
router.get("/purge/log/:id", READ, validateParams("id"), c.getLog);
router.get("/purge/log/:id/snapshot", READ, validateParams("id"), c.snapshot);

const publicRouter = express.Router();
publicRouter.get("/purge-approval/:token", loginLimiter, validateParams("token"), c.approvalView);
publicRouter.post("/purge-approval/:token", loginLimiter, validateParams("token"), validateBody("decide"), c.decide);

module.exports = { router, publicRouter };
