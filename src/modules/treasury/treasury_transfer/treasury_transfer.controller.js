"use strict";

const service = require("./treasury_transfer.service");
const { asyncHandler, AppError } = require("../../../utils/errors");

const actor = (req) => req.user || { user_id: null };
const one = (fn) => asyncHandler(async (req, res) => {
  const data = await req.tenantDb((c) => fn(c, req));
  if (!data) throw new AppError("NOT_FOUND", "Transfer not found", 404);
  res.json({ data });
});

module.exports = {
  list: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.list(c, req.validQuery || {}));
    res.set("X-Total-Count", String(out.total));
    res.json({ data: out.rows, total: out.total, limit: out.limit, offset: out.offset, meta: { total: out.total, limit: out.limit, offset: out.offset, has_more: out.offset + out.rows.length < out.total, tiles: out.tiles } });
  }),
  kpis: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.kpis(c)) })),
  accounts: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.accounts(c)) })),
  get: one((c, req) => service.get(c, req.params.id)),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.create(c, { data: req.body, actor: actor(req) })) })),
  update: one((c, req) => service.update(c, { id: req.params.id, data: req.body, actor: actor(req) })),
  submit: one((c, req) => service.submit(c, { id: req.params.id, actor: actor(req) })),
  approve: one((c, req) => service.approve(c, { id: req.params.id, actor: actor(req) })),
  reject: one((c, req) => service.reject(c, { id: req.params.id, reason: req.body.reason, actor: actor(req) })),
  reopen: one((c, req) => service.reopen(c, { id: req.params.id, actor: actor(req) })),
  cancel: one((c, req) => service.cancel(c, { id: req.params.id, reason: req.body.reason || null, actor: actor(req) })),
  send: one((c, req) => service.send(c, { id: req.params.id, sentOn: req.body.sent_on || null, actor: actor(req) })),
  receive: one((c, req) => service.receive(c, {
    id: req.params.id, receivedOn: req.body.received_on || null,
    countedAmount: req.body.counted_amount ?? null, countNote: req.body.count_note || null, actor: actor(req),
  })),
  sendAndReceive: one((c, req) => service.sendAndReceive(c, { id: req.params.id, on: req.body.on || null, actor: actor(req) })),
  slip: one((c, req) => service.attachSlip(c, { id: req.params.id, vaultId: req.body.vault_id, actor: actor(req) })),
};
