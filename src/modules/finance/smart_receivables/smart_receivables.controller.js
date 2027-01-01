"use strict";
const service = require("./smart_receivables.service");
const page = require("./smart_receivables.page");
const { asyncHandler, AppError } = require("../../../utils/errors");
const actor = (req) => req.user || { user_id: null };
const { sendPaged } = require("../../../shared/http/paged");
const { withApproval } = require("../../workflow/pending-approval");
module.exports = {
  list: asyncHandler(async (req, res) =>
    sendPaged(res, await req.tenantDb((c) => service.listPaged(c, req.query)))),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => page.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Receipt not found", 404);
    res.json({ data: await withApproval(req, row, `payment_receipt:${row.receipt_id}`, row.paper?.state === "WAITING") });
  }),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.createDraft(c, {
      clientId: b.client_id, method: b.method, treasuryAccountId: b.treasury_account_id, amount: b.amount, accountAmount: b.account_amount, receivedOn: b.received_on, actor: actor(req),
    }));
    res.status(201).json({ data });
  }),
  post: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.post(c, {
      receiptId: req.params.id, entityId: b.entity_id, entryDate: b.entry_date, sourceDocRef: b.source_doc_ref, actor: actor(req), ip: req.ip,
    }));
    res.json({ data });
  }),
  allocate: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.allocate(c, {
      receiptId: req.params.id, invoiceId: req.body.invoice_id, amount: req.body.amount, actor: actor(req), ip: req.ip,
    }));
    res.json({ data });
  }),
  ageing: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.ageing(c, { clientId: req.query.client_id, asOf: req.query.as_of })) })),
  overdue: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.overdue(c, { clientId: req.query.client_id, asOf: req.query.as_of })) })),
  reminders: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.reminders(c, { asOf: req.query.as_of })) })),
  writeReminder: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.writeReminder(c, { clientId: b.client_id, entityId: b.entity_id, currency: b.currency, message: b.message, actor: actor(req) }));
    res.status(201).json({ data });
  }),
};
