/**
 * Who may sign, on the page of the company it is about: `/clients/:id/signatories`
 * and `/leads/:id/signatories` (SIG-23). One set of routes, mounted on both, so
 * the two lists cannot come to differ. The company is always the route's.
 *
 * A client's list is kept by whoever edits clients, or leads: the salesperson who
 * is told that somebody could not sign is the one who adds them.
 */
"use strict";

const { partySignatory } = require("@praxis/shared");
const { requireAnyPermission } = require("../../../middleware/rbac");
const { asyncHandler } = require("../../../utils/errors");
const { validate } = require("../_shared/nested");
const service = require("./party_signatory.service");

const LEADS = "MOD-20";

function mountSignatories(router, { kind, moduleKey }) {
  const may = (action) => requireAnyPermission([[moduleKey, action], ...(moduleKey === LEADS ? [] : [[LEADS, action]])]);
  const party = (req) => ({ kind, id: req.params.id });
  const actor = (req) => req.user || {};

  router.get("/:id/signatories", may("view"), asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.list(c, party(req))) });
  }));
  router.post("/:id/signatories", may("edit"), validate(partySignatory.create), asyncHandler(async (req, res) => {
    res.status(201).json({ data: await req.tenantDb((c) => service.add(c, { party: party(req), data: req.body, actor: actor(req) })) });
  }));
  router.patch("/:id/signatories/:itemId", may("edit"), validate(partySignatory.update), asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.change(c, { party: party(req), id: req.params.itemId, patch: req.body, actor: actor(req) })) });
  }));
  router.delete("/:id/signatories/:itemId", may("edit"), asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.remove(c, { party: party(req), id: req.params.itemId, actor: actor(req) })) });
  }));
}

module.exports = { mountSignatories };
