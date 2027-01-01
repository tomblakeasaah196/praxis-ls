"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { pageOf } = require("../../../shared/records/record-paper");
const service = require("./fleet_dispatch.service");

const base = makeController(service, "Dispatch");

module.exports = {
  ...base,
  get: pageOf(service.read, "TRIP_SHEET", "Dispatch"),
  setStatus: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      service.setStatus(c, {
        id: req.params.id,
        status: req.body.status,
        odometer: req.body.odometer,
        actor: req.user || { user_id: null },
      }),
    );
    if (!row) throw new AppError("NOT_FOUND", "Dispatch not found", 404);
    res.json({ data: row });
  }),
};
