/** Financial Dictionary (MOD-05) — dictionary items + their OHADA posting rules
 *  + service-type tiers + the seeded-editable dropdown registry (dictionary_ref).
 *  The account-determination source of truth (KB §4). Gated: auth + RBAC MOD-05. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const { pickList } = require("../../../middleware/pick-list");
const c = require("./financial_dictionary.controller");
const v = require("./financial_dictionary.validator");
const validate = require("./financial_dictionary.posting.validator");
const validateRate = require("./financial_dictionary.rate.validator");

const MODULE = "MOD-05";
const RATES_MODULE = "MOD-10";
const { STANDARDS } = require("./financial_dictionary.events");
const router = express.Router();
router.use(authMiddleware);

// The lists every form picks from (Operating Standards, MOD-84): everyone reads
// them, whoever holds that right changes them. Before "/:id" so "refs" is not
// read as an id.
// The four list reads a form picks from (a line, its sibling modes, a unit or
// container type) answer anyone signed in with the picker fields; see
// middleware/pick-list.js. Prices, postings and history stay MOD-05.
router.get("/refs", pickList("dictionary-refs"), c.listRefs);
router.post("/refs", requirePermission(STANDARDS, "create"), v.refCreate, c.createRef);
router.patch("/refs/:id", requirePermission(STANDARDS, "edit"), v.refUpdate, c.updateRef);

// Bulk import — declared before "/:id" for the same reason as "refs": a literal
// segment must not be read as an id.
router.get("/import/template", requirePermission(MODULE, "create"), c.importTemplate);
router.post("/import/validate", requirePermission(MODULE, "create"), v.importUpload, c.importValidate);
router.post("/import/commit", requirePermission(MODULE, "create"), v.importCommit, c.importCommit);
router.post("/import/errors", requirePermission(MODULE, "view"), v.importErrors, c.importErrors);

// The shared finder, before "/:id" for the same reason as "refs": a literal
// segment must not be read as an id. Only needs `view` — it is the read path
// every other module's picker calls.
router.get("/search", pickList("dictionary-lines"), v.searchQuery, c.search);
// Siblings (14342, meeting 6 F2) — the line guard's lookup and "Lines to pair".
// Literal segments, so before "/:id".
router.get("/siblings", pickList("dictionary-siblings"), v.siblingsQuery, c.siblings);
router.get("/siblings/unpaired", requirePermission(MODULE, "view"), c.unpaired);
// The AI-suggested OHADA posting (meeting 6, F3). Anyone who may create OR
// edit a line may ask — operations or finance alike; there is no
// accountant-only gate. It saves nothing.
router.post("/posting-suggestion", requireAnyPermission([[MODULE, "create"], [MODULE, "edit"]]), validate.postingSuggestion, c.postingSuggestion);
// One review of the existing lines (F8): started by a person, run by the
// worker, changes nothing.
router.get("/posting-review", requirePermission(MODULE, "view"), c.postingReview);
router.post("/posting-review", requirePermission(MODULE, "edit"), c.startPostingReview);

router.get("/", pickList("dictionary-lines"), c.list);
router.get("/:id/360", requirePermission(MODULE, "view"), c.dossier);
router.get("/:id/spend", requirePermission(MODULE, "view"), v.spendQuery, c.spend);
// The documents behind the Spend tab's tiles, a page at a time — the rows the
// tab's own list already shows on MOD-05, so the same gate.
router.get("/:id/spend/documents", requirePermission(MODULE, "view"), v.spendDocsQuery, c.spendDocuments);
// The rows behind the 360's usage tiles, one page at a time. MOD-05 view opens
// the route; each DOCUMENT list is then gated on the module that owns its rows
// (see the controller), because the rows name clients and amounts the counts
// do not.
router.get("/:id/usage/:kind", requirePermission(MODULE, "view"), v.usageQuery, c.usage);
// The rate history is what the Expense Rates grid is drawn from, so a role
// that holds Expense Rates and not the dictionary reads it too (services
// audit ER-09); prices are MOD-10's business as much as MOD-05's.
router.get("/:id/rate-history", requireAnyPermission([[MODULE, "view"], [RATES_MODULE, "view"]]), c.rateEvolution);
// Rates are EXPENSE-RATE writes, so they are gated on MOD-10 (Expense rates),
// not on the dictionary: someone who may edit catalogue wording must not be
// able to change what a line costs (meeting 5, 01:17:37). The dictionary's
// own "Edit standard rate" pop-up posts here too, so it inherits the gate.
router.post("/:id/rates/supersede", requirePermission(RATES_MODULE, "edit"), validateRate.rateSupersede, c.supersedeRate);
router.post("/:id/rates/apply-all", requirePermission(RATES_MODULE, "edit"), validateRate.rateApplyAll, c.applyRateToProviders);
// Withdraw a rate that has not started (services audit D1): the rate it closed
// opens again. Refused for a rate already in force.
router.delete("/:id/rates/:rateId", requirePermission(RATES_MODULE, "edit"), validateRate.rateWithdraw, c.withdrawRate);
// Expense Rates opens a line by id too (its ?focus off the rail's page), so a
// role that keeps the rates without reading the dictionary still reaches it.
router.get("/:id", requireAnyPermission([[MODULE, "view"], [RATES_MODULE, "view"]]), c.get);
router.post("/", requirePermission(MODULE, "create"), v.create, c.create);
router.patch("/:id", requirePermission(MODULE, "edit"), v.update, c.update);
router.post("/:id/siblings", requirePermission(MODULE, "edit"), v.siblingLink, c.linkSibling);

module.exports = { basePath: "/financial-dictionary", feature: null, router };
