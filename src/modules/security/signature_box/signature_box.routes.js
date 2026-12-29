/** Signature boxes (MOD-70): which ones each paper prints. Beside the numbering schemes, under the same grant. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./signature_box.controller");
const validator = require("./signature_box.validator");
const { MODULE } = require("./signature_box.events");

const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.list);
router.put("/:docType", requirePermission(MODULE, "edit"), validator.put, controller.put);

module.exports = { basePath: "/signature-boxes", feature: null, router };
