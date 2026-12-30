// search:none — simulations are scratch work behind a quotation, opened from the Extra-charge simulation register, never quoted by number.
"use strict";
const service = require("./extra_charge_simulation.service");
const papers = require("./extra_charge_simulation.papers");
const { readPermissions } = require("../../../middleware/rbac");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendList } = require("../../../shared/http/paged");
const actor = (req) => req.user || { user_id: null };

/** A new quotation asks for create on quotations, an existing one for edit. */
async function assertMayQuote(req) {
  const action = req.body.quotation_id ? "edit" : "create";
  const [may] = await readPermissions(req, [["MOD-27", action]]);
  if (!may) throw new AppError("FORBIDDEN", action === "edit" ? "You may not change this quotation." : "You may not create a quotation.", 403);
}

module.exports = {
  list: asyncHandler(async (req, res) => sendList(res, await req.tenantDb((c) => service.list(c, req.query)))),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Simulation not found", 404);
    res.json({ data: row });
  }),
  rates: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.rates(c)) })),
  saveLineRates: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.saveLineRates(c, req.body, actor(req))) })),
  savePortRates: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.savePortRates(c, req.body, actor(req))) })),
  estimateFile: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.estimateFile(c, req.params.dossierId, req.body)) })),
  saveOnFile: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.saveOnFile(c, req.params.dossierId, req.body, actor(req))) })),
  costingPreview: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => papers.costingPreview(c, req.params.dossierId)) })),
  updateCosting: asyncHandler(async (req, res) => {
    const [mayCreate] = await readPermissions(req, [["MOD-46", "create"]]);
    res.json({ data: await req.tenantDb((c) => papers.updateCosting(c, req.params.dossierId, { reason: req.body.reason, mayCreate }, actor(req))) });
  }),
  quoteFile: asyncHandler(async (req, res) => {
    await assertMayQuote(req);
    res.json({ data: await req.tenantDb((c) => papers.putOnQuotation(c, { dossierId: req.params.dossierId, quotationId: req.body.quotation_id }, actor(req))) });
  }),
  quote: asyncHandler(async (req, res) => {
    await assertMayQuote(req);
    const { quotation_id: quotationId, client_id: clientId, question } = req.body;
    res.json({ data: await req.tenantDb((c) => papers.putOnQuotation(c, { question, quotationId, clientId }, actor(req))) });
  }),
  preview: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.estimate(c, req.body)) })),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.create(c, req.body, actor(req))) })),
  update: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.update(c, req.params.id, req.body, actor(req))) })),
};
