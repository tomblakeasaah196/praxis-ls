/** Cash advances (régie d'avance, MOD-49): retire/return/query/write-off/un-age + reads. Gated + feature accounting.core. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { singleFile } = require("../../../shared/http/upload.middleware");
const controller = require("./regie.controller");
const validator = require("./regie.validator");
const { deprecate } = require("../../../middleware/api-version");

const MODULE = "MOD-49";
const router = express.Router();
router.use(authMiddleware);

router.get("/", requirePermission(MODULE, "view"), controller.list);
// Before /:id so "watchlist" is not swallowed as an id.
router.get("/watchlist", requirePermission(MODULE, "view"), controller.watchlist);
// The Cash Advances KPI strip (TRX-43): held, overdue, due this week.
router.get("/kpis", requirePermission(MODULE, "view"), controller.kpis);
// Self-service: you can always see the advances YOU are holding, so this
// carries no MOD-49 grant — the same rule as hr_query's /mine. The holder id is
// taken from the session in the controller, never from the query string.
// Registered before /:id so "mine" is not captured as an id.
router.get("/mine", controller.mine);
// The holder's own advance, from My Workspace › My Requests (TRX-73). No
// MOD-49 grant, for the same reason: the controller passes the session's user
// and the service answers 404 for an advance that is not theirs. The holder
// DECLARES a receipt or returned cash (15570) and nothing posts until Finance
// confirms it below; write-off, query and un-age stay Finance's, behind MOD-49.
router.get("/mine/cash-boxes", controller.mineCashBoxes);
router.get("/mine/:id", controller.mineGet);
router.post("/mine/:id/proof", singleFile("file"), validator.mineProof, controller.mineProof);
router.post("/mine/:id/claims", validator.mineClaim, controller.mineClaim);
// The holder's two routes from before 15570. They used to POST straight to the
// ledger, which is the hole 15570 closes, so for one window they DECLARE
// instead, exactly as /claims does: an app opened before the update still
// works, and nothing it sends posts without Finance. The date and entity it
// may send are dropped; they are Finance's, on confirmation.
const legacyClaim = (kind) => (req, _res, next) => {
  const body = { ...(req.body || {}), kind };
  delete body.entry_date;
  delete body.entity_id;
  req.body = body;
  return next();
};
const claimsSunset = deprecate({
  sunset: "2027-03-31",
  replacement: "/api/tenant/regie/mine/:id/claims",
  reason: "A holder now declares a receipt or returned cash for Finance to confirm.",
});
router.post("/mine/:id/retire", claimsSunset, legacyClaim("RECEIPT"), validator.mineClaim, controller.mineClaim);
router.post("/mine/:id/return-cash", claimsSunset, legacyClaim("CASH_RETURN"), validator.mineClaim, controller.mineClaim);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);

// No /issue (15530, TRX-34): an advance is paid by disbursing a payment
// request flagged as a cash advance, the only exit for money
// (BUILD_CONVENTIONS §1.1).

// Recording a receipt is bookkeeping against money already issued — `edit`, not
// `approve`. Gating it harder would stall the very justification the module
// exists to collect, which is what produces aged advances in the first place.
router.post("/:id/retire", requirePermission(MODULE, "edit"), validator.retire, controller.retire);
router.post("/:id/query", requirePermission(MODULE, "edit"), validator.query, controller.query);
// The holder brings back what they did not spend (TRX-42): bookkeeping
// against money already issued, like a receipt, so `edit`.
router.post("/:id/return-cash", requirePermission(MODULE, "edit"), validator.returnCash, controller.returnCash);
// What a holder declared (15570): confirming posts the retirement it
// describes, exactly as recording it here would, so the same `edit`. The
// service refuses the holder and whoever declared it.
router.post("/claims/:claimId/confirm", requirePermission(MODULE, "edit"), validator.confirmClaim, controller.confirmClaim);
router.post("/claims/:claimId/return", requirePermission(MODULE, "edit"), validator.returnClaim, controller.returnClaim);

// These three move money on a human's decision, so they sit behind `approve`
// AND, where the tenant has bound one, the workflow chain (executor.start).
router.post("/:id/write-off", requirePermission(MODULE, "approve"), validator.writeOff, controller.writeOff);
router.post("/:id/unage", requirePermission(MODULE, "approve"), validator.unage, controller.unage);
router.post("/age-due", requirePermission(MODULE, "approve"), validator.ageDue, controller.ageDue);

module.exports = { basePath: "/regie", feature: "accounting.core", router };
