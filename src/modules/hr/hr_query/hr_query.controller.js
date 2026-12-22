// search:none — HR queries are disciplinary rows of an employee, read on the Discipline tab and their 360 under HR grants.
"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { asyncHandler } = require("../../../utils/errors");
const service = require("./hr_query.service");

const base = makeController(service, "HR query");
const actor = (req) => req.user || { user_id: null };

module.exports = {
  ...base,
  mine: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.mine(c, req.user.employee_id)) })),
  deadline: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.deadline(c, { employeeId: req.query.employee_id || null })) })),
  respond: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.respond(c, { id: req.params.id, employeeId: req.user.employee_id, response: req.body.response })) })),
  close: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.close(c, { ...req.body, id: req.params.id, actor: actor(req) })) })),
  recordAnswer: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.recordAnswer(c, { ...req.body, id: req.params.id, actor: actor(req) })) })),
};
