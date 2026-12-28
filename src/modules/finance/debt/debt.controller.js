"use strict";
const service = require("./debt.service");
const { pendingApprovalFor } = require("../../workflow/pending-approval");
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
  files: one((c, req) => service.setFiles(c, { id: req.params.id, files: req.body.files, actor: actor(req) })),
  reminders: one((c, req) => service.setReminders(c, { id: req.params.id, data: req.body, actor: actor(req) })),
};
