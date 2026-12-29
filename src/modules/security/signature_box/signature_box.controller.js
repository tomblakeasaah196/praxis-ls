"use strict";
// search:none — a fixed list of the papers the company prints, on Settings › Numbering & Signatures, which ⌘K finds as a page.
const service = require("./signature_box.service");
const { asyncHandler } = require("../../../utils/errors");

module.exports = {
  list: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.list(c)) })),
  put: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.put(c, {
      docType: req.params.docType, patch: req.body, actor: req.user || { user_id: null }, ip: req.ip,
    }));
    res.json({ data });
  }),
};
