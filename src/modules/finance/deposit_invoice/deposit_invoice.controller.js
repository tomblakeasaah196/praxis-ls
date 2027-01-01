"use strict";
const service = require("./deposit_invoice.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendPaged } = require("../../../shared/http/paged");

const actorOf = (req) => req.user || { user_id: null };
module.exports = {
  list: asyncHandler(async (req, res) => sendPaged(res, await req.tenantDb((c) => service.listPaged(c, req.query)))),
  totals: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.totals(c)) })),
  covers: asyncHandler(async (req, res) => {
    const q = req.query;
    res.json({ data: await req.tenantDb((c) => service.covers(c, { dossierId: q.dossier_id, quotationId: q.quotation_id, entityId: q.entity_id, amount: q.amount, disbursementPart: q.disbursement_part })) });
  }),
  get: asyncHandler(async (req, res) => {
    const it = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!it) throw new AppError("NOT_FOUND", "Deposit invoice not found", 404);
    res.json({ data: it });
  }),
  standing: asyncHandler(async (req, res) => {
    const it = await req.tenantDb((c) => service.standing(c, req.params.id));
    if (!it) throw new AppError("NOT_FOUND", "Deposit not found", 404);
    res.json({ data: it });
  }),
  issue: asyncHandler(async (req, res) => {
    const b = req.body;
    res.status(201).json({ data: await req.tenantDb((c) => service.issue(c, {
      dossierId: b.dossier_id, quotationId: b.quotation_id, entityId: b.entity_id, amount: b.amount, disbursementPart: b.disbursement_part, issuedOn: b.issued_on, actor: actorOf(req),
    })) });
  }),
  cancel: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.cancel(c, { id: req.params.id, reason: req.body.reason, actor: actorOf(req) })) })),
};
