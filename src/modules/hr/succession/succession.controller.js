// search:none — succession plans are confidential HR planning, read on HR screens under HR grants.
"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { asyncHandler } = require("../../../utils/errors");
const service = require("./succession.service");

const base = makeController(service, "Succession plan");

module.exports = {
  ...base,
  // `limit` asks for a page and its total (X-Total-Count); without it the answer
  // is the list as it always was, for the screens that still read it whole.
  list: asyncHandler(async (req, res, next) => {
    if (req.query.limit === undefined) return base.list(req, res, next);
    const out = await req.tenantDb((c) => service.listPage(c, req.query));
    res.set("X-Total-Count", String(out.total));
    return res.json({ data: out.rows });
  }),
};
