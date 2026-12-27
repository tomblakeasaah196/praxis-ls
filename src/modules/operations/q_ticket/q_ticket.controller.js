// search:none — queries on a file are read in the file's Queries tab, and the file is what people search for.
"use strict";
const service = require("./q_ticket.service");
const { asyncHandler } = require("../../../utils/errors");
const { nameAuthors } = require("../../portal/portal_names");
const actor = (req) => req.user || { user_id: null };
const stageOf = (req) => ({ dossierId: req.params.dossierId, milestoneId: req.params.milestoneId });
module.exports = {
  list: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.list(c, req.query)) })),
  detail: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.detail(c, { ticketId: req.params.id })) })),
  raise: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.raise(c, { dossierId: req.body.dossier_id, milestoneInstanceId: req.body.milestone_instance_id, subject: req.body.subject, body: req.body.body, raisedBy: req.body.raised_by, actor: actor(req) })) })),
  reply: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.reply(c, { ticketId: req.params.id, body: req.body.body, internal: req.body.internal, evidenceVaultId: req.body.evidence_vault_id, actor: actor(req) })) })),
  stageThread: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.stageThread(c, stageOf(req)));
    await nameAuthors(req, data.messages);
    res.json({ data });
  }),
  stageReply: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.stageReply(c, { ...stageOf(req), body: req.body.body, actor: actor(req) })) })),
  stageRead: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.stageRead(c, { ...stageOf(req), actor: actor(req) })) })),
  resolve: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.resolve(c, { ticketId: req.params.id, actor: actor(req) })) })),
};
