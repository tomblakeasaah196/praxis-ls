"use strict";
const service = require("./proforma.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendPaged } = require("../../../shared/http/paged");
module.exports = {
  list: asyncHandler(async (req, res) =>
    sendPaged(res, await req.tenantDb((c) => service.listPaged(c, req.query)))),
  proformas: asyncHandler(async (req, res) =>
    sendPaged(res, await req.tenantDb((c) => service.listProformas(c, req.query)))),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Advance not found", 404);
    res.json({ data: row });
  }),
  cover: asyncHandler(async (req, res) => {
    const q = req.query;
    res.json({ data: await req.tenantDb((c) => service.preview(c, {
      entityId: q.entity_id, clientId: q.client_id, dossierId: q.dossier_id, amount: q.amount, entryDate: q.entry_date,
      depositInvoiceId: q.deposit_invoice_id, disbursementPart: q.disbursement_part,
    })) });
  }),
  pay: asyncHandler(async (req, res) => {
    const b = req.body;
    const result = await req.tenantDb((c) => service.recordPayment(c, {
      entityId: b.entity_id, clientId: b.client_id, dossierId: b.dossier_id,
      amount: b.amount, accountAmount: b.account_amount, treasuryCoa: b.treasury_coa, entryDate: b.entry_date,
      sourceDocRef: b.source_doc_ref, depositInvoiceId: b.deposit_invoice_id, proofId: b.payment_proof_id, disbursementPart: b.disbursement_part, acceptOver: b.accept_over === true, actor: req.user || { user_id: null }, ip: req.ip,
    }));
    res.status(201).json({ data: result });
  }),
};
