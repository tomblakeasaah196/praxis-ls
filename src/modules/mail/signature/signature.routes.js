/**
 * Signature surfaces. Own profile is authed-only (personal preference, like
 * `preference`). Template admin is MOD-70 edit — brand governance.
 *
 * Mounted at /mail. Adding this file is what makes `mail` a GROUP; the engine
 * already lives at mail/mail.routes.js, so the mailbox API does not 404.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireFeature } = require("../../../middleware/feature-gate");
const c = require("./signature.controller");
const v = require("./signature.validator");

const router = express.Router();
// Its own paths only, like every file mounted at /mail beside mail/mail.routes.js.
router.use("/signature", authMiddleware);

// Route-scoped feature gates — never router-level. This router shares the
// /mail base path with every mail module, so an unscoped router.use gate here
// runs for every /mail/* request that falls through it, including paths it does
// not own: with mail.signatures off the inbox, folders and mailbox setup would
// answer 403. See tests/security/mail-gate-scope-signature.test.js.
router.get("/signature", requireFeature("mail.signatures"), c.me);
router.put("/signature", requireFeature("mail.signatures"), v.profile, c.saveMe);
router.get("/signature/preview", requireFeature("mail.signatures"), c.preview);
router.get("/signature/card", requireFeature("mail.signatures"), c.card);
router.post("/signature/png", requireFeature("mail.signatures"), v.png, c.png);
router.get("/signature/png", requireFeature("mail.signatures"), c.png);
// The whole signature (card and notices) as the HTML sent mail carries, for
// pasting into Outlook or Gmail. The caller's own, like /signature/png.
router.get("/signature/copy", requireFeature("mail.signatures"), c.forUse);

// Generating other people's identity assets is brand governance, not a personal
// preference, so the batch surfaces sit behind the same MOD-70 gate the template
// admin does — unlike /signature/png, which renders only the caller's own.
router.get("/signature/diagnose", requireFeature("mail.signatures"), requirePermission("MOD-70", "view"), c.diagnose);
router.get("/signature/staff", requireFeature("mail.signatures"), requirePermission("MOD-70", "view"), c.staff);
router.post("/signature/batch", requireFeature("mail.signatures"), requirePermission("MOD-70", "edit"), v.batch, c.batch);
// One colleague's whole signature: copied by an administrator, or emailed to
// that colleague from the administrator's own mailbox.
router.get("/signature/staff/:userId/copy", requireFeature("mail.signatures"), requirePermission("MOD-70", "view"), c.forUseOf);
router.post("/signature/staff/:userId/send", requireFeature("mail.signatures"), requirePermission("MOD-70", "edit"), v.sendTo, c.sendTo);

// The card's colour ROLES — which brand colour paints the name, the edges and
// the accent marks. MOD-70 like the rest of template administration: the mapping
// is on the template, so it moves everyone rendering with it. It is deliberately
// NOT a colour picker — see the header on service.getPalette.
router.get("/signature/palette", requireFeature("mail.signatures"), requirePermission("MOD-70", "view"), c.palette);
router.put("/signature/templates/:id/palette", requireFeature("mail.signatures"), requirePermission("MOD-70", "edit"), v.palette, c.savePalette);

router.get("/signature/templates", requireFeature("mail.signatures"), requirePermission("MOD-70", "view"), c.templates);
router.patch("/signature/templates/:id", requireFeature("mail.signatures"), requirePermission("MOD-70", "edit"), v.templatePatch, c.updateTemplate);

// The motto/slogan, read and written as a string per language rather than as a
// slice of the template's copy blob. POST (not PATCH) because it replaces the
// motto outright for the languages named, and clearing it is sending "".
router.get("/signature/templates/:id/motto", requireFeature("mail.signatures"), requirePermission("MOD-70", "view"), c.motto);
router.post("/signature/templates/:id/motto", requireFeature("mail.signatures"), requirePermission("MOD-70", "edit"), v.motto, c.saveMotto);

// The two notices printed under the card, per language, merged server-side
// like the motto.
router.get("/signature/templates/:id/notices", requireFeature("mail.signatures"), requirePermission("MOD-70", "view"), c.notices);
router.post("/signature/templates/:id/notices", requireFeature("mail.signatures"), requirePermission("MOD-70", "edit"), v.notices, c.saveNotices);

// Which of the entity's addresses the signature shows, and their labels. The
// addresses themselves stay on the entity; this is the signature's choice.
router.get("/signature/addresses", requireFeature("mail.signatures"), requirePermission("MOD-70", "view"), c.addresses);
router.put("/signature/addresses", requireFeature("mail.signatures"), requirePermission("MOD-70", "edit"), v.addresses, c.saveAddresses);

module.exports = { basePath: "/mail", feature: null, router };
