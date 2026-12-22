// search:none — sanctions are disciplinary rows of an employee, read on the Discipline tab and their 360 under HR grants.
"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { asyncHandler } = require("../../../utils/errors");
const { readPermissions } = require("../../../middleware/rbac");
const service = require("./hr_sanction.service");

const base = makeController(service, "Sanction");
const actor = (req) => req.user || { user_id: null };

/**
 * The caller, plus whether they may approve MOD-71: a Suspension or Dismissal
 * they record takes effect at once when they may, and waits for the CEO when
 * they may not (owner, 4 Dec 2026).
 */
async function deciderActor(req) {
  const [approve] = await readPermissions(req, [["MOD-71", "approve"]]);
  return { ...actor(req), can_approve_discipline: approve === true };
}

module.exports = {
  ...base,
  create: asyncHandler(async (req, res) => {
    const who = await deciderActor(req);
    res.status(201).json({ data: await req.tenantDb((c) => service.create(c, { data: req.body, actor: who })) });
  }),
  /** A warning Praxis prepared: issue it (perhaps as something else) or drop it. */
  issue: asyncHandler(async (req, res) => {
    const who = await deciderActor(req);
    res.json({ data: await req.tenantDb((c) => service.issue(c, { id: req.params.id, data: req.body, actor: who })) });
  }),
  drop: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.drop(c, { id: req.params.id, note: req.body.note, actor: actor(req) })) })),
  mine: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.mine(c, req.user.employee_id)) })),
  approve: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.approve(c, { id: req.params.id, note: req.body.note, actor: actor(req) })) })),
  reject: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.reject(c, { id: req.params.id, note: req.body.note, actor: actor(req) })) })),
  lift: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.lift(c, { id: req.params.id, actor: actor(req) })) })),
};
