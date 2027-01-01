"use strict";
/** Places of collection and delivery, for every form that asks for one. Rides MOD-29, as geo_place does. */
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requireAnyPermission } = require("../../../middleware/rbac");
const { params } = require("../../../shared/http/validate");
const { z } = require("zod");
const controller = require("./door_place.controller");
const validator = require("./door_place.validator");
const { MODULE } = require("./door_place.events");

const router = express.Router();
router.use(authMiddleware);

// Who fills a form that asks for a door: the file, the quote request (MOD-20), the
// delivery note (MOD-32). The purchase order (MOD-60) asks for one too, but has no
// client, so it searches and pins and is never given a client's contacts.
const FORMS = [[MODULE, "create"], [MODULE, "edit"], ["MOD-20", "create"], ["MOD-20", "edit"], ["MOD-32", "create"], ["MOD-32", "edit"]];
const ANY_FORM = [...FORMS, ["MOD-60", "create"], ["MOD-60", "edit"]];

router.get("/", requireAnyPermission([[MODULE, "view"], ...FORMS]), validator.known, controller.known);
router.get("/search", requireAnyPermission([[MODULE, "view"], ...ANY_FORM]), validator.search, controller.search);
router.post("/confirm", requireAnyPermission(ANY_FORM), validator.confirm, controller.confirm);
router.post("/pin", requireAnyPermission(ANY_FORM), validator.pin, controller.pin);
router.put("/files/:dossierId", params(z.object({ dossierId: z.string().guid() })), requireAnyPermission([[MODULE, "create"], [MODULE, "edit"]]), validator.fileContacts, controller.saveContacts);

module.exports = { basePath: "/door-places", feature: "operations", router };
