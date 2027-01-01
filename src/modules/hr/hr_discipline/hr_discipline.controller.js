// search:none — a case is an hr_query or hr_sanction row read together; ⌘K finds the Discipline tab, and each employee's 360.
"use strict";
const { asyncHandler } = require("../../../utils/errors");
const service = require("./hr_discipline.service");

module.exports = {
  list: asyncHandler(async (req, res) => {
    const rows = await req.tenantDb((c) => service.list(c, req.query));
    const { limit, offset } = rows._page;
    res.json({ data: rows, meta: { total: rows._total, limit, offset, has_more: offset + rows.length < rows._total } });
  }),
  summary: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.summary(c, req.query)) })),
  exemption: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.exemption(c, req.params.employeeId)) })),
  setExemption: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.setExemption(c, { employeeId: req.params.employeeId, data: req.body, actor: req.user || {} })) })),
};
