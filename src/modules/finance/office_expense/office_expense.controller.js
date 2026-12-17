// search:none: office expenses are history now; each is a payment request (15540), which ⌘K finds, reported on Payments › Outflows.
"use strict";
const service = require("./office_expense.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
module.exports = {
  list: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.list(c, req.query)) })),
  totals: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.totals(c, req.query)) })),
  get: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!r) throw new AppError("NOT_FOUND", "Office expense not found", 404);
    res.json({ data: r });
  }),
};
