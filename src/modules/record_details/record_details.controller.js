// ai:none: who created, changed and approved a record is told to those who approve in that record's module. An assistant's read is tied to one module when it is declared, and this one follows the record.
// search:none: it describes records the other modules own, and each of them is found by its own.
"use strict";
const { asyncHandler } = require("../../utils/errors");
const service = require("./record_details.service");

module.exports = {
  get: asyncHandler(async (req, res) => {
    const { kind, id } = req.params;
    res.json({
      data: await service.details({
        kind, id, user: req.user, scopeIds: req.scope_ids || null, tenantDb: req.tenantDb, identityDb: req.identityDb,
      }),
    });
  }),
};
