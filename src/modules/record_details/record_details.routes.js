/**
 * What the 360s and the paper pages say about a record itself: the day it was
 * created and by whom, the last change a person made to it, who approved or
 * posted it, and for a client or a supplier the day of their last activity.
 *
 *   GET /record-details/:kind/:id      /record-details/client/<uuid>
 *
 * FOR THOSE WHO APPROVE IN THAT RECORD'S MODULE, AND NOBODY ELSE (owner,
 * 30/12/2026): "this field is seen only by those with approval rights on that
 * module. Normal work or view do not see these new fields." One thing of it is
 * open to everybody who may open the register, the day of the last change, and
 * the register answers that itself (shared/records/changed-at.js).
 *
 * The module is the one of the kind in the address, so the right asked for is
 * chosen for each request from the one list of kinds. It is not mounted on the
 * route as elsewhere, which also keeps it out of the join between modules and
 * features (shared/http/feature-modules.js): one route naming sixty modules
 * outside every feature would make them all read as switched on. The service
 * asks for the feature itself.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../middleware/auth");
const { requirePermission } = require("../../middleware/rbac");
const { AppError } = require("../../utils/errors");
const { KINDS } = require("../../shared/records/kinds");
const controller = require("./record_details.controller");
const { hasDetails } = require("./record_details.service");

const APPROVERS = new Map(
  Object.keys(KINDS).filter(hasDetails).map((kind) => [kind, requirePermission(KINDS[kind].module, "approve")]),
);

async function recordApproverCheck(req, res, next) {
  const gate = APPROVERS.get(req.params.kind);
  if (!gate) throw new AppError("NOT_FOUND", "Record not found", 404);
  return gate(req, res, next);
}

const router = express.Router();
router.use(authMiddleware);
router.get("/:kind/:id", recordApproverCheck, controller.get);

// Not every id is a uuid here: an account and a currency go by their code.
module.exports = { basePath: "/record-details", feature: null, idParam: "text", router };
