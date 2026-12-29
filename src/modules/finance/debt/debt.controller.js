"use strict";
const service = require("./debt.service");
const { pendingApprovalFor } = require("../../workflow/pending-approval");
const { enqueueDocument } = require("../../../services/documents/generate");
const { asyncHandler, AppError } = require("../../../utils/errors");

const actor = (req) => req.user || { user_id: null };
const one = (fn) => asyncHandler(async (req, res) => {
  const data = await req.tenantDb((c) => fn(c, req));
  if (!data) throw new AppError("NOT_FOUND", "Loan not found", 404);
  res.json({ data });
});

module.exports = {
  list: asyncHandler(async (req, res) => {
    const q = req.validQuery || {};
    const { rows, total } = await req.tenantDb((c) => service.list(c, q));
    const limit = q.limit || 50;
    const offset = q.offset || 0;
    res.set("X-Total-Count", String(total));
    res.json({ data: rows, meta: { total, limit, offset, has_more: offset + rows.length < total } });
  }),
  summary: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.summary(c)) })),
  agenda: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.agenda(c, { days: req.validQuery.days })) })),
  accountsUsed: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.accountsUsed(c)) })),
  chooseAccounts: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.chooseAccounts(c, { data: req.body, actor: actor(req) })) })),
  choices: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.choices(c)) })),
  parties: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.parties(c)) })),
  updateParty: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.updateParty(c, { id: req.params.id, patch: req.body, actor: actor(req) })) })),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Loan not found", 404);
    // Whose turn it is while it waits, and whether that is the reader.
    const approval = row.status === "PENDING" ? await pendingApprovalFor(req, `debt_engagement:${req.params.id}`) : null;
    res.json({ data: { ...row, approval } });
  }),
  history: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.history(c, req.params.id)) })),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.create(c, { data: req.body, actor: actor(req) })) })),
  revise: one((c, req) => service.revise(c, { id: req.params.id, data: req.body, actor: actor(req) })),
  details: one((c, req) => service.updateDetails(c, { id: req.params.id, patch: req.body, actor: actor(req) })),
  approve: one((c, req) => service.approve(c, { id: req.params.id, actor: actor(req) })),
  reject: one((c, req) => service.reject(c, { id: req.params.id, note: req.body.note, actor: actor(req) })),
  cancel: one((c, req) => service.cancel(c, { id: req.params.id, note: req.body.note, actor: actor(req) })),
  receive: one((c, req) => service.receive(c, { id: req.params.id, data: req.body, actor: actor(req) })),
  undoReceive: one((c, req) => service.undoReceive(c, { id: req.params.id, note: req.body.note, actor: actor(req) })),
  close: one((c, req) => service.close(c, { id: req.params.id, data: req.body, actor: actor(req) })),
  table: one((c, req) => service.followBankTable(c, { id: req.params.id, lines: req.body.lines, actor: actor(req) })),
  interest: one((c, req) => service.recordInterest(c, { id: req.params.id, actor: actor(req) })),
  rate: one((c, req) => service.changeRate(c, { id: req.params.id, data: req.body, actor: actor(req) })),
  proposal: asyncHandler(async (req, res) => {
    const q = req.validQuery;
    const data = await req.tenantDb((c) => service.proposal(c, { id: req.params.id, lineId: q.line_id, everything: q.everything, amount: q.amount, penalty: q.penalty, on: q.on }));
    if (!data) throw new AppError("NOT_FOUND", "Loan not found", 404);
    res.json({ data });
  }),
  ask: one((c, req) => service.ask(c, { id: req.params.id, data: req.body, actor: actor(req) })),
  askFee: one((c, req) => service.askFee(c, { id: req.params.id, data: req.body, actor: actor(req) })),
  bankTook: asyncHandler(async (req, res) => {
    const { loan, payment } = await req.tenantDb((c) => service.bankTook(c, { id: req.params.id, requestId: req.params.requestId, data: req.body, actor: actor(req) }));
    // Its receipt and its voucher are drawn as for any payment (cash_request.controller disburse).
    if (payment) {
      enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "CASH_PAYMENT_RECEIPT", recordId: payment.cash_request_payment_id });
      enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "CASH_REQUEST", recordId: req.params.requestId });
    }
    res.json({ data: loan });
  }),
  repaid: one((c, req) => service.recordRepaid(c, { id: req.params.id, data: req.body, actor: actor(req) })),
  approveRepaid: one((c, req) => service.approveRepaid(c, { id: req.params.id, repaymentId: req.params.repaymentId, actor: actor(req) })),
  rejectRepaid: one((c, req) => service.rejectRepaid(c, { id: req.params.id, repaymentId: req.params.repaymentId, note: req.body.note, actor: actor(req) })),
  withdrawRepaid: one((c, req) => service.withdrawRepaid(c, { id: req.params.id, repaymentId: req.params.repaymentId, actor: actor(req) })),
  approveChange: one((c, req) => service.approveChange(c, { id: req.params.id, changeId: req.params.changeId, actor: actor(req) })),
  rejectChange: one((c, req) => service.rejectChange(c, { id: req.params.id, changeId: req.params.changeId, note: req.body.note, actor: actor(req) })),
  withdrawChange: one((c, req) => service.withdrawChange(c, { id: req.params.id, changeId: req.params.changeId, actor: actor(req) })),
  penalty: one((c, req) => service.addPenalty(c, { id: req.params.id, data: req.body, actor: actor(req) })),
  files: one((c, req) => service.setFiles(c, { id: req.params.id, files: req.body.files, actor: actor(req) })),
  reminders: one((c, req) => service.setReminders(c, { id: req.params.id, data: req.body, actor: actor(req) })),
};
