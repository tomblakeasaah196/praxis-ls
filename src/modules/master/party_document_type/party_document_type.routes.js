/** KYC document types (MOD-03) — CRUD + management (§6.4). Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { pickList } = require("../../../middleware/pick-list");
const { controller } = require("./party_document_type.repo");

const MODULE = "MOD-03";
const router = express.Router();
router.use(authMiddleware);
// The vault upload, the supplier 360 and the entity 360 pick a document type
// from this list; see middleware/pick-list.js.
router.get("/", pickList("party-document-types"), controller.list);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.post("/", requirePermission(MODULE, "create"), controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), controller.update);
router.delete("/:id", requirePermission(MODULE, "delete"), controller.remove);

module.exports = { basePath: "/party-document-types", feature: null, router };
