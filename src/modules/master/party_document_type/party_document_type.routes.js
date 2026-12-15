/** KYC document types (MOD-03 or MOD-04): CRUD and management (§6.4). Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requireAnyPermission } = require("../../../middleware/rbac");
const { pickList } = require("../../../middleware/pick-list");
const { controller } = require("./party_document_type.repo");

// A document type serves clients, suppliers or both, so it is managed under
// either register's grant (audit ST-01): supplier types were editable only by
// a Clients role. The two grants are equal in power over this registry.
const EITHER = (action) => requireAnyPermission([["MOD-03", action], ["MOD-04", action]]);
const router = express.Router();
router.use(authMiddleware);
// The vault upload, the supplier 360 and the entity 360 pick a document type
// from this list; see middleware/pick-list.js.
router.get("/", pickList("party-document-types"), controller.list);
router.get("/:id", EITHER("view"), controller.get);
router.post("/", EITHER("create"), controller.create);
router.patch("/:id", EITHER("edit"), controller.update);
router.delete("/:id", EITHER("delete"), controller.remove);

module.exports = { basePath: "/party-document-types", feature: null, router };
